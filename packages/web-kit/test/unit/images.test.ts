import { expect, test } from 'vitest';
import { decodeImages } from '../../src/core/images';

const encoded = (values: number[]): string => btoa(String.fromCharCode(...new Uint8Array(new Uint16Array(values).buffer)));

test('images are split in order', () => {
  const images = decodeImages({ count: 2, rows: 1, columns: 2, scale: 1, pixels: encoded([1, 2, 3, 65535]) });
  expect(images.map((i) => [...i.pixels])).toEqual([[1, 2], [3, 65535]]);
});

test('a short buffer is refused', () => {
  expect(() => decodeImages({ count: 2, rows: 1, columns: 2, scale: 1, pixels: encoded([1]) })).toThrow('unexpected size');
});
