import { supplement, type SavedFailure } from '../core/session-index';
import { niftiSeries, type GeometryCheck } from './nifti-series';
import { importRun, rowKey, type Cause, type Job, type Report, type Result, type RowKey, type Run, type Shape } from '../core/run';
import { studiesOf } from '../core/studies';
import type { SeriesKey, SeriesNode, StudySeries } from '../core/types';
import { label } from './conversions';
import { readNiftiFiles } from './nifti-intake';
import { readText, type SessionFiles } from './session';
import type { ScanInput } from './source';

/** One saved scan: its name in its own record, and what the project knows about it. */
export interface RestoredScan<P extends Shape = Shape> {
  readonly scan: string;
  readonly facts: P['facts'];
}

export interface RestoreOptions<P extends Shape> {
  /** Read one saved report. Throws on a record this build does not understand. */
  readonly parseReport: (stem: string, documentText: string, html: string, warnings: readonly string[]) => RestoredScan<P> & { readonly report: Report };
  /** Throws when a saved role does not fit its scan. */
  readonly checkRole?: (stem: string, facts: P['facts'], role: P['role']) => void;
  readonly checkGeometry?: GeometryCheck;
}

export interface Restored<P extends Shape = Shape> {
  /** Every series, in the session's order, with its intake role. */
  readonly choices: Map<SeriesKey, P['role'] | null>;
  readonly studies: StudySeries[][];
  readonly jobs: Job<P>[];
  /** The roles reviewed for single outputs. */
  readonly assignment: Map<P['role'], RowKey>;
  readonly scans: Map<RowKey, RestoredScan<P>>;
  /** Saved records and pages that belong to no restored result. */
  readonly remaining: Set<ScanInput>;
}

const causeOf = (stem: string, { stage, reason }: SavedFailure, warnings: readonly string[]): Cause =>
  stage ? { kind: 'failure', stem, stage, reason, warnings } : { kind: 'error', reason };

const folderOf = (path: string) => path.split('/').at(-2)!;

/** Rebuild an open run from actual images and paired records/pages. Never invent a missing conversion. */
export const restore = async <P extends Shape>(session: SessionFiles<P['role']>, studies: SeriesNode[][], signal: AbortSignal, options: RestoreOptions<P>): Promise<Restored<P>> => {
  const { index, records, pages, summaries } = session;
  const remaining = new Set([...records.values(), ...pages.values(), ...summaries.values()]);
  const originals = studies.flat();
  const choices = new Map<SeriesKey, P['role'] | null>();
  if (!index) return { choices, studies: [], jobs: [], assignment: new Map(), scans: new Map(), remaining };
  const byFolder = new Map(index.series.map((s) => [s.folder, s]));
  const seen = new Set<string>();
  for (const source of originals) {
    const folder = folderOf(source.instances[0]!.relPath);
    const item = byFolder.get(folder);
    if (seen.has(folder) || source.instances.some((i) => folderOf(i.relPath) !== folder) ||
        item?.count !== source.instances.length) throw new Error('The saved folders do not match the DICOM series.');
    seen.add(folder);
    choices.set(source.key, item.role);
  }
  if (originals.reduce((count, s) => count + s.instances.length, 0) !== session.dicom.length ||
      (session.dicom.length && originals.length !== index.series.length))
    throw new Error('Some exported DICOM instances are missing, unreadable or duplicated.');
  const { groups } = await readNiftiFiles(session.nifti, { signal });
  const imported = (importRun(groups) as Run<P>).jobs[0];
  const pending = imported?.status === 'converted' ? imported.results : [];
  const outputs = new Map(index.series.flatMap((s) => s.outputs.map((o) => [o.stem, o] as const)));
  const parents = new Map(index.series.flatMap((s) => s.outputs.map((o) => [o.stem, s] as const)));
  const images = originals.length ? [] : (await niftiSeries(groups, signal, options.checkGeometry)).map((image) => {
    const parent = parents.get(image.stem);
    return parent ? supplement(image, parent) : image;
  });
  // Flattening a multi-output source changes the assignment unit from parent to image.
  const flatten = index.series.some((s) => s.outputs.length > 1);
  const imageStudies = studiesOf(images);
  const grouped = images.length ? imageStudies : studies;
  const sources: StudySeries[] = grouped.flat();
  for (const image of images) {
    const parent = parents.get(image.stem);
    const reviewed = outputs.get(image.stem)?.role;
    const complete = records.has(image.stem) && pages.has(image.stem);
    // Without a completed result the tree is the only place to retain a reviewed role.
    const intake = parent?.outputs.length === 1 ? parent.role : null;
    choices.set(image.key, (!complete ? reviewed ?? intake : flatten ? reviewed : intake) ?? null);
  }
  const restored = new Map<string, { row: Result<P>; identity: RestoredScan<P> | null }>();
  for (const result of pending) {
    const { stem } = result;
    const record = records.get(stem), page = pages.get(stem);
    if (!record || !page) {
      const saved = outputs.get(stem);
      if (saved?.failure) {
        restored.set(stem, { row: { ...result, status: 'failed', preflight: { kind: 'deferred' }, cause: causeOf(stem, saved.failure, saved.warnings) }, identity: null });
        continue;
      }
      const row: Result<P> = images.length && result.status === 'ready-to-analyze'
        ? { ...result, preflight: { kind: 'deferred' } } : result;
      restored.set(stem, { row, identity: null });
      continue;
    }
    const text = await readText(record, signal);
    const { scan, facts, report } = options.parseReport(stem, text, await readText(page, signal), outputs.get(stem)?.warnings ?? []);
    const row: Result<P> = { ...result, status: 'done', report, preflight: { kind: 'ready', facts, warnings: [] } };
    restored.set(stem, { row, identity: { scan, facts } });
    remaining.delete(record);
    remaining.delete(page);
  }

  const jobs: Job<P>[] = [];
  const assignment = new Map<P['role'], RowKey>();
  const scans = new Map<RowKey, RestoredScan<P>>();
  const used = new Set<string>();
  for (const source of sources) {
    const folder = 'nifti' in source ? source.stem : folderOf(source.instances[0]!.relPath);
    const stems = 'nifti' in source ? [source.stem] : byFolder.get(folder)!.outputs.map((o) => o.stem);
    const failure = 'nifti' in source ? null : byFolder.get(folder)!.failure;
    const results: Result<P>[] = [];
    for (const stem of stems) {
      const saved = restored.get(stem);
      if (!saved) continue;
      const key = rowKey({ job: jobs.length, result: results.length });
      const role = outputs.get(stem)?.role;
      if (role && saved.identity) options.checkRole?.(stem, saved.identity.facts, role);
      if (role) assignment.set(role, key);
      if (saved.identity) scans.set(key, saved.identity);
      used.add(stem);
      results.push(saved.row);
    }
    if (!results.length && !groups.length && !failure) continue;
    const requestedRole = choices.get(source.key) ?? undefined;
    if (!results.length) {
      jobs.push({ status: 'failed', series: { source, uid: source.uid, label: label(source), requestedRole },
        reason: failure ?? 'No converted output saved for this series.', messages: [] });
      continue;
    }
    jobs.push({ status: 'converted', series: { source, uid: source.uid, label: label(source), requestedRole }, results, messages: [] });
  }
  if (used.size !== restored.size)
    throw new Error('Cannot match every NIfTI output to an original series. Open the extracted DICOM or NIfTI folder separately.');

  return { choices, studies: grouped, jobs, assignment, scans, remaining };
};
