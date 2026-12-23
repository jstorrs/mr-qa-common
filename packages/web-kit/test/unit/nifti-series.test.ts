import { expect, test } from 'vitest';
import type { OutputFile } from '../../src/core/dcm2niix';
import { groupOutputs } from '../../src/core/run';
import { niftiSeries } from '../../src/shell/nifti-series';

const signal = new AbortController().signal;
const file = (name: string, text: string): OutputFile => ({ name, buf: new TextEncoder().encode(text).buffer });
const image = (stem: string, volumes = 1): OutputFile => {
  const buf = new ArrayBuffer(352);
  const view = new DataView(buf);
  view.setInt32(0, 348, true);
  [4, 240, 224, 11, volumes].forEach((n, i) => view.setInt16(40 + 2 * i, n, true));
  [1, 0.75, 1.25, 10].forEach((n, i) => view.setFloat32(76 + 4 * i, n, true));
  view.setInt16(252, 1, true);
  new Uint8Array(buf).set([110, 43, 49, 0], 344);
  return { name: stem + '.nii', buf };
};
const pair = (stem: string, metadata: object) => [image(stem), file(stem + '.json', JSON.stringify(metadata))];

test('one row combines header geometry with acquisition fields from the original sidecar', async () => {
  const files = pair('scan', {
    StudyInstanceUID: '2', SeriesInstanceUID: '3', StudyDate: '20261201', AcquisitionDate: '20261202',
    AcquisitionDateTime: '2026-12-03T13:01:02', SeriesDate: '20261204', SeriesNumber: 2, SeriesDescription: 'ACR T2',
    Manufacturer: 'Siemens', ManufacturersModelName: 'Aera', DeviceSerialNumber: 1234, MagneticFieldStrength: 1.5,
    InstitutionName: 'Site', InstitutionAddress: 'Addr', InstitutionalDepartmentName: 'Dept', StationName: 'MR1',
    EchoTime: 0.08, RepetitionTime: 2, EchoNumber: 2, NumberOfAverages: 1, EchoTrainLength: 1,
    MRAcquisitionType: '2D', AcquisitionMatrixFE: 256, BaseResolution: 128, AcquisitionMatrixPE: 192, SliceThickness: 5,
    SequenceVariant: ['SK', 'SP'], ScanningSequence: 'SE', PulseSequenceName: 'tse', ProtocolName: 'T2',
    ImageOrientationPatientDICOM: [1, 0, 0, 0, 1, 0],
  });
  const companion = file('scan.bval', '1');
  const [row] = await niftiSeries(groupOutputs([...files, companion]), signal);
  expect(row).toMatchObject({
    study: { uid: '2', date: '20261204' }, uid: '3', stem: 'scan', description: 'ACR T2', number: 2,
    volumes: 1, slices: 11, echoNumber: 2, echoTimes: [80], warnings: [],
    mr: {
      manufacturer: 'Siemens', manufacturerModelName: 'Aera', deviceSerialNumber: '1234', magneticFieldStrength: 1.5,
      institutionName: 'Site', institutionAddress: 'Addr', institutionalDepartmentName: 'Dept', stationName: 'MR1',
      rows: 224, columns: 240, pixelSpacing: [1.25, 0.75], sliceThickness: 5, spacingBetweenSlices: 10,
      imageOrientationPatient: [1, 0, 0, 0, 1, 0], frequencySteps: 256, phaseSteps: 192,
      echoTime: 80, repetitionTime: 2000, numberOfAverages: 1, echoTrainLength: 1, acquisitionType: '2D',
      sequenceVariant: 'SK\\SP', scanningSequence: 'SE', sequenceName: null, pulseSequenceName: 'tse', protocolName: 'T2',
    },
  });
  expect(row!.nifti.nifti).toBe(files[0]);
  expect(row!.nifti.sidecar).toBe(files[1]);
  expect(row!.nifti.companions).toEqual([companion]);
  expect(row!.bytes).toBe(files[0]!.buf.byteLength + files[1]!.buf.byteLength + companion.buf.byteLength);
});

test('the sidecar retains both names when only the pulse sequence identifies fast spin echo', async () => {
  const files = pair('scan', { ScanningSequence: 'SE', SequenceName: '*se2d', PulseSequenceName: 'FSE' });
  const [row] = await niftiSeries(groupOutputs(files), signal);
  expect(row!.mr).toMatchObject({ sequenceName: '*se2d', pulseSequenceName: 'FSE' });
});

test('distinct image identities retain sorted sibling TEs within one series and study', async () => {
  const metadata = { SeriesInstanceUID: '3', StudyInstanceUID: '2', EchoTime: 0.08 };
  const rows = await niftiSeries(groupOutputs([
    ...pair('a', metadata), ...pair('b', metadata), ...pair('c', { ...metadata, EchoTime: 0.02 }),
    ...pair('d', { ...metadata, StudyInstanceUID: '4' }), ...pair('e', { ...metadata, SeriesInstanceUID: '5' }),
    ...pair('f', { EchoTime: 0.02 }), ...pair('g', { EchoTime: 0.08 }), ...pair('h', { ...metadata, StationName: 'Other' }),
  ]), signal);
  expect(new Set(rows.map((row) => row.key)).size).toBe(8);
  expect(rows.map((row) => row.echoTimes)).toEqual([[20, 80], [20, 80], [20, 80], [80], [80], [20], [80], [80]]);
});

test('missing metadata stays unknown, including acquired matrix, thickness and averages', async () => {
  const rows = await niftiSeries(groupOutputs([image('ACR_T1'), ...pair('b', {
    ManufacturerModelName: 'Model', AcquisitionDateTime: '2026-12-03T23:59:59-05:00', ReconMatrixPE: 224,
  }), ...pair('c', { SeriesDate: '20260230', AcquisitionDate: '20260228' }), ...pair('d', { StudyDate: '2026-12-01' })]), signal);
  expect(rows.map((r) => r.study.date)).toEqual([null, '20261203', '20260228', '20261201']);
  expect(rows[0]).toMatchObject({ description: 'ACR_T1', uid: 'ACR_T1.nii', warnings: [expect.stringMatching(/sidecar/)] });
  expect(rows[1]!.mr).toMatchObject({
    manufacturerModelName: 'Model', frequencySteps: null, phaseSteps: null, numberOfAverages: null,
    acquisitionMatrix: null, echoTime: null, repetitionTime: null, sliceThickness: null, spacingBetweenSlices: 10,
  });
});

test('unreadable headers, 4D images and malformed sidecars preserve each image and flag the problem locally', async () => {
  const bad = file('a.nii', 'invalid');
  const rows = await niftiSeries(groupOutputs([
    bad, file('a.json', '{'), image('b', 2), file('b.json', '{}'),
    ...pair('c', { AcquisitionMatrixFE: -1, BaseResolution: 128, EchoTime: '0.08', RepetitionTime: true, NumberOfAverages: -1, AcquisitionMatrixPE: 1.5, SpacingBetweenSlices: 5 }),
  ]), signal, ({ volumes }) => (volumes > 1 ? `${volumes} volumes` : null));
  expect(rows[0]!.nifti.nifti).toBe(bad);
  expect(rows[0]).toMatchObject({ volumes: null, slices: null, warnings: [expect.stringMatching(/header/), expect.stringMatching(/sidecar/)] });
  expect(rows[1]).toMatchObject({ volumes: 2, warnings: [expect.stringMatching(/2 volumes/)] });
  expect(rows[2]!.mr).toMatchObject({ frequencySteps: 128, echoTime: null, repetitionTime: null, numberOfAverages: null, phaseSteps: null, spacingBetweenSlices: null });
  expect(rows[2]!.warnings.join(' ')).toMatch(/spacing.*EchoTime/);
});

test('cancellation never becomes a per-file warning', async () => {
  const ctl = new AbortController();
  ctl.abort();
  await expect(niftiSeries(groupOutputs([image('scan')]), ctl.signal)).rejects.toMatchObject({ name: 'AbortError' });
});
