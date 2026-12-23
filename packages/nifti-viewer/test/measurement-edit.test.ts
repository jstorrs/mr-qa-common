import { expect, test } from 'vitest';
import { adjust, hitTest, validAdjustment } from '../src/measurement-edit';
import type { Slice } from '../src/measurement-display';

// The image spans 0–100 on each axis. Only 30–70 is visible after zooming.
const slice: Slice = {
  key: 'axial',
  columns: 50,
  rows: 100,
  dx: 2,
  dy: 1,
  read: () => 0,
  bounds: [0, 0, 80, 80],
  contains: ({ x, y }) => x >= 0 && x <= 80 && y >= 0 && y <= 80,
  toScreen: ({ x, y }) => ({ x: 2 * (x - 30), y: 2 * (70 - y) }),
  fromScreen: ({ x, y }) => ({ x: 30 + x / 2, y: 70 - y / 2 }),
};
const center = { x: 50, y: 50 };
const start = { x: 10, y: 10 };

test.each(['Ruler', 'Caliper', 'Angle'] as const)('%s allows dragging a visible vertex after zooming', (shape) => {
  const points = shape === 'Angle' ? [start, center, { x: 90, y: 10 }] : [start, center];
  const grip = hitTest(shape, points, undefined, slice.toScreen, slice.toScreen(center), 9)!;
  const next = adjust(points, grip, { x: 20, y: -20 });
  expect(next[1]).toEqual({ x: 70, y: 30 });
  expect(validAdjustment(next, slice, grip)).toBe(true);
  expect(validAdjustment(adjust(points, grip, { x: 21, y: -20 }), slice, grip)).toBe(false);
});

test.each(['Rectangle', 'Ellipse'] as const)('%s checks the dragged corner even when both endpoints are hidden', (shape) => {
  const points = [{ x: 50, y: 10 }, { x: 90, y: 50 }];
  const grip = hitTest(shape, points, undefined, slice.toScreen, slice.toScreen(center), 9)!;
  const next = adjust(points, grip, { x: -5, y: 10 });
  expect(next).toEqual([{ x: 45, y: 10 }, { x: 90, y: 60 }]);
  expect(validAdjustment(next, slice, grip)).toBe(true);
  expect(validAdjustment(adjust(points, grip, { x: -5, y: 21 }), slice, grip)).toBe(false);
});

test('all points must remain in the image, including hidden and stationary points', () => {
  const points = [start, center];
  const grip = hitTest('Ruler', points, undefined, slice.toScreen, slice.toScreen(center), 9)!;
  expect(validAdjustment([{ x: 0, y: 100 }, center], slice, grip)).toBe(true);
  expect(validAdjustment([{ x: -1, y: 100 }, center], slice, grip)).toBe(false);
  const padded = { ...slice, contains: () => true };
  expect(validAdjustment([start, { x: 101, y: 50 }], padded, grip)).toBe(false);
});

test('drafts and whole-shape moves still require every point to be visible', () => {
  expect(validAdjustment([start, center], slice)).toBe(false);
  expect(validAdjustment([start, center], slice, { kind: 'move' })).toBe(false);
});
