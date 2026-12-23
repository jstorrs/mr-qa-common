/**
 * A run: selected DICOM series through conversion and analysis, or imported NIfTI files through manual review.
 * Pure data and a reducer. Different DICOM jobs can be converting and analyzing at the same time.
 *
 * Bytes are part of the state: each result's NIfTI, sidecar and companions stay downloadable, under whatever names
 * they have, whatever happens to Python (and, once analyzed, its report page and `.qa.json`). Outputs that belong to
 * no NIfTI are dropped, as the native import drops them. Python's `.qa.json` text is kept verbatim (`documentText`):
 * a JS round trip turns 2.0 into 2.
 */
import type { OutputFile } from './dcm2niix';
import type { StudySeries } from './types';

/**
 * What one project adds to a run: the `facts` its preflight learns about an image, and the `role` a series can be
 * given. A project without either uses `facts: null` and `role: never`.
 */
export interface Shape {
  readonly facts: unknown;
  readonly role: string;
}

export type Stage = 'decode' | 'analyze' | 'render';

/**
 * `analyze_json`'s result for a series that analyzed. `documentText` is its `record_document_json`; `resultText` its
 * `result_json`, the small verbatim string `document_json` takes back for a batch document.
 */
export interface Report {
  readonly kind: 'report';
  readonly stem: string;
  readonly html: string;
  readonly documentText: string;
  readonly resultText: string;
  readonly warnings: readonly string[];
}
/** `analyze_json`'s result for a series that failed at `stage`; `resultText` as for a report. */
export interface Failure {
  readonly kind: 'failure';
  readonly stem: string;
  readonly stage: Stage;
  readonly reason: string;
  readonly resultText: string;
  readonly warnings: readonly string[];
}
export type Analysis = Report | Failure;

type Cancelled = { readonly kind: 'cancelled'; readonly reason: string };
type RunError = { readonly kind: 'error'; readonly reason: string };

/** Lightweight protocol facts gathered before analysis, or the reason preflight could not read a NIfTI. */
export type Preflight<P extends Shape = Shape> =
  | { readonly kind: 'deferred' } // Imported image awaiting Process
  | { readonly kind: 'pending' }
  | { readonly kind: 'running' }
  | Cancelled
  | ReadyPreflight<P>
  | FailedPreflight;

export interface ReadyPreflight<P extends Shape = Shape> {
  readonly kind: 'ready';
  readonly facts: P['facts'];
  readonly warnings: readonly string[];
}
export interface FailedPreflight {
  readonly kind: 'failure';
  readonly reason: string;
  readonly warnings: readonly string[];
}

/** Why a result has no report: Python's own failure, a page error or cancellation. */
export type Cause = Failure | RunError | Cancelled;

/** One NIfTI and the files that travel with it: `<stem>.json` as `sidecar`, any other `<stem>.*` as a companion. */
export interface Files {
  readonly nifti: OutputFile;
  readonly sidecar: OutputFile | null;
  readonly companions: readonly OutputFile[];
}

interface Named {
  /** The stem of `files`: dcm2niix's until named, then the QA name. */
  readonly stem: string;
  readonly files: Files;
  /** The names dcm2niix gave `files` (after the run's `-w 2` suffixes), sorted. */
  readonly dcm2niix: readonly string[];
}
export type Result<P extends Shape = Shape> = Named &
  (
    | { readonly status: 'naming'; readonly preflight: { readonly kind: 'pending' } } // waiting for names_json
    | { readonly status: 'ready-to-analyze' | 'skipped'; readonly preflight: Preflight<P> }
    | { readonly status: 'waiting-for-python'; readonly preflight: ReadyPreflight<P> }
    | { readonly status: 'analyzing'; readonly preflight: ReadyPreflight<P> }
    | { readonly status: 'done'; readonly preflight: ReadyPreflight<P>; readonly report: Report }
    | { readonly status: 'failed'; readonly preflight: Preflight<P>; readonly cause: Cause }
  );

type Analyzable<P extends Shape> = Named & {
  readonly status: 'ready-to-analyze' | 'skipped';
  readonly preflight: ReadyPreflight<P>;
};

export const canAnalyze = <P extends Shape>(result: Result<P>): result is Analyzable<P> =>
  (result.status === 'ready-to-analyze' || result.status === 'skipped') && result.preflight.kind === 'ready';

export interface SeriesRef<P extends Shape = Shape> {
  readonly uid: string;
  readonly label: string;
  /** The original DICOM instances remain readable for the lifetime of this run. */
  readonly source?: StudySeries;
  /** Intake choices are a snapshot. Review can change the evaluation without reconverting. */
  readonly requestedRole?: P['role'];
}

/** What dcm2niix made of one series. */
export type Conversion =
  | { readonly status: 'ok'; readonly files: readonly OutputFile[]; readonly messages: readonly string[] }
  | { readonly status: 'failed'; readonly reason: string; readonly messages: readonly string[] }
  | { readonly status: 'cancelled'; readonly messages: readonly string[] };

/** One selected series. A converted series with no NIfTI has no results. */
export type Job<P extends Shape = Shape> =
  | { readonly status: 'queued' | 'converting'; readonly series: SeriesRef<P> }
  | { readonly status: 'converted'; readonly series: SeriesRef<P>; readonly messages: readonly string[]; readonly results: readonly Result<P>[] }
  | { readonly status: 'failed'; readonly series: SeriesRef<P>; readonly messages: readonly string[]; readonly reason: string }
  | { readonly status: 'cancelled'; readonly series: SeriesRef<P>; readonly messages: readonly string[] };

export interface Run<P extends Shape = Shape> {
  readonly jobs: readonly Job<P>[];
}

export interface ResultKey {
  readonly job: number;
  readonly result: number;
}

/** A result row within one run: `<job>:<result>`. Stems can repeat in a run, so they cannot key a row. */
export type RowKey = string & { readonly __brand: 'RowKey' };
export const rowKey = (k: ResultKey): RowKey => `${k.job}:${k.result}` as RowKey;
export const resultKey = (key: RowKey): ResultKey => {
  const [job, result] = key.split(':');
  return { job: Number(job), result: Number(result) };
};

/** Why a run stopped early: Cancel, or something that went wrong. */
export type StopCause = { readonly kind: 'cancelled' } | RunError;

export type RunEvent<P extends Shape = Shape> =
  | { readonly type: 'convert'; readonly job: number }
  | { readonly type: 'converted'; readonly job: number; readonly conversion: Conversion }
  | { readonly type: 'named'; readonly job?: number; readonly names: Readonly<Record<string, string>> }
  | { readonly type: 'naming-failed'; readonly job?: number; readonly reason: string }
  | { readonly type: 'preflight-start'; readonly at: ResultKey }
  | { readonly type: 'preflight-ready'; readonly at: ResultKey; readonly preflight: ReadyPreflight<P> }
  | { readonly type: 'preflight-failed'; readonly at: ResultKey; readonly reason: string; readonly warnings?: readonly string[] }
  /** Queue one output. A project whose series can only fill one role calls this for single-output series only. */
  | { readonly type: 'queue-analysis'; readonly at: ResultKey }
  | { readonly type: 'prepare-analysis'; readonly selected: readonly ResultKey[] }
  | { readonly type: 'analyze'; readonly at: ResultKey }
  | { readonly type: 'analyzed'; readonly at: ResultKey; readonly analysis: Analysis }
  | { readonly type: 'analyze-failed'; readonly at: ResultKey; readonly reason: string }
  /** Nothing new starts: queued series settle, pending naming/selected analysis fail, and review rows stay available. */
  | { readonly type: 'stop'; readonly cause: StopCause };

/** Display and batch document text for cancelled work. */
export const CANCELLED = 'Cancelled before analysis.';

export const startRun = <P extends Shape>(series: readonly SeriesRef<P>[]): Run<P> => ({ jobs: series.map((s) => ({ status: 'queued', series: s })) });

const NIFTI_SUFFIXES = ['.nii.gz', '.nii'] as const;
const niftiSuffix = (name: string): string | undefined => NIFTI_SUFFIXES.find((s) => name.endsWith(s));
/** `scan.nii.gz` -> `scan`. Only for NIfTI names. */
export const niftiStem = (name: string): string => name.slice(0, name.length - (niftiSuffix(name) ?? '').length);
export const byName = (a: OutputFile, b: OutputFile): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/**
 * Group one series' outputs as the projects' Python `filing.plan_names` does: a NIfTI belongs to its own stem; any other file
 * to the longest stem it starts with followed by a dot. Files that match none are dropped, as the native import does.
 */
export const groupOutputs = (files: readonly OutputFile[]): Files[] => {
  const niftis = files.filter((f) => niftiSuffix(f.name) !== undefined).sort(byName);
  const longestFirst = [...new Set(niftis.map((f) => niftiStem(f.name)))].sort((a, b) => b.length - a.length);
  const owned = new Map<string, OutputFile[]>();
  for (const f of [...files].sort(byName)) {
    if (niftiSuffix(f.name) !== undefined) continue;
    const stem = longestFirst.find((s) => f.name.startsWith(`${s}.`));
    if (stem !== undefined) owned.set(stem, [...(owned.get(stem) ?? []), f]);
  }
  return niftis.map((nifti) => {
    const stem = niftiStem(nifti.name);
    const mine = owned.get(stem) ?? [];
    owned.delete(stem); // `x.nii` and `x.nii.gz` share a stem: the first takes the companions
    const sidecar = mine.find((f) => f.name === `${stem}.json`) ?? null;
    return { nifti, sidecar, companions: mine.filter((f) => f !== sidecar) };
  });
};

/** Create a review run directly from imported NIfTI files, without invoking dcm2niix or names_json. */
export const importRun = <P extends Shape>(grouped: readonly Files[]): Run<P> => {
  if (grouped.length === 0) return { jobs: [] };
  return {
    jobs: [{
      status: 'converted',
      series: { uid: 'imported', label: 'Imported NIfTI files' },
      messages: [],
      results: grouped.map((item) => {
        const stem = niftiStem(item.nifti.name);
        const owned = allFiles(item);
        return { status: 'ready-to-analyze', preflight: { kind: 'pending' }, stem, files: item, dcm2niix: owned.map((file) => file.name).sort() };
      }),
    }],
  };
};

/** Swap the leading `from` of `f`'s name for `to` (a prefix swap, as `filing._refiled` does). */
const swapStem = (f: OutputFile, from: string, to: string): OutputFile => ({ name: to + f.name.slice(from.length), buf: f.buf });
const swapFiles = (files: Files, from: string, to: string): Files => ({
  nifti: swapStem(files.nifti, from, to),
  sidecar: files.sidecar && swapStem(files.sidecar, from, to),
  companions: files.companions.map((f) => swapStem(f, from, to)),
});
const allFiles = (files: Files): OutputFile[] => [files.nifti, ...(files.sidecar ? [files.sidecar] : []), ...files.companions];

/**
 * The stem dcm2niix's `-w 2` (the default, "add suffix") gives a series whose stem a NIfTI already has: the first free
 * of `<stem>a` .. `<stem>y`, or undefined (dcm2niix then fails the series: "Too many NIFTI images with the name").
 * From `nii_createFilename` in console/nii_dicom_batch.cpp: its loop assigns `<stem>z` last and exits without
 * checking it, so `z` is never used. Native dcm2niix converts a study in one go, so it
 * sees every earlier series' NIfTI; each of the page's workers starts with an empty /out, so the run applies it here.
 */
export const dcm2niixSuffix = (stem: string, taken: ReadonlySet<string>): string | undefined => {
  if (!taken.has(stem)) return stem;
  for (let i = 0; i < 25; i++) {
    const next = stem + String.fromCharCode(97 + i);
    if (!taken.has(next)) return next;
  }
  return undefined;
};

const mapResults = <P extends Shape>(run: Run<P>, fn: (r: Result<P>, key: ResultKey) => Result<P>): Run<P> => ({
  jobs: run.jobs.map((job, j) => (job.status === 'converted' ? { ...job, results: job.results.map((r, i) => fn(r, { job: j, result: i })) } : job)),
});
const at = <P extends Shape>(key: ResultKey, fn: (r: Result<P>) => Result<P>) => (r: Result<P>, k: ResultKey): Result<P> => (k.job === key.job && k.result === key.result ? fn(r) : r);
const failed = <P extends Shape>(r: Result<P>, cause: Cause): Result<P> => ({ stem: r.stem, files: r.files, dcm2niix: r.dcm2niix, preflight: r.preflight, status: 'failed', cause });

/** Reserve all existing dcm2niix names, including retained series later in the new selection. */
const reservedStems = <P extends Shape>(run: Run<P>): Set<string> =>
  new Set(
    run.jobs
      .flatMap((j) => (j.status === 'converted' ? j.results.flatMap((r) => r.dcm2niix.filter((n) => niftiSuffix(n) !== undefined).map(niftiStem)) : [])),
  );

const convert = <P extends Shape>(run: Run<P>, job: Job<P>, conversion: Conversion): Job<P> => {
  switch (conversion.status) {
    case 'ok': {
      const taken = reservedStems(run);
      const results: Result<P>[] = [];
      for (const grouped of groupOutputs(conversion.files)) {
        const stem = niftiStem(grouped.nifti.name);
        const free = dcm2niixSuffix(stem, taken);
        if (free === undefined)
          return { status: 'failed', series: job.series, messages: conversion.messages, reason: `Too many NIFTI images with the name ${stem}` };
        taken.add(free);
        const files = swapFiles(grouped, stem, free);
        results.push({ status: 'naming', preflight: { kind: 'pending' }, stem: free, files, dcm2niix: allFiles(files).map((f) => f.name).sort() });
      }
      return { status: 'converted', series: job.series, messages: conversion.messages, results };
    }
    case 'failed':
      return { status: 'failed', series: job.series, messages: conversion.messages, reason: conversion.reason };
    case 'cancelled':
      return { status: 'cancelled', series: job.series, messages: conversion.messages };
  }
};

const rename = (files: Files, names: Readonly<Record<string, string>>): Files => {
  const one = (f: OutputFile): OutputFile => {
    const to = Object.hasOwn(names, f.name) ? names[f.name] : undefined;
    return to === undefined ? f : { name: to, buf: f.buf };
  };
  return { nifti: one(files.nifti), sidecar: files.sidecar && one(files.sidecar), companions: files.companions.map(one) };
};

/** Once analysis starts its stem is part of the saved record. Resolve later collisions without revising that record. */
const nameResults = <P extends Shape>(run: Run<P>, outcome: { readonly names: Readonly<Record<string, string>> } | RunError | Cancelled, job?: number): Run<P> => {
  const stems = new Set<string>();
  const filenames = new Set<string>();
  const reserve = (files: Files): void => {
    stems.add(niftiStem(files.nifti.name));
    for (const f of allFiles(files)) filenames.add(f.name);
  };
  for (const { result } of results(run)) if (result.status !== 'naming') reserve(result.files);
  return mapResults(run, (r, key) => {
    if (r.status !== 'naming' || (job !== undefined && key.job !== job)) return r;
    let files = 'names' in outcome ? rename(r.files, outcome.names) : r.files;
    let stem = niftiStem(files.nifti.name);
    // Prefer Python's QA name, then the original dcm2niix name with all its companions.
    while (stems.has(stem) || allFiles(files).some((f) => filenames.has(f.name))) {
      stems.add(stem);
      const free = dcm2niixSuffix(r.stem, stems);
      if (free === undefined) return failed(r, { kind: 'error', reason: `Too many NIFTI images with the name ${r.stem}` });
      stem = free;
      files = swapFiles(r.files, r.stem, stem);
    }
    reserve(files);
    const named = { ...r, stem, files };
    return 'names' in outcome ? { ...named, status: 'ready-to-analyze' } : failed(named, outcome);
  });
};

/** The run after `event`. An event that does not fit the current state (a late answer after a cancel) changes nothing. */
export const step = <P extends Shape>(run: Run<P>, event: RunEvent<P>): Run<P> => {
  switch (event.type) {
    case 'convert':
      return { jobs: run.jobs.map((job, j) => (j === event.job && job.status === 'queued' ? { status: 'converting', series: job.series } : job)) };
    case 'converted':
      return { jobs: run.jobs.map((job, j) => (j === event.job && job.status === 'converting' ? convert(run, job, event.conversion) : job)) };
    case 'named':
      return nameResults(run, event, event.job);
    case 'naming-failed':
      return nameResults(run, { kind: 'error', reason: event.reason }, event.job);
    case 'preflight-start':
      return mapResults(run, at(event.at, (r) => r.status === 'ready-to-analyze' && r.preflight.kind === 'pending' ? { ...r, preflight: { kind: 'running' } } : r));
    case 'preflight-ready':
      return mapResults(run, at(event.at, (r) => (r.status === 'ready-to-analyze' || r.status === 'skipped') && (r.preflight.kind === 'running' || r.preflight.kind === 'pending') ? { ...r, preflight: event.preflight } : r));
    case 'preflight-failed':
      return mapResults(run, at(event.at, (r) => (r.status === 'ready-to-analyze' || r.status === 'skipped') && (r.preflight.kind === 'running' || r.preflight.kind === 'pending') ? { ...r, preflight: { kind: 'failure', reason: event.reason, warnings: event.warnings ?? [] } } : r));
    case 'queue-analysis':
      return mapResults(run, at(event.at, (r) => canAnalyze(r) ? { ...r, status: 'waiting-for-python' } : r));
    case 'prepare-analysis': {
      if (isRunning(run)) return run;
      const selected = new Set(event.selected.map(rowKey));
      return mapResults(run, (r, key) => {
        if (canAnalyze(r) && selected.has(rowKey(key))) return { ...r, status: 'waiting-for-python' };
        return r.status === 'ready-to-analyze' ? { ...r, status: 'skipped' } : r;
      });
    }
    case 'analyze':
      return mapResults(
        run,
        at(event.at, (r) => (r.status === 'waiting-for-python' ? { stem: r.stem, files: r.files, dcm2niix: r.dcm2niix, preflight: r.preflight, status: 'analyzing' } : r)),
      );
    case 'analyzed': {
      const a = event.analysis;
      return mapResults(
        run,
        at(event.at, (r) => {
          if (r.status !== 'analyzing') return r;
          return a.kind === 'report' ? { stem: r.stem, files: r.files, dcm2niix: r.dcm2niix, preflight: r.preflight, status: 'done', report: a } : failed(r, a);
        }),
      );
    }
    case 'analyze-failed':
      return mapResults(run, at(event.at, (r) => (r.status === 'analyzing' ? failed(r, { kind: 'error', reason: event.reason }) : r)));
    case 'stop': {
      const cause: Cancelled | RunError = event.cause.kind === 'cancelled' ? { kind: 'cancelled', reason: CANCELLED } : event.cause;
      const jobs = run.jobs.map((job): Job<P> => {
        if (job.status !== 'queued') return job;
        return cause.kind === 'cancelled'
          ? { status: 'cancelled', series: job.series, messages: [] }
          : { status: 'failed', series: job.series, messages: [], reason: cause.reason };
      });
      const stopped = nameResults({ jobs }, cause);
      return mapResults(stopped, (r) => {
        if (r.status === 'waiting-for-python') return failed(r, cause);
        if ((r.status === 'ready-to-analyze' || r.status === 'skipped') && (r.preflight.kind === 'pending' || r.preflight.kind === 'running'))
          return { ...r, preflight: cause.kind === 'cancelled' ? cause : { kind: 'failure', reason: cause.reason, warnings: [] } };
        return r;
      });
    }
  }
};

const results = <P extends Shape>(run: Run<P>): { key: ResultKey; result: Result<P> }[] =>
  run.jobs.flatMap((job, j) => (job.status === 'converted' ? job.results.map((result, i) => ({ key: { job: j, result: i }, result })) : []));

/** The next result to analyze, in run order. */
export const nextToAnalyze = <P extends Shape>(run: Run<P>): { key: ResultKey; result: Result<P> } | undefined =>
  results(run).find((r) => r.result.status === 'waiting-for-python');

/**
 * Every file of the results still waiting for names, by dcm2niix name; or a name two of them share, which
 * `names_json` cannot take as one map. The `-w 2` suffixes make that unlikely; it is refused rather than overwritten.
 */
export const namingInput = (run: Run, job?: number): { readonly files: ReadonlyMap<string, OutputFile> } | { readonly duplicate: string } => {
  const files = new Map<string, OutputFile>();
  for (const { result, key } of results(run)) {
    if (result.status !== 'naming' || (job !== undefined && key.job !== job)) continue;
    for (const f of allFiles(result.files)) {
      if (files.has(f.name)) return { duplicate: f.name };
      files.set(f.name, f);
    }
  }
  return { files };
};

export const isRunning = (run: Run): boolean =>
  run.jobs.some((j) => j.status === 'queued' || j.status === 'converting') ||
  results(run).some((r) => ['naming', 'waiting-for-python', 'analyzing'].includes(r.result.status) || ((r.result.status === 'ready-to-analyze' || r.result.status === 'skipped') && (r.result.preflight.kind === 'pending' || r.result.preflight.kind === 'running')));

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isStrings = (x: unknown): x is string[] => Array.isArray(x) && x.every((s) => typeof s === 'string');
const STAGES: readonly Stage[] = ['decode', 'analyze', 'render'];
const isStage = (x: unknown): x is Stage => STAGES.includes(x as Stage);

/** Accept only an `analyze_json` report or failure for the requested image. */
export const parseAnalysis = (text: string, expectedStem: string): Analysis => {
  const x: unknown = JSON.parse(text);
  if (!isRecord(x) || x['stem'] !== expectedStem || !isStrings(x['warnings']) || typeof x['result_json'] !== 'string')
    throw new Error('analyze_json returned an unexpected result');
  const [stem, warnings, resultText] = [x['stem'], x['warnings'], x['result_json']];
  if (x['kind'] === 'report' && typeof x['html'] === 'string' && typeof x['record_document_json'] === 'string')
    return { kind: 'report', stem, html: x['html'], documentText: x['record_document_json'], resultText, warnings };
  if (x['kind'] === 'failure' && isStage(x['stage']) && typeof x['reason'] === 'string')
    return { kind: 'failure', stem, stage: x['stage'], reason: x['reason'], resultText, warnings };
  throw new Error('analyze_json returned an unexpected result');
};

/** Parse `names_json`'s string: dcm2niix name to QA name. Throws on anything else. */
export const parseNames = (text: string): Record<string, string> => {
  const x: unknown = JSON.parse(text);
  if (!isRecord(x) || !Object.values(x).every((v) => typeof v === 'string')) throw new Error('names_json returned an unexpected result');
  return x as Record<string, string>;
};
