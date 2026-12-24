/** One slice large, and every slice of the stack as a thumbnail that selects it. */
import { toRgba, type DisplayWindow } from '../core/generator';
import { h } from './ui/h';

export interface Stack {
  readonly name: string;
  readonly rows: number;
  readonly columns: number;
  readonly slices: readonly Uint16Array[];
}

export interface SliceViewer {
  /** Show a stack, keeping the selected slice where the stack has it. */
  show(stack: Stack, window: DisplayWindow): void;
  /** The selected slice, from 0. */
  readonly slice: number;
  select(slice: number): void;
}

const draw = (canvas: HTMLCanvasElement, pixels: Uint16Array, { rows, columns }: Stack, window: DisplayWindow): void => {
  canvas.width = columns;
  canvas.height = rows;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot draw the images.');
  context.putImageData(new ImageData(toRgba(pixels, window), columns, rows), 0, 0);
};

export const mountSliceViewer = (host: {
  readonly canvas: HTMLCanvasElement;
  readonly caption: HTMLElement;
  readonly strip: HTMLElement;
  /** The user chose another slice. */
  readonly onSelect?: (slice: number) => void;
}): SliceViewer => {
  let shown: { stack: Stack; window: DisplayWindow } | undefined;
  let slice = 0;

  const drawSlice = (): void => {
    if (!shown) return;
    const { stack, window } = shown;
    draw(host.canvas, stack.slices[slice]!, stack, window);
    const where = `${stack.name}, slice ${slice + 1} of ${stack.slices.length}`;
    host.caption.textContent = where;
    host.canvas.setAttribute('aria-label', where);
    for (const [i, button] of [...host.strip.children].entries()) button.setAttribute('aria-pressed', String(i === slice));
  };

  const thumbnail = (i: number): HTMLElement =>
    h('button', {
      attrs: { type: 'button', 'aria-label': `Slice ${i + 1}` },
      on: {
        click: () => {
          slice = i;
          drawSlice();
          host.onSelect?.(i);
        },
      },
    }, h('canvas'), String(i + 1));

  return {
    get slice() {
      return slice;
    },
    select(next) {
      slice = Math.max(0, Math.min(next, (shown?.stack.slices.length ?? next + 1) - 1));
      drawSlice();
    },
    show(stack, window) {
      shown = { stack, window };
      slice = Math.min(slice, stack.slices.length - 1);
      // The buttons are kept between stacks of one size, so keyboard focus is too.
      if (host.strip.children.length !== stack.slices.length) host.strip.replaceChildren(...stack.slices.map((_, i) => thumbnail(i)));
      for (const [i, canvas] of [...host.strip.querySelectorAll('canvas')].entries()) draw(canvas, stack.slices[i]!, stack, window);
      drawSlice();
    },
  };
};
