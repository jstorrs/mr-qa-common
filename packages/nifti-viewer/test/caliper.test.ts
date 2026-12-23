import { expect, test } from 'vitest';
import { caliperProfile, outerCrossings } from '../src/measure';
import { describe as reading, type Measurement, type Slice } from '../src/measurement-display';

const points = [{ x: 0.5, y: 3.5 }, { x: 32.5, y: 3.5 }];
function slice(read: Slice['read']): Slice {
  return {
    columns: 33, rows: 7, dx: 1, dy: 1, read,
    key: 'axial', bounds: [], contains: () => true, fromScreen: p => p, toScreen: p => p,
  };
}

const caliper: Measurement = {
  id: 'C1', shape: 'Caliper', slice: 'axial', points, width: 4, level: 50, baseline: 'zero',
};

test('a single extreme voxel leaves sharp edges at their original half-height crossings', () => {
  const plane = slice(x => x === 16 ? 10000 : x >= 8 && x <= 24 ? 100 : 0);
  const profile = caliperProfile(plane, points[0], points[1]);
  expect(outerCrossings(profile, 50, 'zero')).toEqual({
    threshold: 50, left: 7.5 / 32, right: 24.5 / 32, dark: false,
  });
  const dark = { ...profile, values: profile.values.map(v => 120 - v) };
  expect(outerCrossings(dark, 50, 'low')).toEqual({
    threshold: 70, left: 7.5 / 32, right: 24.5 / 32, dark: true,
  });
});

test('a single voxel on a diagonal does not set the threshold', () => {
  const plane = { ...slice((x, y) => x === 16 && y === 16 ? 10000 : x >= 8 && x <= 24 ? 100 : 0), rows: 33 };
  const a = { x: 0.5, y: 0.5 }, b = { x: 32.5, y: 32.5 };
  for (const [start, end] of [[a, b], [b, a]]) {
    const edges = outerCrossings(caliperProfile(plane, start, end), 50, 'zero');
    expect(edges.threshold).toBeCloseTo(50);
    expect(edges.left).toBeCloseTo(7.5 / 32);
    expect(edges.right).toBeCloseTo(24.5 / 32);
  }
});

test('one voxel cannot set the threshold on a diagonal at the sampling cap', () => {
  const plane = { ...slice((x, y) => x === 2700 && y === 2700 ? 10000 : 0), columns: 5401, rows: 5401 };
  const spike = caliperProfile(plane, { x: 0.5, y: 0.5 }, { x: 5400.5, y: 5400.5 });
  expect(outerCrossings(spike, 50, 'zero').error).toMatch(/No sustained/);
});

test('a five-voxel plateau survives the sampling cap on an 8192-voxel line', () => {
  const plane = { ...slice(x => Math.abs(x - 4096) <= 2 ? 100 : 0), columns: 8193, dx: 0.5 };
  const line = [{ x: 0.25, y: 3.5 }, { x: 4096.25, y: 3.5 }];
  const result = reading({ ...caliper, points: line }, plane, 'mm', true, false);
  expect(result.detail).toContain('Threshold 50');
  expect(result.brief).toBe('2.5 mm');
  expect(result.plot?.split(' ')).toHaveLength(16385);
});

test('a width-averaged trapezoid uses the selected baseline and plots the raw peak', () => {
  // From x=4 to 12 the mean climbs from 20 to 100. The opposite ramp mirrors it.
  const plane = slice((x, y) => (x === 16 ? 280 : 20 + 10 * Math.max(0, Math.min(8, x - 4, 28 - x)))
    + Math.abs(y - 3) * 4 - 4);
  const zero = reading(caliper, plane, 'mm', true, false);
  expect(zero.brief).toBe('18 mm');
  expect(zero.detail).toContain('Threshold 50');
  expect(zero.plot).toContain('100,2');
  expect(zero.guides).toContain('M0 25 H200');
  const low = reading({ ...caliper, baseline: 'low', points: [...points].reverse() }, plane, 'mm', true, false);
  expect(low.brief).toBe('16 mm');
  expect(low.guides).toContain('M0 24 H200');
  expect(reading({ ...caliper, level: 55 }, plane, 'mm', true, false).brief).toBe('17 mm');
});

test('zero outside the profile range gives no measurement or off-plot guide', () => {
  const plane = slice(x => x < 8 || x > 24 ? 80 : 100);
  const result = reading(caliper, plane, 'mm', true, false);
  expect(result.detail).toContain('No crossings');
  expect(result.guides).toBeUndefined();
  expect(result.brief).toBe('');
  expect(reading({ ...caliper, baseline: 'low' }, plane, 'mm', true, false).brief).toBe('17 mm');
});

test('short profiles reduce the window and isolated peaks alone are insufficient', () => {
  const short = { values: [0, 10, 10, 10, 0], intervalsPerVoxel: 4 };
  expect(outerCrossings(short, 50, 'zero').threshold).toBe(5);
  expect(outerCrossings({ ...short, values: [1, 1, 1] }, 50, 'low').error).toMatch(/Flat/);
  const spike = caliperProfile(slice(x => x === 16 ? 1000 : 0), points[0], points[1]);
  expect(outerCrossings(spike, 50, 'zero').error).toMatch(/No sustained/);
});
