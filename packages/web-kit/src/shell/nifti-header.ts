/** Preliminary geometry for intake. Python still checks the full stream, samples and supported layouts. */
import type { OutputFile } from '../core/dcm2niix';

export interface NiftiGeometry {
  readonly rows: number;
  readonly columns: number;
  readonly slices: number;
  readonly volumes: number;
  readonly pixelSpacing: readonly number[] | null;
  readonly spacingBetweenSlices: number | null;
  readonly imageOrientationPatient: readonly number[] | null;
}

const NIFTI1 = 348;
const NIFTI2 = 540;

// Feed small pieces so that even a very compressible image cannot inflate in one write.
// Bound the compressed prefix as well, in case a gzip name or comment never ends.
const headerBytes = async (buf: ArrayBuffer, signal: AbortSignal): Promise<Uint8Array> => {
  const input = new Uint8Array(buf);
  if (input[0] !== 0x1f || input[1] !== 0x8b) return input.subarray(0, NIFTI2);
  let at = 0;
  const compressed = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (at === input.length) return controller.close();
      if (at >= 128 * 1024) throw new Error('gzip header exceeds the NIfTI preview limit');
      const chunk = input.subarray(at, at + 1024);
      at += chunk.length;
      controller.enqueue(chunk);
    },
  });
  const reader = compressed.pipeThrough(new DecompressionStream('gzip'), { signal }).getReader();
  const bytes = new Uint8Array(NIFTI2);
  let have = 0;
  try {
    while (have < bytes.length) {
      const chunk = await reader.read();
      if (chunk.done) break;
      const part = chunk.value.subarray(0, bytes.length - have);
      bytes.set(part, have);
      have += part.length;
      if (have >= NIFTI1) {
        const size = new DataView(bytes.buffer);
        if (size.getInt32(0, true) === NIFTI1 || size.getInt32(0, false) === NIFTI1) break;
      }
    }
    return bytes.subarray(0, have);
  } finally {
    await reader.cancel().catch(() => undefined);
  }
};

type Axis = [number, number, number];
const unit = ([x, y, z]: Axis): Axis => {
  const length = Math.hypot(x, y, z);
  return [x / length, y / length, z / length];
};

/** First two voxel directions in RAS+ become DICOM row and column directions in LPS+. */
const orientation = (i: Axis, j: Axis): number[] | null => {
  const [a, b, c] = unit(i), [d, e, f] = unit(j);
  if (!(Math.abs(a * d + b * e + c * f) < 0.001)) return null;
  return [-a, -b, c, -d, -e, f];
};

const quaternionOrientation = (b: number, c: number, d: number): number[] | null => {
  const squared = 1 - b * b - c * c - d * d;
  if (squared < -1e-6) return null;
  const a = Math.sqrt(Math.max(0, squared));
  // The qfac sign applies only to the third axis.
  return orientation(
    [1 - 2 * (c * c + d * d), 2 * (b * c + a * d), 2 * (b * d - a * c)],
    [2 * (b * c - a * d), 1 - 2 * (b * b + d * d), 2 * (c * d + a * b)],
  );
};

const geometry = (bytes: Uint8Array): NiftiGeometry => {
  if (bytes.length < 4) throw new Error('truncated NIfTI header');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const little = [NIFTI1, NIFTI2].includes(view.getInt32(0, true));
  const size = view.getInt32(0, little);
  if (size !== NIFTI1 && size !== NIFTI2) throw new Error('expected a NIfTI-1 or NIfTI-2 header');
  if (bytes.length < size) throw new Error(`truncated NIfTI header (expected ${size} bytes)`);
  const v2 = size === NIFTI2;
  const magic = v2 ? 4 : 344;
  if (String.fromCharCode(...bytes.subarray(magic, magic + 4)) !== (v2 ? 'n+2\0' : 'n+1\0'))
    throw new Error('expected a single-file NIfTI image (.nii or .nii.gz)');

  const dim = (index: number) => v2 ? Number(view.getBigInt64(16 + 8 * index, little)) : view.getInt16(40 + 2 * index, little);
  const rank = dim(0);
  if (rank < 2 || rank > 7) throw new Error('expected 2 to 7 NIfTI dimensions');
  const dimensions = Array.from({ length: rank }, (_, i) => dim(i + 1));
  if (!dimensions.every((n) => Number.isSafeInteger(n) && n > 0) || !Number.isSafeInteger(dimensions.reduce((a, b) => a * b)))
    throw new Error('invalid NIfTI dimensions');
  const volumes = dimensions.slice(3).reduce((a, b) => a * b, 1);

  const value = (start: number, index: number) =>
    v2 ? view.getFloat64(start + 8 * index, little) : view.getFloat32(start + 4 * index, little);
  const units = (v2 ? view.getInt32(500, little) : view.getUint8(123)) & 7;
  // Like the projects' Python loaders, assume millimeters when the unit is unspecified.
  const mm = [1, 1000, 1, 0.001][units];
  if (mm === undefined) throw new Error(`invalid NIfTI spatial unit ${units}`);
  const pixdim = (axis: number) => value(v2 ? 104 : 76, axis) * mm;
  let dx = pixdim(1), dy = pixdim(2), dz = pixdim(3);
  let imageOrientationPatient: number[] | null = null;
  const sform = v2 ? view.getInt32(348, little) : view.getInt16(254, little);
  const qform = v2 ? view.getInt32(344, little) : view.getInt16(252, little);
  if (sform > 0 && sform <= 5) {
    // The sform affine determines physical voxel sizes when present, as in the Python loader.
    const s = (i: number) => value(v2 ? 400 : 280, i);
    const i: Axis = [s(0), s(4), s(8)], j: Axis = [s(1), s(5), s(9)];
    dx = Math.hypot(...i) * mm;
    dy = Math.hypot(...j) * mm;
    dz = Math.hypot(s(2), s(6), s(10)) * mm;
    imageOrientationPatient = orientation(i, j);
  } else if (qform > 0 && qform <= 5) {
    const q = (i: number) => value(v2 ? 352 : 256, i);
    imageOrientationPatient = quaternionOrientation(q(0), q(1), q(2));
  }
  const valid = (n: number) => Number.isFinite(n) && n > 0;
  return {
    rows: dimensions[1]!, columns: dimensions[0]!, slices: dimensions[2] ?? 1, volumes,
    pixelSpacing: valid(dx) && valid(dy) ? [dy, dx] : null,
    spacingBetweenSlices: rank >= 3 && valid(dz) ? dz : null,
    imageOrientationPatient,
  };
};

export const niftiHeader = async (file: OutputFile, signal: AbortSignal): Promise<NiftiGeometry> => {
  signal.throwIfAborted();
  try {
    const bytes = await headerBytes(file.buf, signal);
    signal.throwIfAborted();
    return geometry(bytes);
  } catch (error) {
    signal.throwIfAborted();
    throw new Error(`Cannot read the NIfTI header for ${file.name}: ${error instanceof Error ? error.message : error}`);
  }
};
