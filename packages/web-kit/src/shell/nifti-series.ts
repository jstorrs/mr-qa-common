/** Build one study row per imported image during Python startup, keeping the original bytes for processing. */
import type { OutputFile } from '../core/dcm2niix';
import { niftiStem, type Files } from '../core/run';
import { contextOf } from '../core/studies';
import { seriesKey, type MrHeader, type NiftiSeries } from '../core/types';
import { niftiHeader, type NiftiGeometry } from './nifti-header';

type Sidecar = Record<string, unknown>;

const readSidecar = (file: OutputFile | null, warnings: string[]): Sidecar => {
  if (!file) {
    warnings.push('No JSON sidecar is available.');
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(file.buf));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Sidecar;
  } catch {
    // Preserve even a malformed sidecar so that preflight and downloads see the original file.
  }
  warnings.push('The JSON sidecar is malformed.');
  return {};
};

/** Keep the scanner-local calendar date even when an ISO timestamp includes a UTC offset. */
const dateOf = (value: string | null): string | null => {
  const parts = value?.match(/^(\d{4})(-?)(\d{2})\2(\d{2})(?=$|[T ]|\d{6})/);
  if (!parts) return null;
  const [, year, , month, day] = parts;
  const iso = `${year}-${month}-${day}`;
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(iso) ? iso.replaceAll('-', '') : null;
};

/** Problems a project finds in an image's geometry, shown on its row (acr-mr-qa needs a single volume). */
export type GeometryCheck = (geometry: NiftiGeometry) => string | null;

const rowOf = async (files: Files, stem: string, signal: AbortSignal, check?: GeometryCheck): Promise<NiftiSeries> => {
  const warnings: string[] = [];
  let geometry: NiftiGeometry | undefined;
  try {
    geometry = await niftiHeader(files.nifti, signal);
  } catch (error) {
    signal.throwIfAborted();
    warnings.push(error instanceof Error ? error.message : String(error));
  }
  const problem = geometry && check?.(geometry);
  if (problem) warnings.push(problem);

  const metadata = readSidecar(files.sidecar, warnings);
  const invalid = new Set<string>();
  const read = <T>(key: string, parse: (v: unknown) => T | null): T | null => {
    const raw = metadata[key];
    if (raw == null || raw === '') return null;
    const value = parse(raw);
    if (value === null) invalid.add(key);
    return value;
  };
  const text = (key: string) => read(key, (v) => {
    if (typeof v === 'string') return v.trim() || null;
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    if (Array.isArray(v) && v.every((s) => typeof s === 'string')) return v.join('\\') || null;
    return null;
  });
  const positive = (key: string, scale = 1) =>
    read(key, (v) => typeof v === 'number' && v > 0 && Number.isFinite(v * scale) ? v * scale : null);
  const integer = (key: string, min = 1) =>
    read(key, (v) => typeof v === 'number' && Number.isSafeInteger(v) && v >= min ? v : null);
  const vector = (key: string, length: number) =>
    read(key, (v) => Array.isArray(v) && v.length === length && v.every(Number.isFinite) ? v as number[] : null);
  const date = (key: string) => read(key, (v) => dateOf(typeof v === 'string' || typeof v === 'number' ? String(v) : null));
  const study = {
    uid: text('StudyInstanceUID') ?? '',
    date: date('SeriesDate') ?? date('AcquisitionDateTime') ?? date('AcquisitionDate') ?? date('StudyDate'),
  };
  const spacing = positive('SpacingBetweenSlices');
  const inconsistent = spacing !== null && geometry?.spacingBetweenSlices != null && Math.abs(spacing - geometry.spacingBetweenSlices) > 0.01;
  if (inconsistent) warnings.push('The NIfTI slice spacing disagrees with the JSON sidecar.');
  const multiple = text('MultipleSpinEcho')?.toUpperCase();
  const mr: MrHeader = {
    manufacturer: text('Manufacturer'),
    manufacturerModelName: text('ManufacturersModelName') ?? text('ManufacturerModelName'),
    institutionName: text('InstitutionName'),
    institutionAddress: text('InstitutionAddress'),
    institutionalDepartmentName: text('InstitutionalDepartmentName'),
    deviceSerialNumber: text('DeviceSerialNumber'),
    stationName: text('StationName'),
    magneticFieldStrength: positive('MagneticFieldStrength'),
    acquisitionType: text('MRAcquisitionType'),
    scanningSequence: text('ScanningSequence'),
    sequenceName: text('SequenceName'),
    pulseSequenceName: text('PulseSequenceName'),
    sequenceVariant: text('SequenceVariant'),
    protocolName: text('ProtocolName'),
    rows: geometry?.rows ?? null,
    columns: geometry?.columns ?? null,
    echoTime: positive('EchoTime', 1000),
    repetitionTime: positive('RepetitionTime', 1000),
    numberOfAverages: positive('NumberOfAverages'),
    sliceThickness: positive('SliceThickness'),
    spacingBetweenSlices: inconsistent ? null : spacing ?? geometry?.spacingBetweenSlices ?? null,
    echoTrainLength: integer('EchoTrainLength'),
    pixelSpacing: geometry?.pixelSpacing ?? null,
    imageOrientationPatient: vector('ImageOrientationPatientDICOM', 6) ?? geometry?.imageOrientationPatient ?? null,
    imagePositionPatient: vector('ImagePositionPatient', 3),
    acquisitionMatrix: vector('AcquisitionMatrix', 4),
    frequencySteps: integer('AcquisitionMatrixFE') ?? integer('BaseResolution'),
    phaseSteps: integer('AcquisitionMatrixPE'),
    multipleSpinEcho: multiple === 'YES' ? true : multiple === 'NO' ? false : null,
  };
  const series: NiftiSeries = {
    key: seriesKey('nifti', study.uid, files.nifti.name, mr.echoTime),
    uid: text('SeriesInstanceUID') ?? files.nifti.name,
    number: integer('SeriesNumber', 0),
    description: text('SeriesDescription') ?? mr.protocolName ?? stem,
    modality: text('Modality') ?? 'NIfTI',
    bytes: files.nifti.buf.byteLength + (files.sidecar?.buf.byteLength ?? 0) + files.companions.reduce((sum, f) => sum + f.buf.byteLength, 0),
    nifti: files,
    stem, study, mr,
    echoNumber: integer('EchoNumber'),
    slices: geometry?.slices ?? null,
    volumes: geometry?.volumes ?? null,
    warnings,
  };
  if (invalid.size) warnings.push(`Ignored malformed sidecar fields: ${[...invalid].join(', ')}.`);
  return series;
};

/** Related echoes inform protocol checks, but two reconstructions with the same UID and TE still get separate rows. */
export const niftiSeries = async (groups: readonly Files[], signal: AbortSignal, check?: GeometryCheck): Promise<NiftiSeries[]> => {
  signal.throwIfAborted();
  const rows: NiftiSeries[] = [];
  const echoes = new Map<string, Set<number>>();
  const group = (s: NiftiSeries) => JSON.stringify([s.study.uid, s.uid, ...contextOf(s)]);
  for (const files of groups) {
    const row = await rowOf(files, niftiStem(files.nifti.name), signal, check);
    signal.throwIfAborted();
    rows.push(row);
    const key = group(row);
    const times = echoes.get(key) ?? new Set<number>();
    if (row.mr.echoTime !== null) times.add(row.mr.echoTime);
    echoes.set(key, times);
  }
  return rows.map((row) => ({ ...row, echoTimes: [...echoes.get(group(row))!].sort((a, b) => a - b) }));
};
