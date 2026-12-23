import { DRAG_MODE, Niivue, NVImage, SLICE_TYPE } from '@niivue/niivue';
import { installMeasurements } from './viewer-measure';
import styles from './viewer.css?raw';

// NiiVue 0.69 lays out screenSlices during drawScene. Synchronize after
// that pass, including pan, zoom, keyboard navigation and canvas resize.
class InspectionViewer extends Niivue {
  refreshOverlay?: () => void;

  // NiiVue snaps a click at texture coordinate 1 to the dimension itself.
  // Keep the crosshair on the last voxel before converting back to a fraction.
  override vox2frac(voxel: Parameters<Niivue['vox2frac']>[0], volume = 0) {
    const dims = this.volumes[volume].dimsRAS!;
    const clamp = (axis: number) => Math.max(0, Math.min(dims[axis + 1] - 1, voxel[axis]));
    return super.vox2frac([clamp(0), clamp(1), clamp(2)], volume);
  }

  override drawScene() {
    const result = super.drawScene();
    this.refreshOverlay?.();
    return result;
  }
}

// permRAS lists the signed, one-based file axes in right/anterior/superior
// order. The sign changes slice order, not which plane the stack occupies.
function initialPlane(image: NVImage): SLICE_TYPE {
  const header = image.hdr;
  if (!header || !(header.sform_code > 0 || header.qform_code > 0)) return SLICE_TYPE.MULTIPLANAR;
  // NIfTI dim_info bits 4–5 identify the slice axis. dcm2niix normally
  // stacks slices along file axis 3 when the field is unspecified.
  const sliceAxis = (header.dim_info >> 4) & 3 || 3;
  const normal = image.permRAS?.findIndex((axis) => Math.abs(axis) === sliceAxis);
  switch (normal) {
    case 0:
      return SLICE_TYPE.SAGITTAL;
    case 1:
      return SLICE_TYPE.CORONAL;
    case 2:
      return SLICE_TYPE.AXIAL;
    default:
      return SLICE_TYPE.MULTIPLANAR;
  }
}

export interface ViewerOptions {
  /** Plain text displayed above the image. Defaults to the file name. */
  title?: string;
  synthetic?: boolean;
}

export interface ViewerHandle {
  /** Resolves when the image and tools are interactive. */
  readonly ready: Promise<void>;
  /** Resolves after Close, Escape in a dialog, or destroy(). */
  readonly closed: Promise<void>;
  /** Stops playback, releases WebGL resources and removes just this viewer. */
  destroy(): void;
}

/** Display a local .nii or .nii.gz file in a modal dialog. */
export function openViewer(file: File, options: ViewerOptions = {}): ViewerHandle {
  return createViewer(document.body, file, options, true);
}

/** Append an inline viewer to a connected container with a defined height. */
export function mountViewer(container: HTMLElement, file: File, options: ViewerOptions = {}): ViewerHandle {
  return createViewer(container, file, options, false);
}

function createViewer(container: HTMLElement, file: File, options: ViewerOptions, modal: boolean): ViewerHandle {
  if (!container.isConnected) throw new Error('Attach the viewer container before mounting.');
  const host = document.createElement('div');
  if (!modal) host.className = 'embedded';
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = styles;
  const root = modal ? document.createElement('dialog') : document.createElement('section');
  shadow.append(style, root);
  root.className = 'viewer';
  root.setAttribute('aria-labelledby', 'viewer-title');
  root.innerHTML = `
    <div class="viewer-bar">
      <strong id="viewer-title"></strong>
      <div class="viewer-bar measurement-actions" hidden>
        <select id="measurement-select" aria-label="Active measurement"></select>
        <button class="button" id="delete-measure">Delete</button>
        <button class="button" id="clear-measure">Clear all</button>
      </div>
      <button class="button" id="close-viewer">Close</button>
    </div>
    <div class="viewer-bar measure-bar" hidden>
      <div class="measure-tools" role="group" aria-label="Inspection tool"></div>
      <label hidden>Diameter (mm) <input type="number" min="0.001" step="any" placeholder="Drag" /></label>
      <label hidden title="Measure this percentage of the way from the baseline to the highest sustained signal.">Threshold (%) <input id="caliper-level" type="number" min="1" max="99" value="50" step="1" /></label>
      <label hidden title="Start at zero or at the lowest sustained signal along the profile.">Baseline <select id="caliper-baseline">
        <option value="zero">Zero</option>
        <option value="low">Profile low</option>
      </select></label>
      <label hidden title="Average across this full width perpendicular to the line. Zero samples only the centerline.">Average width (mm) <input id="caliper-width" type="number" min="0" step="0.1" value="0" /></label>
      <span class="edit-hint" hidden>Shift-drag to fine-tune. Alt-drag to overlap.</span>
    </div>
    <div class="viewer-stage" tabindex="-1">
      <canvas aria-label="NIfTI slices"></canvas>
      <svg aria-hidden="true" preserveAspectRatio="none"></svg>
    </div>
    <div class="measure-info" hidden><span></span>
      <button class="button" id="roi-contrast" hidden>Set contrast from ROI</button>
      <svg role="img" aria-label="Intensity profile from start to end" viewBox="0 0 200 30"><polyline /><g class="profile-edges"></g></svg>
    </div>
    <p role="status">Opening local image…</p>
    <div class="viewer-tools" hidden>
      <div class="viewer-bar">
        <label>View <select id="slice-view">
          <option value="${SLICE_TYPE.AXIAL}">Axial</option>
          <option value="${SLICE_TYPE.SAGITTAL}">Sagittal</option>
          <option value="${SLICE_TYPE.CORONAL}">Coronal</option>
          <option value="${SLICE_TYPE.MULTIPLANAR}">MPR</option>
        </select></label>
        <label>Right drag <select id="drag-mode">
          <option value="${DRAG_MODE.windowing}">Window / level</option>
          <option value="${DRAG_MODE.pan}">Pan / zoom</option>
        </select></label>
        <button class="button" id="auto-contrast">Auto contrast</button>
        <button class="button" id="reset-view">Reset view</button>
      </div>
      <div class="viewer-bar" id="frames">
        <button class="button" id="play">Play</button>
        <label for="frame">Volume</label>
        <input id="frame" type="range" min="1" value="1">
        <output for="frame"></output>
      </div>

    </div>`;
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const title = find('strong');
  title.textContent = (options.synthetic ? 'Synthetic · ' : '') + (options.title ?? file.name);
  const status = find('[role=status]');
  const canvas = find<HTMLCanvasElement>('canvas');
  const tools = find('.viewer-tools');
  const play = find('#play');
  const slider = find<HTMLInputElement>('#frame');
  const view = find<HTMLSelectElement>('#slice-view');
  const mode = find<HTMLSelectElement>('#drag-mode');
  let timer: number | undefined;
  let nv: InspectionViewer | undefined;
  function stop() {
    window.clearInterval(timer);
    timer = undefined;
    play.textContent = 'Play';
  }
  function fail(detail: string) {
    stop();
    tools.hidden = true;
    find('.measurement-actions').hidden = true;
    find('.measure-bar').hidden = true;
    find('.measure-info').hidden = true;
    status.textContent = detail;
  }
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const closed = new Promise<void>((resolve) => {
    signal.addEventListener(
      'abort',
      () => {
        stop();
        if (root instanceof HTMLDialogElement && root.open) root.close();
        if (nv) {
          nv.refreshOverlay = undefined;
          nv.cleanup();
          nv = undefined;
          canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
        }
        host.remove();
        resolve();
      },
      { once: true },
    );
  });
  // A retained handle should not keep the closed component and image alive.
  const destroy = lifetime.abort.bind(lifetime, undefined);
  const close = find('#close-viewer');
  close.onclick = destroy;
  if (root instanceof HTMLDialogElement) {
    close.autofocus = true;
    root.onclose = destroy;
  }
  canvas.addEventListener('webglcontextlost', () => {
    if (!signal.aborted) fail('Graphics context lost. Close the viewer and reopen the image.');
  });
  container.append(host);
  if (root instanceof HTMLDialogElement) root.showModal();

  async function open() {
    if (!/\.nii(?:\.gz)?$/i.test(file.name)) throw new Error('Expected a .nii or .nii.gz file.');
    const viewer = new InspectionViewer({
      dragAndDropEnabled: false,
      isRadiologicalConvention: true,
      isForceMouseClickToVoxelCenters: true,
      sagittalNoseLeft: true,
      crosshairWidthUnit: 'percent',
      crosshairWidth: 0.35,
      sliceType: SLICE_TYPE.MULTIPLANAR,
      multiplanarShowRender: 0,
      dragMode: DRAG_MODE.windowing,
      viewModeHotKey: '',
    });
    nv = viewer;
    await viewer.attachToCanvas(canvas);
    if (signal.aborted) viewer.cleanup();
    signal.throwIfAborted();
    const image = await NVImage.loadFromFile({ file });
    signal.throwIfAborted();
    const dims = image.hdr?.dims;
    if (!dims) throw new Error('Missing NIfTI header.');
    title.textContent += ' · ' + dims.slice(1, dims[0] + 1).join(' × ');
    viewer.onLocationChange = (location) => {
      const { vox, values } = location as { vox: ArrayLike<number>; values: { value: number }[] };
      status.textContent = `Crosshair · Voxel  ${Array.from(vox).join(', ')}   ·   Intensity  ${values[0].value}`;
    };
    const initialView = initialPlane(image);
    view.value = String(initialView);
    viewer.opts.sliceType = initialView;
    viewer.addVolume(image);
    // Halfway through an even axis lies between two slices. Use the same
    // voxel as the readout on all three axes, including linked MPR views.
    function centerCrosshair() {
      viewer.scene.crosshairPos = viewer.vox2frac(viewer.frac2vox([0.5, 0.5, 0.5]));
    }
    centerCrosshair();
    viewer.drawScene();
    viewer.createOnLocationChange();
    function setContrast(min: number | undefined, max: number | undefined) {
      image.cal_min = min;
      image.cal_max = max;
      viewer.updateGLVolume();
    }
    const measurements = installMeasurements(root, viewer, image, stop, setContrast);
    viewer.refreshOverlay = measurements.refresh;
    find('.measurement-actions').hidden = false;
    find('.measure-bar').hidden = false;
    find('.measure-info').hidden = false;
    view.onchange = () => {
      viewer.setSliceType(Number(view.value));
    };
    mode.onchange = () => viewer.setDragMode(Number(mode.value));
    // NiiVue 0.69 resetBriCon requires a pointer event inside the canvas.
    function autoContrast() {
      setContrast(image.robust_min, image.robust_max);
    }
    find('#auto-contrast').onclick = autoContrast;
    find('#reset-view').onclick = () => {
      stop();
      measurements.reset();
      view.value = String(initialView);
      mode.selectedIndex = 0;
      viewer.setDragMode(DRAG_MODE.windowing);
      centerCrosshair();
      viewer.setPan2Dxyzmm([0, 0, 0, 1]);
      viewer.setSliceType(initialView);
      autoContrast();
      viewer.createOnLocationChange();
    };
    const count = image.nFrame4D ?? 1;
    find('#frames').hidden = count <= 1;
    slider.max = String(count);
    const update = (index: number) => {
      slider.value = String(index + 1);
      find('output').textContent = `${index + 1} / ${count}`;
    };
    update(0);
    viewer.onFrameChange = (_, index) => {
      update(index);
      measurements.refresh();
    };
    slider.oninput = () => {
      stop();
      viewer.setFrame4D(image.id, slider.valueAsNumber - 1);
    };
    play.onclick = () => {
      if (timer !== undefined) return stop();
      play.textContent = 'Pause';
      timer = window.setInterval(() => viewer.setFrame4D(image.id, slider.valueAsNumber % count), 250);
    };
    tools.hidden = false;
  }
  const ready = open();
  // A host can use the built-in error display alone or await ready itself.
  void ready.catch((error) => {
    if (!signal.aborted) fail('Unable to display image. Check WebGL2 support and image data. ' + String(error));
  });
  return { ready, closed, destroy };
}
