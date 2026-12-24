import { expect, test } from 'vitest';
import { placeLabels } from '../../src/core/labels';

const frame = { x: 0, y: 0, width: 100, height: 100 };
const box = (x: number, y: number) => ({ x, y, width: 30, height: 10 });

test('a label is moved inside the picture', () => {
  expect(placeLabels([box(90, -5)], frame)).toEqual([box(70, 0)]);
});
test('a label moves to the nearest place clear of the earlier ones', () => {
  expect(placeLabels([box(10, 50), box(15, 53), box(12, 50)], frame)).toEqual([box(10, 50), box(15, 60), box(12, 40)]);
});
test('a label with no clear place stays where it was wanted', () => {
  const low = { ...frame, height: 10 };
  expect(placeLabels([box(0, 0), box(0, 0)], low)).toEqual([box(0, 0), box(0, 0)]);
});
