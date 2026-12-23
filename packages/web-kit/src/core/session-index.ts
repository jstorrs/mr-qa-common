/** Links the original series and reviewed roles to files in a selected-series export. */
import { encodingSteps } from './acquisition-matrix';
import { STAGES, type Stage } from './run';
import type { NiftiSeries, StudySeries } from './types';
import { safeStem } from './export-name';

/** How one project names its session index, and the roles a series can hold in it. */
export interface SessionFormat<R extends string = string> {
  readonly fileName: string;
  readonly roles: readonly R[];
}
export const categories = ['dicom', 'nifti', 'results', 'reports'] as const;
export type Category = typeof categories[number];

/** Why an output has no report. `stage` is Python's, or null when the page could not complete the analysis. */
export interface SavedFailure {
  readonly stage: Stage | null;
  readonly reason: string;
}

export interface SessionOutput<R extends string = string> {
  readonly stem: string;
  readonly role: R | null;
  /** The requested record and/or HTML should be present for this output. */
  readonly analyzed: boolean;
  readonly sidecar: boolean;
  /** Null for an output that was analyzed, or never tried. */
  readonly failure: SavedFailure | null;
  readonly warnings: readonly string[];
}

/** Selected acquisition details which a converter may omit from its JSON sidecar. */
interface Acquisition {
  readonly frequencySteps?: number;
  readonly phaseSteps?: number;
  readonly numberOfAverages?: number;
  readonly echoTimes?: readonly number[];
  readonly date?: string;
}

export interface SessionSeries<R extends string = string> {
  readonly acquisition?: Acquisition;
  readonly folder: string;
  readonly role: R | null;
  readonly count: number;
  /** Why the conversion gave no output. */
  readonly failure: string | null;
  readonly outputs: readonly SessionOutput<R>[];
}

/** Raise it with any change to the index. Only this version is read. */
export const SESSION_VERSION = 2;

export interface SessionIndex<R extends string = string> {
  readonly version: typeof SESSION_VERSION;
  readonly categories: readonly Category[];
  readonly series: readonly SessionSeries<R>[];
  readonly overall: string | null;
}

class IndexError extends Error {}
const invalid = (reason: string): never => {
  throw new IndexError(reason);
};

const fields = (value: unknown, keys: readonly string[]): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

const roleIn = <R extends string>(roles: readonly R[]) => (value: unknown): R | null => {
  if (value === null) return null;
  return roles.find((r) => r === value) ?? invalid('unknown role');
};

const isReason = (value: unknown): value is string => typeof value === 'string' && value !== '';
const isFailure = (value: unknown): value is SavedFailure => fields(value, ['stage', 'reason']) && isReason(value.reason) &&
  (value.stage === null || STAGES.some((stage) => stage === value.stage));

const positive = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0;
const steps = (x: unknown): x is number => positive(x) && Number.isSafeInteger(x);
const date = (x: unknown): x is string => {
  if (typeof x !== 'string' || !/^\d{8}$/.test(x)) return false;
  const iso = `${x.slice(0, 4)}-${x.slice(4, 6)}-${x.slice(6)}`;
  const day = new Date(iso);
  return Number.isFinite(day.getTime()) && day.toISOString().startsWith(iso);
};

const acquisition = (value: unknown): Acquisition => {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.keys(value).length)
    return invalid('invalid acquisition');
  for (const [key, field] of Object.entries(value)) {
    if (key === 'date' && date(field)) continue;
    if ((key === 'frequencySteps' || key === 'phaseSteps') && steps(field)) continue;
    if (key === 'numberOfAverages' && positive(field)) continue;
    if (key === 'echoTimes' && Array.isArray(field) && field.length &&
        field.every((n, i) => positive(n) && (!i || n > field[i - 1]))) continue;
    return invalid('invalid acquisition field');
  }
  return value as Acquisition;
};

/** Only observations common to every original image can describe the exported series. */
export const acquisitionOf = (series: StudySeries): Acquisition | undefined => {
  const rows = 'instances' in series ? series.instances : [series];
  const common = <T>(values: T[]): T | undefined => values.every((v) => v === values[0]) ? values[0] : undefined;
  const matrices = rows.map((r) => encodingSteps(r.mr));
  const frequencySteps = common(matrices.map((m) => m.frequency));
  const phaseSteps = common(matrices.map((m) => m.phase));
  const numberOfAverages = common(rows.map((r) => r.mr?.numberOfAverages));
  const recordedDate = common(rows.map((r) => r.study.date));
  const echoTimes = [...new Set(series.echoTimes?.filter(positive))].sort((a, b) => a - b);
  const details = {
    ...(steps(frequencySteps) && { frequencySteps }),
    ...(steps(phaseSteps) && { phaseSteps }),
    ...(positive(numberOfAverages) && { numberOfAverages }),
    ...(date(recordedDate) && { date: recordedDate }),
    ...(echoTimes.length > 1 && { echoTimes }),
  };
  return Object.keys(details).length ? details : undefined;
};

/** Keep explicit sidecar values. Multiple outputs may represent different reconstructions. */
export const supplement = (series: NiftiSeries, saved: SessionSeries): NiftiSeries => {
  const data = saved.acquisition;
  if (!data || !saved.outputs.some((output) => output.stem === series.stem)) return series;
  const { mr } = series;
  const matrix = encodingSteps(mr);
  const times = new Set(series.echoTimes);
  if (mr.echoTime !== null) times.add(mr.echoTime);
  // Converter rounding can put the same echo a fraction of a microsecond apart.
  const observed = [...times];
  for (const te of data.echoTimes ?? []) {
    if (!observed.some((value) => Math.abs(value - te) < 0.001)) times.add(te);
  }
  return {
    ...series,
    study: { ...series.study, date: series.study.date ?? data.date ?? null },
    echoTimes: [...times].sort((a, b) => a - b),
    mr: saved.outputs.length === 1 ? {
      ...mr,
      frequencySteps: matrix.frequency ?? data.frequencySteps ?? null,
      phaseSteps: matrix.phase ?? data.phaseSteps ?? null,
      numberOfAverages: mr.numberOfAverages ?? data.numberOfAverages ?? null,
    } : mr,
  };
};

/** Accept only versioned, unambiguous references. The reader also checks the actual ZIP members. */
export const parseSessionIndex = <R extends string>(text: string, format: SessionFormat<R>): SessionIndex<R> => {
  try {
    return parse(text, format.roles);
  } catch (e) {
    throw e instanceof IndexError ? new Error(`Invalid ${format.fileName}: ${e.message}.`) : e;
  }
};

const parse = <R extends string>(text: string, roles: readonly R[]): SessionIndex<R> => {
  const role = roleIn(roles);
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return invalid('expected JSON');
  }
  if (typeof data === 'object' && data !== null && 'version' in data && Number.isInteger(data.version) && data.version !== SESSION_VERSION)
    return invalid(`it was saved in format ${data.version}, and this page reads format ${SESSION_VERSION}`);
  if (!fields(data, ['version', 'categories', 'series', 'overall']) || data.version !== SESSION_VERSION || !Array.isArray(data.series) || data.series.length === 0)
    return invalid('expected a session with at least one series');

  if (!Array.isArray(data.categories) || !data.categories.every((c) => categories.includes(c)) ||
    new Set(data.categories).size !== data.categories.length || !(data.categories.includes('dicom') || data.categories.includes('nifti')))
    return invalid('invalid categories or no scan images');

  const originals = data.categories.includes('dicom');
  const images = data.categories.includes('nifti');
  const results = data.categories.includes('results');
  const analyzedFiles = results || data.categories.includes('reports');
  if (!analyzedFiles && data.overall !== null) return invalid('missing overall category');
  const names = new Set<string>();
  const uniqueName = (value: unknown): string => {
    if (typeof value !== 'string' || !value || safeStem(value) !== value) return invalid('unsafe file stem');
    if (names.has(value.toLowerCase())) return invalid('duplicate file stem');
    names.add(value.toLowerCase());
    return value;
  };
  const assigned = new Set<R>();
  const series = data.series.map((item: unknown): SessionSeries<R> => {
    const keys = ['folder', 'role', 'count', 'failure', 'outputs'];
    if ((!fields(item, keys) && !fields(item, [...keys, 'acquisition'])) || typeof item.count !== 'number' ||
      !Number.isSafeInteger(item.count) || item.count < 1 || !Array.isArray(item.outputs))
      return invalid('invalid series or instance count');
    const { failure } = item;
    if (failure !== null && (!isReason(failure) || item.outputs.length)) return invalid('invalid conversion failure');
    if (!originals && !item.outputs.length) return invalid('series has no files');
    const folder = uniqueName(item.folder);
    const outputs = item.outputs.map((entry: unknown, i: number): SessionOutput<R> => {
      if (!fields(entry, ['stem', 'role', 'analyzed', 'sidecar', 'failure', 'warnings']) ||
        typeof entry.analyzed !== 'boolean' || typeof entry.sidecar !== 'boolean' ||
        !Array.isArray(entry.warnings) || !entry.warnings.every((w) => typeof w === 'string'))
        return invalid('invalid output');
      if (entry.failure !== null && (!isFailure(entry.failure) || entry.analyzed)) return invalid('invalid output failure');
      if ((!images && (entry.sidecar || !entry.analyzed)) || (!analyzedFiles && entry.analyzed) ||
        (entry.warnings.length && !(entry.analyzed && results) && !entry.failure))
        return invalid('output does not match the exported categories');
      // Only the first output in a series can share its own DICOM folder name.
      const stem = i === 0 && entry.stem === folder ? folder : uniqueName(entry.stem);
      const outputRole = role(entry.role);
      if (outputRole !== null) {
        if (assigned.has(outputRole)) return invalid('duplicate output role');
        assigned.add(outputRole);
      }
      return { stem, role: outputRole, analyzed: entry.analyzed, sidecar: entry.sidecar, failure: entry.failure, warnings: entry.warnings };
    });
    if (item.acquisition !== undefined && (!images || !outputs.length)) return invalid('acquisition without a NIfTI image');
    return { folder, count: item.count, role: role(item.role), failure, outputs,
      ...(item.acquisition !== undefined && { acquisition: acquisition(item.acquisition) }) };
  });
  if (images && !series.some((s) => s.outputs.length)) return invalid('missing NIfTI outputs');
  if (analyzedFiles && data.overall === null && !series.some((s) => s.outputs.some((o) => o.analyzed)))
    return invalid('missing analysis outputs');
  return { version: SESSION_VERSION, categories: data.categories, series, overall: data.overall === null ? null : uniqueName(data.overall) };
};
