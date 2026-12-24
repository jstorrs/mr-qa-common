import { zipSync } from 'fflate';
import { describe, expect, test } from 'vitest';
import { assertClose, centralNames, unzip } from '../../e2e/check.mjs';

describe('assertClose', () => {
  const native = { snr: 100, notes: [null, 'x'], lcd: { snr2: 1 } };

  test('passes numbers within the tolerance, looser for a key that is given one', () => {
    assertClose({ snr: 100 + 1e-8, notes: [null, 'x'], lcd: { snr2: 1 } }, native);
    assertClose({ ...native, lcd: { snr2: 1 + 1e-7 } }, native, { rtolByKey: { snr2: 1e-6 } });
  });

  test.each([
    ['a number', { ...native, snr: 100.1 }, /record\.snr: 100\.1/],
    ['a nested number', { ...native, lcd: { snr2: 1 + 1e-7 } }, /record\.lcd\.snr2/],
    ['null for text', { ...native, notes: ['', 'x'] }, /notes\[0\]/],
    ['a key more', { ...native, extra: 1 }, /record: keys/],
    ['an item less', { ...native, notes: [null] }, /record\.notes/],
  ])('refuses %s', (_, actual, where) => {
    expect(() => assertClose(actual, native)).toThrow(where);
  });
});

test('unzip gives the entries in archive order and refuses a repeated name', () => {
  const zip = Buffer.from(zipSync({ 'b.txt': new Uint8Array([1]), 'a.txt': new Uint8Array([2]) }));
  expect(centralNames(zip)).toEqual(['b.txt', 'a.txt']);
  expect(unzip(zip)['a.txt']).toEqual(Buffer.from([2]));
  const repeated = Buffer.from(zip.toString('latin1').replaceAll('b.txt', 'a.txt'), 'latin1');
  expect(() => unzip(repeated)).toThrow('duplicate entry names');
});
