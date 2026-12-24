import { expect, test } from 'vitest';
import { enrichSidecars } from '../../src/core/enrich-sidecars';
import { buildTree } from '../../src/core/tree';
import type { Instance, MrHeader } from '../../src/core/types';
import { mk } from '../../src/testing/instance';

const header: MrHeader = {
  manufacturer: null, manufacturerModelName: null, institutionName: null, institutionAddress: null,
  institutionalDepartmentName: null, deviceSerialNumber: null, stationName: null, magneticFieldStrength: null,
  acquisitionType: '2D', scanningSequence: null, sequenceName: null, sequenceVariant: null, protocolName: null,
  rows: 288, columns: 512, echoTime: 80, repetitionTime: null, numberOfAverages: 1, sliceThickness: null,
  spacingBetweenSlices: null, echoTrainLength: null, pixelSpacing: null, imageOrientationPatient: null,
  imagePositionPatient: null, acquisitionMatrix: [0, 256, 192, 0], phaseDirection: 'COL',
};
const series = (...instances: Instance[]) => buildTree(instances).patients[0]!.studies[0]!.series[0]!;
const source = (mr: Partial<MrHeader> = {}) => series({ ...mk(), mr: { ...header, ...mr } });
const output = (name: string, text = '') => ({ name, buf: new TextEncoder().encode(text).buffer });
const image = output('a.nii.gz');
const read = (s = source(), text = '{}') => {
  const [sidecar, original] = enrichSidecars(s, [output('a.json', text), image]);
  expect(original).toBe(image);
  return new TextDecoder().decode(sidecar!.buf);
};

test('keeps the nominal and interpolated dimensions separate along either phase axis', () => {
  expect(JSON.parse(read())).toEqual({ AcquisitionMatrixFE: 256, AcquisitionMatrixPE: 192,
    ReconMatrixFE: 512, ReconMatrixPE: 288, NumberOfAverages: 1 });
  const row = source({ phaseDirection: 'ROW', acquisitionMatrix: [256, 0, 0, 192], numberOfAverages: 0.5 });
  expect(JSON.parse(read(row))).toEqual({ AcquisitionMatrixFE: 256, AcquisitionMatrixPE: 192,
    ReconMatrixFE: 288, ReconMatrixPE: 512, NumberOfAverages: 0.5 });
});

test('preserves native fields, numeric spelling and all unpaired or unreadable outputs', () => {
  const native = '{"NumberOfAverages":2.00,"AcquisitionMatrixFE":384,"AcquisitionMatrixPE":null,"Other":9007199254740993}';
  const text = read(source(), native);
  expect(text).toContain(native.slice(1));
  expect(JSON.parse(text)).toMatchObject({ NumberOfAverages: 2, AcquisitionMatrixFE: 384,
    AcquisitionMatrixPE: null, ReconMatrixFE: 512, ReconMatrixPE: 288 });
  for (const raw of [text, 'null', '[1]', '{bad']) {
    const files = [image, output('a.json', raw), output('b.json', '{}'), output('a.bval')];
    enrichSidecars(source(), files).forEach((f, i) => expect(f).toBe(files[i]));
  }
});

test('fills only shared facts for multiple outputs and skips incomplete Enhanced groups', () => {
  const a = { ...mk({ name: 'a' }), mr: header };
  const b = { ...mk({ name: 'b' }), mr: { ...header, numberOfAverages: 2, acquisitionMatrix: [0, 256, 128, 0] } };
  const files = [image, output('a.json', '{}'), output('b.nii'), output('b.json', '{"NumberOfAverages":2}')];
  const enriched = enrichSidecars(series(a, b), files);
  const json = (i: number) => JSON.parse(new TextDecoder().decode(enriched[i]!.buf));
  expect(json(1)).toEqual({ AcquisitionMatrixFE: 256, ReconMatrixFE: 512, ReconMatrixPE: 288 });
  expect(json(3)).toEqual({ ...json(1), NumberOfAverages: 2 });
  expect(read(series({ ...a, frames: 2, frameHeaders: null }))).toBe('{}');
});

test('does not substitute encoding steps, reconstruction sizes, or defaults for missing values', () => {
  const s = source({ frequencySteps: 256, phaseSteps: 112, acquisitionMatrix: null,
    phaseDirection: null, numberOfAverages: null });
  expect(read(s)).toBe('{}');
  expect(JSON.parse(read(s, '{"BaseResolution":224}'))).toEqual({ BaseResolution: 224, AcquisitionMatrixFE: 224 });
  expect(read(source({ acquisitionMatrix: [20, 20, 0, 0], numberOfAverages: 0, phaseDirection: 'OTHER' }))).toBe('{}');
  expect(JSON.parse(read(source({ rows: 512, phaseDirection: null })))).toMatchObject({ ReconMatrixFE: 512, ReconMatrixPE: 512 });
});

test('retains the valid matrix axis independently of malformed entries and Enhanced counts', () => {
  const matrix = (acquisitionMatrix: number[]) => JSON.parse(read(source({
    acquisitionMatrix, frequencySteps: 384, phaseSteps: 128, phaseDirection: null, numberOfAverages: null,
  })));
  for (const pair of [[192, -1], [0, 192.5], [Number.MAX_SAFE_INTEGER + 1, 0], [128, 192], [0, 0]]) {
    expect(matrix([0, 256, ...pair])).toEqual({ AcquisitionMatrixFE: 256 });
    expect(matrix([...pair, 192, 0])).toEqual({ AcquisitionMatrixPE: 192 });
  }
  expect(matrix([0, 256, 192])).toEqual({});
  expect(matrix([0, 256, 192, 0, 0])).toEqual({});
});

test('omits reconstruction guesses for mosaics or contradictory output dimensions', () => {
  for (const raw of ['{"ImageType":["ORIGINAL","MOSAIC"]}', '{"ReconMatrixPE":200}']) {
    const data = JSON.parse(read(source(), raw));
    expect(data.ReconMatrixFE).toBeUndefined();
    expect(data.NumberOfAverages).toBe(1);
  }
});

test('non-Cartesian scans and reformats retain averages without inheriting matrix dimensions', () => {
  for (const kSpaceTraversal of ['RADIAL', 'SPIRAL'])
    expect(JSON.parse(read(source({ kSpaceTraversal })))).toEqual({ NumberOfAverages: 1 });
  const ImageType = ['DERIVED', 'SECONDARY', 'MPR'];
  expect(JSON.parse(read(source(), JSON.stringify({ ImageType })))).toEqual({ ImageType, NumberOfAverages: 1 });
});
