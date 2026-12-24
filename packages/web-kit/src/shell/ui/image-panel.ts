/** A slice, or a crop of it, with the shapes a test measured drawn on top in the slice's pixel coordinates. */
import { toRgba, type DisplayWindow } from '../../core/generator';
import { placeLabels, type LabelBox } from '../../core/labels';
import { svg } from './svg';
import { h } from './h';

export interface Slice {
  readonly rows: number;
  readonly columns: number;
  readonly pixels: Uint16Array;
}
export interface Crop {
  readonly row0: number;
  readonly col0: number;
  readonly row1: number;
  readonly col1: number;
}
/** `bad` draws a shape as a failure, and `second` as another kind of thing than the rest. Say which is which in words too. */
interface Marked {
  readonly label?: string;
  readonly bad?: boolean;
  readonly second?: boolean;
}
export type DrawnShape = Marked & (
  | ({ readonly type: 'line' } & Crop)
  | ({ readonly type: 'rect' } & Crop)
  | { readonly type: 'circle' | 'point'; readonly row: number; readonly col: number; readonly radius: number }
  /** A closed outline, dashed. */
  | { readonly type: 'outline'; readonly points: readonly (readonly [col: number, row: number])[] }
  /** Whole pixels, tinted: the runs of each row. */
  | { readonly type: 'region'; readonly runs: readonly (readonly [row: number, col: number, length: number])[] }
);

// On images the colours stay the same in both themes: the background is always an image.
const COLOURS = { plain: '#5cc8e8', second: '#f2b84b', bad: '#ff7a66' };
const colourOf = ({ bad, second }: Marked): string => (bad ? COLOURS.bad : second ? COLOURS.second : COLOURS.plain);

export const drawSlice = (canvas: HTMLCanvasElement, { rows, columns, pixels }: Slice, window: DisplayWindow): void => {
  canvas.width = columns;
  canvas.height = rows;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot draw the images.');
  context.putImageData(new ImageData(toRgba(pixels, window), columns, rows), 0, 0);
};

const cropped = ({ columns, pixels }: Slice, { row0, col0, row1, col1 }: Crop): Slice => {
  const size = { rows: row1 - row0 + 1, columns: col1 - col0 + 1 };
  const out = new Uint16Array(size.rows * size.columns);
  for (let r = 0; r < size.rows; r++) {
    const start = (row0 + r) * columns + col0;
    out.set(pixels.subarray(start, start + size.columns), r * size.columns);
  }
  return { ...size, pixels: out };
};

/** Where a shape's label is wanted: three quarters along a line, which keeps lines that cross in the middle apart. */
const anchor = (shape: DrawnShape): readonly [x: number, y: number] =>
  shape.type === 'line' ? [shape.col0 + 0.75 * (shape.col1 - shape.col0), shape.row0 + 0.75 * (shape.row1 - shape.row0)]
    : shape.type === 'rect' ? [shape.col0, shape.row0]
      : shape.type === 'outline' ? shape.points.reduce(([x, y], [col, row]) => (row < y ? [col, row] : [x, y]), [0, Infinity])
        : shape.type === 'region' ? [shape.runs[0]?.[1] ?? 0, shape.runs[0]?.[0] ?? 0]
          : [shape.col + 0.7 * shape.radius, shape.row - shape.radius];

export interface ImagePanelOptions {
  readonly slice: Slice;
  readonly window: DisplayWindow;
  readonly shapes?: readonly DrawnShape[];
  readonly crop?: Crop | null;
  /** What the picture shows, for a reader who cannot see it. */
  readonly alt: string;
  readonly labels?: boolean;
}

export const imagePanel = ({ slice, window, shapes = [], crop, alt, labels = true }: ImagePanelOptions): HTMLElement => {
  const area = crop
    ? { row0: Math.max(0, Math.floor(crop.row0)), col0: Math.max(0, Math.floor(crop.col0)), row1: Math.min(slice.rows - 1, Math.ceil(crop.row1)), col1: Math.min(slice.columns - 1, Math.ceil(crop.col1)) }
    : { row0: 0, col0: 0, row1: slice.rows - 1, col1: slice.columns - 1 };
  const [width, height] = [area.col1 - area.col0 + 1, area.row1 - area.row0 + 1];
  const canvas = h('canvas');
  drawSlice(canvas, cropped(slice, area), window);

  // A pixel's centre is a whole number, so its edge is half a pixel before.
  const frame: LabelBox = { x: area.col0 - 0.5, y: area.row0 - 0.5, width, height };
  const long = Math.max(width, height);
  const [weight, size] = [long * 0.0045, long * 0.026];
  const drawing = svg('svg', { viewBox: `${frame.x} ${frame.y} ${width} ${height}`, 'aria-hidden': 'true' });
  for (const shape of shapes) {
    const style = { fill: 'none', stroke: colourOf(shape), 'stroke-width': weight };
    if (shape.type === 'line') drawing.append(svg('line', { x1: shape.col0, y1: shape.row0, x2: shape.col1, y2: shape.row1, ...style }));
    else if (shape.type === 'rect')
      drawing.append(svg('rect', { x: shape.col0 - 0.5, y: shape.row0 - 0.5, width: shape.col1 - shape.col0 + 1, height: shape.row1 - shape.row0 + 1, ...style, ...(shape.label ? {} : { 'stroke-dasharray': `${weight * 3} ${weight * 2}` }) }));
    else if (shape.type === 'outline')
      drawing.append(svg('polygon', { points: shape.points.map(([x, y]) => `${x},${y}`).join(' '), ...style, 'stroke-dasharray': `${weight * 3} ${weight * 2}` }));
    else if (shape.type === 'region')
      drawing.append(svg('path', { d: shape.runs.map(([row, col, length]) => `M${col - 0.5} ${row - 0.5}h${length}v1h${-length}z`).join(''), fill: colourOf(shape), 'fill-opacity': 0.45 }));
    else {
      const radius = shape.type === 'point' ? shape.radius + 1.2 : shape.radius;
      drawing.append(svg('circle', { cx: shape.col, cy: shape.row, r: radius, ...style, ...(shape.type === 'point' && shape.bad ? { 'stroke-dasharray': `${weight * 2} ${weight * 1.5}` } : {}) }));
    }
  }
  if (labels) {
    const named = shapes.filter((s) => s.label);
    const middle = frame.x + width / 2;
    const boxes = placeLabels(named.map((shape) => {
      const [x, y] = anchor(shape);
      const w = shape.label!.length * size * 0.56 + size * 0.7;
      return { x: shape.type === 'line' && x < middle ? x - w - size / 2 : x + size / 2, y: y - size * 1.6, width: w, height: size * 1.5 };
    }), frame);
    for (const [i, shape] of named.entries()) {
      const box = boxes[i]!;
      drawing.append(
        svg('rect', { x: box.x, y: box.y, width: box.width, height: box.height, fill: '#000', 'fill-opacity': 0.75 }),
        svg('text', { x: box.x + size * 0.35, y: box.y + size * 1.1, 'font-size': size, fill: colourOf(shape) }, shape.label!));
    }
  }
  const el = h('div', { class: 'image-panel', attrs: { role: 'img', 'aria-label': alt } }, canvas, drawing);
  el.style.aspectRatio = `${width} / ${height}`;
  return el;
};
