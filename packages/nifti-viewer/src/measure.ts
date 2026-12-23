// In-plane coordinates start at the outer edge of the first voxel.
// A voxel's center is (index + 0.5) * spacing on each axis.
export type Point = { x: number; y: number };
export interface Plane {
  columns: number;
  rows: number;
  dx: number;
  dy: number;
  read(column: number, row: number): number;
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function angle(a: Point, vertex: Point, b: Point): number | undefined {
  const x = a.x - vertex.x;
  const y = a.y - vertex.y;
  const u = b.x - vertex.x;
  const v = b.y - vertex.y;
  if (!(x || y) || !(u || v)) return;
  return (Math.atan2(Math.abs(x * v - y * u), x * u + y * v) * 180) / Math.PI;
}

export function region(kind: 'Circle' | 'Ellipse' | 'Rectangle', a: Point, b: Point, diameter?: number) {
  const circle = kind === 'Circle';
  const x = circle ? a.x : (a.x + b.x) / 2;
  const y = circle ? a.y : (a.y + b.y) / 2;
  const rx = circle ? (diameter === undefined ? distance(a, b) : diameter / 2) : Math.abs(a.x - b.x) / 2;
  const ry = circle ? rx : Math.abs(a.y - b.y) / 2;
  const rectangle = kind === 'Rectangle';
  return { x, y, rx, ry, rectangle, area: (rectangle ? 4 : Math.PI) * rx * ry };
}

export function statistics(plane: Plane, roi: ReturnType<typeof region>) {
  const { dx, dy, columns, rows, read } = plane;
  const { x, y, rx, ry, rectangle } = roi;
  if (!(rx > 0 && ry > 0)) return { error: 'Draw a larger region.' };
  if (x - rx < 0 || y - ry < 0 || x + rx > columns * dx || y + ry > rows * dy)
    return { error: 'Region extends outside the image. Move it inward or reduce its size.' };
  let count = 0,
    skipped = 0,
    mean = 0,
    m2 = 0,
    min = Infinity,
    max = -Infinity;
  const left = Math.max(0, Math.ceil((x - rx) / dx - 0.5));
  const right = Math.min(columns - 1, Math.floor((x + rx) / dx - 0.5));
  const top = Math.max(0, Math.ceil((y - ry) / dy - 0.5));
  const bottom = Math.min(rows - 1, Math.floor((y + ry) / dy - 0.5));
  for (let j = top; j <= bottom; j++) {
    const v = ((j + 0.5) * dy - y) / ry;
    for (let i = left; i <= right; i++) {
      if (!rectangle && (((i + 0.5) * dx - x) / rx) ** 2 + v * v > 1) continue;
      const value = read(i, j);
      if (!Number.isFinite(value)) {
        skipped++;
        continue;
      }
      const delta = value - mean;
      mean += delta / ++count;
      m2 += delta * (value - mean);
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
  }
  if (!count) return { error: 'No finite voxel centers inside this region.' };
  return { count, skipped, mean, sd: Math.sqrt(m2 / count), min, max };
}

export function profile(plane: Plane, a: Point, b: Point) {
  // Equally spaced nearest-voxel samples, including both endpoints.
  const { dx, dy, columns, rows, read } = plane;
  const steps = Math.min(2048, Math.max(1, Math.ceil(2 * Math.hypot((a.x - b.x) / dx, (a.y - b.y) / dy))));
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    const col = Math.min(columns - 1, Math.floor((a.x + (b.x - a.x) * t) / dx));
    const row = Math.min(rows - 1, Math.floor((a.y + (b.y - a.y) * t) / dy));
    return read(col, row);
  });
}

interface Strip {
  half: Point;
  corners: Point[];
  samples: number;
}

const samplesPerVoxel = 4;

// Construct the perpendicular in physical slice coordinates before converting
// to voxels. The displayed outline and the samples use the same geometry.
export function caliperStrip(plane: Plane, a: Point, b: Point, width: number): Strip | string {
  if (!Number.isFinite(width) || width < 0) return 'Enter a nonnegative averaging width.';
  const length = distance(a, b);
  if (!length) return 'Draw a longer line.';
  const half = { x: (((a.y - b.y) / length) * width) / 2, y: (((b.x - a.x) / length) * width) / 2 };
  const shift = (p: Point, sign: number) => ({ x: p.x + sign * half.x, y: p.y + sign * half.y });
  const corners = [shift(a, -1), shift(b, -1), shift(b, 1), shift(a, 1)];
  const { dx, dy, columns, rows } = plane;
  if (corners.some(({ x, y }) => x < 0 || y < 0 || x > columns * dx || y > rows * dy))
    return 'Averaging strip extends outside the image. Reduce the width or move the line.';
  const samples = Math.max(2, Math.ceil(2 * samplesPerVoxel * Math.hypot(half.x / dx, half.y / dy)));
  // Bound work per interactive update without silently undersampling wide strips.
  if (samples * (caliperSampling(plane, a, b).steps + 1) > 1_000_000)
    return 'Too many samples. Reduce the averaging width or shorten the line.';
  return { half, corners, samples };
}

// Window the same finite voxel centers as an area ROI. Intersect each row
// with the strip so long diagonal lines don't scan their entire bounding box.
export function stripRange({ dx, dy, columns, rows, read }: Plane, { corners }: Strip) {
  const ys = corners.map((p) => p.y);
  const first = Math.max(0, Math.ceil(Math.min(...ys) / dy - 0.5));
  const last = Math.min(rows - 1, Math.floor(Math.max(...ys) / dy - 0.5));
  let min = Infinity,
    max = -Infinity;
  for (let row = first; row <= last; row++) {
    const y = (row + 0.5) * dy;
    let left = Infinity,
      right = -Infinity;
    for (let k = 0; k < corners.length; k++) {
      const a = corners[k],
        b = corners[(k + 1) % corners.length];
      if (a.y === b.y || y < Math.min(a.y, b.y) || y > Math.max(a.y, b.y)) continue;
      const x = a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x);
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
    const start = Math.max(0, Math.ceil(left / dx - 0.5));
    const end = Math.min(columns - 1, Math.floor(right / dx - 0.5));
    for (let col = start; col <= end; col++) {
      const value = read(col, row);
      if (!Number.isFinite(value)) continue;
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
  }
  return min <= max ? { min, max } : undefined;
}

function caliperSampling({ dx, dy }: Plane, a: Point, b: Point) {
  const length = Math.hypot((b.x - a.x) / dx, (b.y - a.y) / dy);
  const steps = Math.max(1, Math.min(16384, Math.ceil(samplesPerVoxel * length)));
  return { steps, intervalsPerVoxel: length ? steps / length : 0 };
}

interface CaliperProfile {
  values: number[];
  intervalsPerVoxel: number;
}

// Bilinear interpolation at about four samples per voxel. Hold the outermost
// value in the half-voxel margin at the image boundary.
export function caliperProfile(plane: Plane, a: Point, b: Point, strip?: Strip): CaliperProfile {
  const { dx, dy, columns, rows, read } = plane;
  const { steps, intervalsPerVoxel } = caliperSampling(plane, a, b);
  const mix = (lo: number, hi: number, t: number) => (t === 0 || lo === hi ? lo : lo * (1 - t) + hi * t);
  function sample(px: number, py: number) {
    const x = Math.max(0, Math.min(columns - 1, px / dx - 0.5));
    const y = Math.max(0, Math.min(rows - 1, py / dy - 0.5));
    const col = Math.floor(x),
      row = Math.floor(y);
    const across = (j: number) => mix(read(col, j), read(Math.min(col + 1, columns - 1), j), x - col);
    return mix(across(row), across(Math.min(row + 1, rows - 1)), y - row);
  }
  const values = Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    const x = a.x + (b.x - a.x) * t,
      y = a.y + (b.y - a.y) * t;
    if (!strip) return sample(x, y);
    // Average equally spaced midpoints across the full width before finding
    // the intensity range or crossings. A running mean preserves flat profiles.
    let mean = 0;
    for (let j = 0; j < strip.samples; j++) {
      const offset = (2 * j + 1) / strip.samples - 1;
      const value = sample(x + strip.half.x * offset, y + strip.half.y * offset);
      mean += (value - mean) / (j + 1);
    }
    return mean;
  });
  return { values, intervalsPerVoxel };
}

export type Baseline = 'zero' | 'low';

// Bilinear interpolation spreads one voxel over up to 2√2 voxels along a
// diagonal. Round the three-voxel radius up at reduced sampling density so
// one voxel cannot fill a majority of the window. On short lines the full
// window spans at most half the line.
function sustainedRange({ values, intervalsPerVoxel }: CaliperProfile) {
  const radius = Math.min(3 * samplesPerVoxel, Math.ceil(3 * intervalsPerVoxel), Math.floor((values.length - 1) / 4));
  let low = Infinity,
    high = -Infinity;
  for (let i = radius; i < values.length - radius; i++) {
    const window = values.slice(i - radius, i + radius + 1).sort((a, b) => a - b);
    low = Math.min(low, window[radius]);
    high = Math.max(high, window[radius]);
  }
  return { low, high };
}

// Estimate signal levels on the filtered profile but interpolate crossings
// on the original samples. Positions are fractions of the full drawn line.
export function outerCrossings(profile: CaliperProfile, percent: number, baseline: Baseline) {
  const { values } = profile;
  if (!(percent > 0 && percent < 100)) return { error: 'Choose a level between 0 and 100%.' };
  if (values.length < 3 || !values.every(Number.isFinite))
    return { error: 'Draw a longer line across finite image data.' };
  const min = Math.min(...values),
    max = Math.max(...values);
  if (min === max) return { error: 'Flat profile. No edges detected.' };
  const { low, high } = sustainedRange(profile);
  const base = baseline === 'zero' ? 0 : low;
  if (base === high) return { error: 'No sustained signal change. Try extending the line.' };
  const threshold = base + (high - base) * (percent / 100);
  if (!(threshold > min && threshold < max))
    return { error: 'No crossings. Choose a threshold inside the profile range.', threshold };
  const end = values.length - 1;
  // Infer polarity from the endpoints while keeping the intensity threshold fixed.
  const dark = values[0] > threshold && values[end] > threshold;
  if (!dark && !(values[0] < threshold && values[end] < threshold))
    return { error: 'Place both ends below threshold for a bright object or above it for a dark insert.', threshold };
  function crossing(start: number, step: number) {
    let i = start;
    while (dark ? values[i + step] > threshold : values[i + step] < threshold) i += step;
    const t = (threshold - values[i]) / (values[i + step] - values[i]);
    return (i + step * t) / end;
  }
  const left = crossing(0, 1),
    right = crossing(end, -1);
  return { threshold, left, right, dark };
}
