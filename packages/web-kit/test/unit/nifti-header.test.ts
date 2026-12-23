import { gzipSync } from 'fflate';
import { expect, test } from 'vitest';
import { niftiHeader } from '../../src/shell/nifti-header';

const header = (v2 = false, little = true, dimensions = [128, 256, 11]) => {
  const bytes = new Uint8Array(v2 ? 540 : 348);
  const view = new DataView(bytes.buffer);
  view.setInt32(0, bytes.length, little);
  bytes.set(new TextEncoder().encode(v2 ? 'n+2\0\r\n\x1a\n' : 'n+1\0'), v2 ? 4 : 344);
  [dimensions.length, ...dimensions].forEach((n, i) => {
    if (v2) view.setBigInt64(16 + i * 8, BigInt(n), little);
    else view.setInt16(40 + i * 2, n, little);
  });
  const spacing = (units: number, ...steps: number[]) => {
    if (v2) view.setInt32(500, units, little);
    else view.setUint8(123, units);
    steps.forEach((n, i) => {
      if (v2) view.setFloat64(112 + 8 * i, n, little);
      else view.setFloat32(80 + 4 * i, n, little);
    });
  };
  spacing(2 | 8, 2, 1, 10);
  return { bytes, view, spacing };
};

const read = (bytes: Uint8Array, name = 'scan.nii') =>
  niftiHeader({ name, buf: new Uint8Array(bytes).buffer }, new AbortController().signal);

test.each([[false, false], [false, true], [true, false], [true, true]])('NIfTI v2=%s little=%s reads both plain and gzip data', async (v2, little) => {
  const { bytes } = header(v2, little);
  const plain = await read(bytes);
  expect(plain).toEqual({
    rows: 256, columns: 128, slices: 11, volumes: 1,
    pixelSpacing: [1, 2], spacingBetweenSlices: 10, imageOrientationPatient: null,
  });
  expect(await read(gzipSync(bytes), 'scan.nii.gz')).toEqual(plain);
});

test('sform column norms give the pixel steps, with sagittal directions converted from RAS to LPS', async () => {
  const { bytes, view } = header(true, false);
  view.setInt32(344, 1, false);
  view.setInt32(348, 1, false);
  [0, 0, 5, -20, -1, 0, 0, 30, 0, 3, 0, 10].forEach((value, i) => view.setFloat64(400 + 8 * i, value, false));
  const got = await read(bytes);
  expect(got.pixelSpacing).toEqual([3, 1]);
  expect(got.spacingBetweenSlices).toBe(5);
  expect(got.imageOrientationPatient?.map((v) => v + 0)).toEqual([0, 1, 0, 0, 0, 1]);
  view.setFloat64(400 + 8 * 5, 6, false);
  expect((await read(bytes)).imageOrientationPatient).toBeNull();
});

test('qform rotation applies when sform is absent and a malformed quaternion supplies no plane', async () => {
  const { bytes, view } = header();
  view.setInt16(252, 1, true);
  view.setFloat32(264, Math.SQRT1_2, true);
  const orientation = (await read(bytes)).imageOrientationPatient;
  [0, -1, 0, 1, 0, 0].forEach((value, i) => expect(orientation?.[i]).toBeCloseTo(value, 5));
  view.setFloat32(264, 2, true);
  expect((await read(bytes)).imageOrientationPatient).toBeNull();
});

test('scale spatial units like the Python loader and leave invalid steps unknown', async () => {
  const { bytes, spacing } = header(true);
  for (const [unit, factor] of [[0, 1], [1, 0.001], [3, 1000]] as const) {
    spacing(unit | 16, 2 * factor, factor, 10 * factor);
    expect(await read(bytes)).toMatchObject({ pixelSpacing: [1, 2], spacingBetweenSlices: 10 });
  }
  spacing(2, NaN, 1, 0);
  expect(await read(bytes)).toMatchObject({ pixelSpacing: null, spacingBetweenSlices: null });
  spacing(4, 2, 1, 10);
  await expect(read(bytes)).rejects.toThrow(/spatial unit/);
});

test('one slice for 2D, and extra volumes are counted separately from slices', async () => {
  expect(await read(header(false, true, [192, 256]).bytes)).toMatchObject({ slices: 1, volumes: 1, spacingBetweenSlices: null });
  expect(await read(header(true, false, [192, 256, 11, 3]).bytes)).toMatchObject({ slices: 11, volumes: 3 });
});

test('rejects unrecognized, truncated and paired headers and unsafe dimensions with the input filename', async () => {
  const pair = header().bytes;
  pair[345] = 'i'.charCodeAt(0);
  for (const bad of [
    pair, new Uint8Array(80), header(true).bytes.slice(0, 500), new Uint8Array([0x1f, 0x8b, 1]),
    header(false, false, [4, -1]).bytes, header(true, true, [2 ** 53, 1]).bytes, header(false, true, [0, 1]).bytes,
  ]) await expect(read(bad, 'bad.nii')).rejects.toThrow(/NIfTI header for bad.nii/);
});

test('gzip preview needs only a prefix, while Python will still validate the entire file', async () => {
  const image = new Uint8Array(64 * 1024);
  image.set(header().bytes);
  const prefix = gzipSync(image, { level: 0 }).subarray(0, 4096);
  expect((await read(prefix)).slices).toBe(11);
});

test('cancellation wins before or during a gzip read', async () => {
  const file = { name: 'x.nii.gz', buf: new Uint8Array(gzipSync(header().bytes)).buffer };
  const ctl = new AbortController();
  const pending = niftiHeader(file, ctl.signal);
  ctl.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  await expect(niftiHeader(file, ctl.signal)).rejects.toMatchObject({ name: 'AbortError' });
});
