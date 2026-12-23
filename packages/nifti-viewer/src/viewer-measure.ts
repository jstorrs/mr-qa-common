import { adjust, handles, hitTest, inside, validAdjustment, type Shape, type Grip } from './measurement-edit';
import type { Niivue, NVImage } from '@niivue/niivue';
import { distance, type Point } from './measure';
import { describe, format, type Measurement, type Slice } from './measurement-display';

const hints = {
  Crosshair: 'Click to move the crosshair. Scroll to change slices, or to zoom in Pan / zoom mode.',
  Ruler: 'Drag between two points to measure distance and plot intensity from start to end.',
  Caliper:
    'Drag across a bright phantom with both ends in background, or across a dark insert with both ends in the bright phantom.',
  Angle: 'Click three points. The second point is the vertex.',
  Circle: 'Drag from the center to the edge, or enter a diameter and click the center.',
  Ellipse: 'Drag between opposite corners of the bounding box.',
  Rectangle: 'Drag between opposite corners.',
};
type Tool = keyof typeof hints;
// NiiVue's voxel-aligned 2D tiles have a linear mapping to RAS texture
// coordinates. Sample inside the tile to include zoom, pan and mirroring.
function visibleSlices(viewer: Niivue, image: NVImage, spacing: number[]): Map<string, Slice> {
  const slices = new Map<string, Slice>();
  const crosshair = viewer.frac2vox(viewer.scene.crosshairPos);
  const dims = image.dimsRAS!.slice(1);
  for (const [index, tile] of viewer.screenSlices.entries()) {
    const axes = [
      [0, 1, 2],
      [0, 2, 1],
      [1, 2, 0],
    ][tile.axCorSag];
    if (!axes) continue;

    const [u, v, w] = axes;
    const [left, top, width, height] = tile.leftTopWidthHeight;
    const dx = spacing[u],
      dy = spacing[v];
    const columns = dims[u],
      rows = dims[v];
    const origin = { x: left + width / 4, y: top + height / 4 };
    const first = viewer.screenXY2TextureFrac(origin.x, origin.y, index, false);
    const last = viewer.screenXY2TextureFrac(origin.x + width / 2, origin.y + height / 2, index, false);
    const sx = ((last[u] - first[u]) * columns * dx * 2) / width;
    const sy = ((last[v] - first[v]) * rows * dy * 2) / height;
    if (!sx || !sy) continue;
    const ox = first[u] * columns * dx - origin.x * sx;
    const oy = first[v] * rows * dy - origin.y * sy;
    const voxel = [0, 0, 0];
    voxel[w] = Math.max(0, Math.min(dims[w] - 1, crosshair[w]));
    const key = tile.axCorSag + '/' + voxel[w];
    slices.set(key, {
      key,
      bounds: [Math.min(left, left + width), top, Math.abs(width), height],
      columns,
      rows,
      dx,
      dy,
      contains({ x, y }) {
        return x >= Math.min(left, left + width) && x <= Math.max(left, left + width) && y >= top && y <= top + height;
      },
      read(i, j) {
        voxel[u] = i;
        voxel[v] = j;
        return image.getValue(voxel[0], voxel[1], voxel[2], image.frame4D);
      },
      fromScreen({ x, y }) {
        return { x: ox + x * sx, y: oy + y * sy };
      },
      toScreen({ x, y }) {
        return { x: (x - ox) / sx, y: (y - oy) / sy };
      },
    });
  }
  return slices;
}

export function installMeasurements(
  root: HTMLElement,
  viewer: Niivue,
  image: NVImage,
  stop: () => void,
  setContrast: (min: number, max: number) => void,
) {
  const canvas = root.querySelector('canvas')!;
  const stage = canvas.parentElement!;
  const bar = root.querySelector<HTMLElement>('.measure-bar')!;
  const info = root.querySelector<HTMLElement>('.measure-info')!;
  const label = info.querySelector('span')!;
  const contrast = info.querySelector<HTMLButtonElement>('#roi-contrast')!;
  function updateContrastButton(min?: number, max?: number) {
    contrast.hidden = min === undefined || max === undefined;
    contrast.disabled = min === max;
    contrast.title = contrast.disabled
      ? 'Contrast needs at least two distinct intensities.'
      : `Set the display range to ${min} through ${max}`;
    contrast.onclick = min !== undefined && max !== undefined && min < max ? () => setContrast(min, max) : null;
  }
  const plot = info.querySelector('svg')!;
  const overlay = stage.querySelector('svg')!;
  const diameter = bar.querySelector('input')!;
  const level = bar.querySelector<HTMLInputElement>('#caliper-level')!;
  const baseline = bar.querySelector<HTMLSelectElement>('#caliper-baseline')!;
  const selectedBaseline = () => (baseline.value === 'low' ? 'low' : 'zero');
  const width = bar.querySelector<HTMLInputElement>('#caliper-width')!;
  const guides = plot.querySelector('g')!;
  // NIfTI xyz units occupy the low three bits. NiiVue already reordered
  // the header spacing to match the displayed RAS axes.
  const units = image.hdr!.xyzt_units & 7;
  const scaleToMm = units === 1 ? 1000 : units === 2 ? 1 : units === 3 ? 0.001 : undefined;
  const known = scaleToMm !== undefined;
  const unit = known ? 'mm' : 'header units';
  const spacing = image.pixDimsRAS!.slice(1, 4).map((value) => value * (scaleToMm ?? 1));
  if (spacing.length !== 3 || spacing.some((value) => !Number.isFinite(value) || value <= 0)) {
    throw new Error('Invalid spatial voxel spacing.');
  }
  const selector = root.querySelector<HTMLSelectElement>('#measurement-select')!;
  const remove = root.querySelector<HTMLButtonElement>('#delete-measure')!;
  const clearAll = root.querySelector<HTMLButtonElement>('#clear-measure')!;
  const hint = bar.querySelector<HTMLElement>('.edit-hint')!;
  const items: Measurement[] = [];
  const initials = { Ruler: 'R', Caliper: 'C', Angle: 'A', Circle: 'O', Rectangle: 'B', Ellipse: 'E' };
  const counters = new Map<Shape, number>();
  let tool: Tool = 'Crosshair';
  let active: Measurement | undefined;
  let draft: Measurement | undefined;
  let drag: { pointer: number; original: Point[]; grip: Grip; start: Point; size?: number; scale: number } | undefined;
  let slices = new Map<string, Slice>();
  let layout = '';
  const currentSlice = (item: Measurement) => slices.get(item.slice);
  const scale = () => canvas.width / canvas.getBoundingClientRect().width;

  function setTool(next: Tool) {
    tool = next;
    for (const button of bar.querySelectorAll('[aria-pressed]'))
      button.setAttribute('aria-pressed', String(button.textContent === tool));
    level.parentElement!.hidden = tool !== 'Caliper';
    baseline.parentElement!.hidden = tool !== 'Caliper';
    width.parentElement!.hidden = tool !== 'Caliper' || !known;
    diameter.parentElement!.hidden = tool !== 'Circle' || !known;
    stage.classList.toggle('measuring', tool !== 'Crosshair');
    canvas.style.cursor = '';
  }

  function select(item?: Measurement, next = tool) {
    draft = undefined;
    drag = undefined;
    active = item;
    setTool(item?.shape ?? next);
    if (item?.shape === 'Caliper') {
      level.valueAsNumber = item.level;
      baseline.value = item.baseline;
      width.valueAsNumber = item.width;
    }
    if (item?.shape === 'Circle') diameter.value = item.diameter === undefined ? '' : String(item.diameter);
    render();
  }

  // Reuse inactive overlays while a different shape is being dragged. Slice
  // projections are replaced on navigation, resize, and volume changes.
  const inactive = new WeakMap<Measurement, { slice: Slice; group: SVGGElement }>();
  function display(item: Measurement, slice: Slice, ratio: number, preview = false) {
    const selected = active === item;
    const cached = inactive.get(item);
    if (!selected && cached?.slice === slice) {
      overlay.append(cached.group);
      return;
    }
    const reading = describe(item, slice, unit, selected, preview);
    if ((selected || preview) && reading.detail) label.textContent = reading.detail;
    if (selected) {
      updateContrastButton(reading.min, reading.max);
      if (reading.plot) {
        plot.querySelector('polyline')!.setAttribute('points', reading.plot);
        guides.innerHTML = reading.guides ?? '';
        plot.style.display = 'block';
      }
    }
    const [left, top, w, h] = slice.bounds;
    const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    group.classList.add('measurement', selected || preview ? 'active' : 'inactive');
    const clip = 'clip-' + item.id;
    group.innerHTML = `<clipPath id="${clip}"><rect x="${left}" y="${top}" width="${w}" height="${h}"/></clipPath>
      <g clip-path="url(#${clip})">${reading.geometry}</g>`;
    const content = group.lastElementChild!;
    if (!preview) {
      group.dataset.measurement = item.id;
      const tag = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      const anchor = slice.toScreen(item.points[0]);
      const text = item.id + (reading.brief ? ' · ' + reading.brief : '');
      const onRight = anchor.x > left + w / 2;
      tag.setAttribute('text-anchor', onRight ? 'end' : 'start');
      tag.setAttribute('x', String(anchor.x + (onRight ? -8 : 8) * ratio));
      const offset =
        12 * ratio +
        (item.shape === 'Caliper' && item.width > 0
          ? Math.abs(slice.toScreen({ x: 0, y: item.width / 2 }).y - slice.toScreen({ x: 0, y: 0 }).y)
          : 0);
      tag.setAttribute('y', String(anchor.y + (anchor.y - top < offset + 14 * ratio ? offset + 10 * ratio : -offset)));
      tag.setAttribute('font-size', String(12 * ratio));
      tag.textContent = text;
      content.append(tag);
    }
    if (selected) {
      const size = 8 * ratio;
      const squares = handles(item.shape, item.points, item.diameter).map(({ at }) => {
        const { x, y } = slice.toScreen(at);
        return `<rect x="${x - size / 2}" y="${y - size / 2}" width="${size}" height="${size}"/>`;
      });
      content.insertAdjacentHTML('beforeend', `<g class="grips">${squares.join('')}</g>`);
    }
    if (selected) inactive.delete(item);
    else if (!preview) inactive.set(item, { slice, group });
    overlay.append(group);
  }

  function render() {
    const visible = items.filter(currentSlice);
    const ratio = scale();
    overlay.setAttribute('viewBox', `0 0 ${canvas.width} ${canvas.height}`);
    overlay.replaceChildren();
    plot.style.display = 'none';
    updateContrastButton();
    label.textContent =
      tool === 'Circle' && !known ? 'Drag from the center to the edge. Spatial units are unknown.' : hints[tool];
    hint.hidden = !active;
    remove.disabled = !active;
    clearAll.disabled = !items.length && !draft;
    clearAll.title = `Remove all measurements on all slices (${items.length})`;
    selector.disabled = !visible.length;
    if (
      selector.options.length !== visible.length + 1 ||
      visible.some((m, i) => selector.options[i + 1].value !== m.id)
    ) {
      selector.replaceChildren(
        new Option('Select measurement', ''),
        ...visible.map((m) => new Option(m.id + ' · ' + m.shape, m.id)),
      );
    }
    selector.value = active?.id ?? '';
    for (const item of visible) if (item !== active) display(item, currentSlice(item)!, ratio);
    if (active) display(active, currentSlice(active)!, ratio);
    if (draft) display(draft, currentSlice(draft)!, ratio, true);
  }

  // Rebuild the projections only after NiiVue has laid out the current tiles.
  // Retain physical points, never screen coordinates, between views.
  function refresh() {
    const signature = JSON.stringify([
      canvas.width,
      canvas.height,
      viewer.scene.crosshairPos,
      image.frame4D,
      viewer.screenSlices.map((t) => [t.axCorSag, t.leftTopWidthHeight, t.leftTopMM, t.fovMM]),
    ]);
    if (signature === layout) return;
    layout = signature;
    slices = visibleSlices(viewer, image, spacing);
    if (active && !currentSlice(active)) active = undefined;
    if (draft && !currentSlice(draft)) draft = undefined;
    if (!active && !draft) drag = undefined;
    render();
  }

  for (const name of Object.keys(hints) as Tool[]) {
    const button = document.createElement('button');
    button.textContent = name;
    button.type = 'button';
    button.setAttribute('aria-pressed', 'false');
    button.onclick = () => select(undefined, name);
    bar.querySelector('.measure-tools')!.append(button);
  }
  selector.onchange = () => {
    selector.focus({ preventScroll: true });
    select(items.find((m) => m.id === selector.value));
  };
  remove.onclick = () => {
    if (!active) return;
    items.splice(items.indexOf(active), 1);
    select();
  };
  clearAll.onclick = () => {
    items.length = 0;
    select();
  };
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Delete' && !(event.target instanceof HTMLInputElement) && active) {
      event.preventDefault();
      remove.click();
    }
  });
  function fixedDiameter() {
    return known && diameter.value && diameter.validity.valid ? diameter.valueAsNumber : undefined;
  }
  diameter.oninput = () => {
    if (active?.shape !== 'Circle' || !diameter.validity.valid) return;
    active.diameter = fixedDiameter();
    if (active.diameter) active.points[1] = { x: active.points[0].x + active.diameter / 2, y: active.points[0].y };
    render();
  };
  level.oninput = baseline.oninput = width.oninput = () => {
    if (active?.shape !== 'Caliper') return;
    active.level = level.valueAsNumber;
    active.baseline = selectedBaseline();
    active.width = width.valueAsNumber;
    render();
  };

  function screen(event: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) * canvas.width) / rect.width,
      y: ((event.clientY - rect.top) * canvas.height) / rect.height,
    };
  }
  function hit(pos: Point, event: PointerEvent) {
    if (event.altKey || draft) return;
    const tolerance = (event.pointerType === 'touch' ? 16 : 9) * scale();
    const order = items.filter((m) => m !== active).reverse();
    if (active) order.unshift(active);
    for (const item of order) {
      const slice = currentSlice(item);
      if (!slice?.contains(pos)) continue;
      const grip = hitTest(item.shape, item.points, item.diameter, slice.toScreen, pos, tolerance);
      if (grip) return { item, slice, grip };
    }
  }
  function finish() {
    if (!draft) return;
    active = draft;
    draft = undefined;
    items.push(active);
    counters.set(active.shape, (counters.get(active.shape) ?? 0) + 1);
    render();
  }
  stage.onpointerdown = (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    const pos = screen(event);
    const found = hit(pos, event);
    // A nearby label must never block an active editing handle.
    if (!event.altKey && !draft && (!found || found.grip.kind === 'move')) {
      for (const tag of overlay.querySelectorAll('.inactive text')) {
        const box = tag.getBoundingClientRect();
        if (
          event.clientX < box.left ||
          event.clientX > box.right ||
          event.clientY < box.top ||
          event.clientY > box.bottom
        )
          continue;
        event.preventDefault();
        stage.focus({ preventScroll: true });
        stop();
        select(items.find((item) => item.id === tag.closest('[data-measurement]')?.getAttribute('data-measurement')));
        return;
      }
    }
    if (found) {
      event.preventDefault();
      stop();
      const { item, slice, grip } = found;
      stage.focus({ preventScroll: true });
      if (item !== active) return select(item);
      drag = {
        pointer: event.pointerId,
        grip,
        start: slice.fromScreen(pos),
        original: item.points,
        size: item.diameter,
        scale: event.shiftKey ? 0.2 : 1,
      };
      stage.setPointerCapture(event.pointerId);
      return;
    }
    if (tool === 'Crosshair') return;
    event.preventDefault();
    if (tool === 'Circle' && known && !diameter.reportValidity()) return;
    const slice = draft ? currentSlice(draft) : [...slices.values()].find((s) => s.contains(pos));
    if (!slice || !slice.contains(pos)) return;
    const p = slice.fromScreen(pos);
    if (!inside(p, slice)) return;
    stop();
    stage.focus({ preventScroll: true });
    active = undefined;
    draft ??= {
      id: initials[tool] + ((counters.get(tool) ?? 0) + 1),
      shape: tool,
      slice: slice.key,
      points: [],
      diameter: tool === 'Circle' ? fixedDiameter() : undefined,
      level: level.valueAsNumber,
      baseline: selectedBaseline(),
      width: width.valueAsNumber,
    };
    draft.points.push(p);
    if (tool === 'Angle') {
      if (draft.points.length === 3) finish();
      else render();
      return;
    }
    draft.points.push(p);
    drag = {
      pointer: event.pointerId,
      grip: { kind: 'vertex', at: p, xIndex: 1, yIndex: 1 },
      start: p,
      original: draft.points,
      size: draft.diameter,
      scale: 1,
    };
    stage.setPointerCapture(event.pointerId);
    render();
  };

  function move(event: PointerEvent) {
    const pos = screen(event);
    if (!drag) {
      const found = hit(pos, event);
      canvas.style.cursor = found ? (found.grip.kind === 'move' ? 'move' : 'grab') : '';
      return;
    }
    const item = draft ?? active;
    if (!item || event.pointerId !== drag.pointer) return;
    const slice = currentSlice(item)!;
    const p = slice.fromScreen(pos);
    const { start, original, grip } = drag;
    const next = adjust(original, grip, { x: (p.x - start.x) * drag.scale, y: (p.y - start.y) * drag.scale });
    // A fixed circle is positioned by its center. The second point only encodes its radius.
    const constrained = item.shape === 'Circle' && (!draft || item.diameter) ? [next[0]] : next;
    const valid = validAdjustment(constrained, slice, draft ? undefined : grip);
    if (valid) {
      item.points = next;
      if (grip.kind === 'radius' && drag.size) {
        diameter.value = format(Math.max(0.001, 2 * distance(next[0], next[1])));
        item.diameter = diameter.valueAsNumber;
      }
    }
    if (event.type === 'pointerup') {
      drag = undefined;
      if (draft) {
        if (!valid) {
          draft = undefined;
          render();
          label.textContent = 'Keep the measurement inside one image slice.';
          return;
        }
        const [a, b] = draft.points;
        if (draft.diameter) draft.points[1] = { x: a.x + draft.diameter / 2, y: a.y };
        else if (distance(a, b) === 0) {
          draft = undefined;
          render();
          return;
        }
        finish();
        return;
      }
    }
    render();
  }
  stage.onpointermove = stage.onpointerup = move;
  stage.onpointercancel = () => {
    if (active && drag) {
      active.points = drag.original;
      active.diameter = drag.size;
    }
    select(active);
  };
  stage.addEventListener(
    'touchstart',
    (event) => {
      if (tool !== 'Crosshair') event.stopPropagation();
    },
    true,
  );
  setTool('Crosshair');
  refresh();
  return { refresh, reset: () => select(undefined, 'Crosshair') };
}
