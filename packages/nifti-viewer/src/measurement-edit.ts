import { distance, region, type Plane, type Point } from './measure';
import type { Slice } from './measurement-display';

export type Shape = 'Ruler' | 'Caliper' | 'Angle' | 'Rectangle' | 'Ellipse' | 'Circle';
export type Grip =
  | { kind: 'move' }
  | { kind: 'vertex'; xIndex: number; yIndex: number; at: Point }
  | { kind: 'radius'; at: Point };

export function handles(shape: Shape, points: Point[], diameter?: number) {
  const [a, b] = points;
  if (shape === 'Circle') {
    const radius = diameter === undefined ? distance(a, b) : diameter / 2;
    return [
      { x: a.x + radius, y: a.y },
      { x: a.x - radius, y: a.y },
      { x: a.x, y: a.y + radius },
      { x: a.x, y: a.y - radius },
    ].map((at) => ({ kind: 'radius' as const, at }));
  }
  // A box corner can take its horizontal and vertical coordinates from
  // different endpoints. The diagonally opposite corner stays fixed.
  const corners =
    shape === 'Rectangle' || shape === 'Ellipse'
      ? [
          [0, 0],
          [1, 1],
          [0, 1],
          [1, 0],
        ]
      : points.map((_, index) => [index, index]);
  return corners.map(([xIndex, yIndex]) => ({
    kind: 'vertex' as const,
    xIndex,
    yIndex,
    at: { x: points[xIndex].x, y: points[yIndex].y },
  }));
}

function nearSegment(p: Point, a: Point, b: Point, tolerance: number) {
  const x = b.x - a.x,
    y = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * x + (p.y - a.y) * y) / (x * x + y * y || 1)));
  return distance(p, { x: a.x + t * x, y: a.y + t * y }) <= tolerance;
}

export function hitTest(
  shape: Shape,
  points: Point[],
  diameter: number | undefined,
  project: (p: Point) => Point,
  pos: Point,
  tolerance: number,
): Grip | undefined {
  let nearest: Grip | undefined;
  let best = tolerance;
  for (const grip of handles(shape, points, diameter)) {
    const d = distance(project(grip.at), pos);
    if (d <= best) {
      best = d;
      nearest = grip;
    }
  }
  const [a, b, c] = points.map(project);
  if (shape === 'Circle' || shape === 'Ellipse' || shape === 'Rectangle') {
    const roi = region(shape, points[0], points[1], diameter);
    const center = project(roi);
    const edge = project({ x: roi.x + roi.rx, y: roi.y + roi.ry });
    const rx = Math.abs(edge.x - center.x),
      ry = Math.abs(edge.y - center.y);
    const u = Math.abs(pos.x - center.x) / rx,
      v = Math.abs(pos.y - center.y) / ry;
    // Keep the middle available for moving even very small regions.
    if (u < 0.5 && v < 0.5) return { kind: 'move' };
    if (nearest) return nearest;
    if (roi.rectangle ? u <= 1 && v <= 1 : u * u + v * v <= 1) return { kind: 'move' };
    return;
  }
  if (nearest) return nearest;
  if (nearSegment(pos, a, b, tolerance) || (c && nearSegment(pos, b, c, tolerance))) return { kind: 'move' };
}

// Use the original geometry for every pointer event so grabbing slightly
// off-center doesn't move a handle and rounding errors don't accumulate.
export function adjust(points: Point[], grip: Grip, delta: Point): Point[] {
  const shift = (p: Point) => ({ x: p.x + delta.x, y: p.y + delta.y });
  if (grip.kind === 'move') return points.map(shift);
  if (grip.kind === 'radius') return [points[0], shift(grip.at)];
  const next = points.map((p) => ({ ...p }));
  next[grip.xIndex].x += delta.x;
  next[grip.yIndex].y += delta.y;
  return next;
}

export function inside(p: Point, plane: Plane) {
  return p.x >= 0 && p.y >= 0 && p.x <= plane.dx * plane.columns && p.y <= plane.dy * plane.rows;
}

export function validAdjustment(points: Point[], slice: Slice, grip?: Grip) {
  if (!points.every((p) => inside(p, slice))) return false;
  const visible = (p: Point) => slice.contains(slice.toScreen(p));
  // Zoom can hide the other vertices. For a box, the dragged corner
  // can even be visible when both stored endpoints are offscreen.
  if (grip?.kind === 'vertex') return visible({ x: points[grip.xIndex].x, y: points[grip.yIndex].y });
  return points.every(visible);
}
