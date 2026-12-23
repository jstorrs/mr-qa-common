/** A selected-series archive holds references only. Opening original files belongs to the ZIP writer. */
import { archiveStem } from './export-name';
import { REPORT_INDEX_STEM } from './report-page';
import { SESSION_VERSION, acquisitionOf, categories, type Category, type SavedFailure, type SessionFormat, type SessionIndex, type SessionSeries } from './session-index';
import type { Report, Result, ResultKey, Run, Shape } from './run';
import type { SeriesKey, StudySeries, Source } from './types';

export { categories, type Category } from './session-index';

export interface ExportEntry {
  readonly name: string;
  readonly size: number;
  readonly content: Source | ArrayBuffer | string;
}
export interface SelectionExport extends Record<Category, ExportEntry[]> {
  entries(included: readonly Category[]): ExportEntry[];
}

// A refresh may follow every checkbox change. Measure large HTML pages only once per report.
const lengths = new WeakMap<object, { html: number; json: number }>();
const textSizes = (owner: object, html: string, json: string) => {
  let sizes = lengths.get(owner);
  if (!sizes) {
    const encoder = new TextEncoder();
    sizes = { html: encoder.encode(html).length, json: encoder.encode(json).length };
    lengths.set(owner, sizes);
  }
  return sizes;
};

/** Cancelled work was not a failure: it reopens as not processed. */
const failureOf = (result: Result): SavedFailure | null => {
  if (result.status !== 'failed' || result.cause.kind === 'cancelled') return null;
  return { stage: result.cause.kind === 'failure' ? result.cause.stage : null, reason: result.cause.reason };
};
const warningsOf = (result: Result): readonly string[] =>
  result.status === 'done' ? result.report.warnings : result.status === 'failed' && result.cause.kind === 'failure' ? result.cause.warnings : [];

/** `stem` is the name of the page in the export, which can differ from the report's own. */
export interface IndexedReport {
  readonly stem: string;
  readonly report: Report;
}
/** A page and record about the whole selection, such as acr-mr-qa's overall evaluation. */
export interface Summary {
  readonly stem: string;
  readonly html: string;
  readonly recordText: string;
}

export interface ExportOptions<P extends Shape> {
  readonly selected: readonly StudySeries[];
  readonly run: Run<P>;
  readonly format: SessionFormat<P['role']>;
  /** The page that links the reports. `summary` is the stem of the summary's page in this export. */
  readonly reportIndex: (reports: readonly IndexedReport[], summary: string | null) => string;
  readonly summary?: Summary | null;
  /** The role reviewed for one output. */
  readonly roleOf?: (key: ResultKey) => P['role'] | null;
  /** The role chosen for a series at intake. By default the one its run was started with. */
  readonly intakeRole?: (key: SeriesKey) => P['role'] | null;
}

export const selectionExport = <P extends Shape>(options: ExportOptions<P>): SelectionExport => {
  const { selected, run, format, summary: overall = null, roleOf, intakeRole } = options;
  const files: Record<Category, ExportEntry[]> = { dicom: [], nifti: [], results: [], reports: [] };
  const seriesIndex: SessionSeries<P['role']>[] = [];
  const jobs = new Map(run.jobs.map((job, index) => [job.series.source, { job, index }]));
  // Reserve stems across all categories, even if only one is being saved. Extraction can be case insensitive.
  const taken = new Set<string>([REPORT_INDEX_STEM]);
  const indexedReports: IndexedReport[] = [];
  const unique = (raw: string): string => {
    let stem = archiveStem(raw);
    for (let i = 2; taken.has(stem.toLowerCase()); i++) stem = archiveStem(raw, i);
    taken.add(stem.toLowerCase());
    return stem;
  };
  const report = (owner: object, stem: string, html: string, json: string, suffix: 'qa' | 'overall'): void => {
    const sizes = textSizes(owner, html, json);
    files.results.push({ name: `results/${stem}.${suffix}.json`, content: json, size: sizes.json });
    files.reports.push({ name: `reports/${stem}.html`, content: html, size: sizes.html });
  };
  for (const series of selected) {
    const matched = jobs.get(series);
    const processed = matched?.job.status === 'converted' ? matched.job.results : [];
    const outputs = !processed.length && 'nifti' in series
      ? [{ stem: series.stem, files: series.nifti, status: 'imported' as const }]
      : processed;
    const first = outputs[0];
    const folder = unique(first?.stem ?? [String(series.number ?? 0).padStart(3, '0'), series.description || 'Series'].join('_'));
    if ('instances' in series) series.instances.forEach(({ source }, i) => {
      files.dicom.push({ name: `DICOM/${folder}/${String(i + 1).padStart(6, '0')}.dcm`, size: source.size, content: source });
    });
    const indexed = outputs.map((result, i) => {
      const stem = i === 0 ? folder : unique(result.stem);
      const { nifti, sidecar } = result.files;
      const extension = nifti.name.endsWith('.nii.gz') ? '.nii.gz' : '.nii';
      files.nifti.push({ name: `NIfTI/${stem}${extension}`, content: nifti.buf, size: nifti.buf.byteLength });
      if (sidecar) files.nifti.push({ name: `NIfTI/${stem}.json`, content: sidecar.buf, size: sidecar.buf.byteLength });
      if (result.status === 'done') {
        report(result.report, stem, result.report.html, result.report.documentText, 'qa');
        indexedReports.push({ stem, report: result.report });
      }
      const role = result.status !== 'imported' && matched ? roleOf?.({ job: matched.index, result: i }) ?? null : null;
      return { stem, role, analyzed: result.status === 'done', sidecar: sidecar !== null,
        failure: result.status === 'imported' ? null : failureOf(result), warnings: result.status === 'imported' ? [] : warningsOf(result) };
    });
    const role = (intakeRole ? intakeRole(series.key) : matched?.job.series.requestedRole) ?? null;
    seriesIndex.push({ folder, role, count: 'instances' in series ? series.instances.length : 1,
      failure: matched?.job.status === 'failed' ? matched.job.reason : null,
      outputs: indexed, acquisition: acquisitionOf(series) });
  }
  const summary = overall && unique(overall.stem);
  if (overall && summary) report(overall, summary, overall.html, overall.recordText, 'overall');
  if (files.reports.length) {
    const content = options.reportIndex(indexedReports, summary);
    files.reports.unshift({ name: `reports/${REPORT_INDEX_STEM}.html`, content, size: new TextEncoder().encode(content).length });
  }

  const entries = (included: readonly Category[]): ExportEntry[] => {
    const available = categories.filter((category) => included.includes(category) && files[category].length > 0);
    const picked = (category: Category) => available.includes(category);
    const entries = available.flatMap((category) => files[category]);
    if (!picked('dicom') && !picked('nifti')) return entries;
    const reports = picked('results') || picked('reports');
    const index: SessionIndex<P['role']> = {
      version: SESSION_VERSION,
      categories: available,
      series: seriesIndex.filter((s) => picked('dicom') || s.outputs.length).map((s) => ({
        ...s,
        acquisition: picked('nifti') && !picked('dicom') ? s.acquisition : undefined,
        outputs: s.outputs.filter((o) => picked('nifti') || (reports && o.analyzed)).map((o) => ({
          ...o,
          analyzed: reports && o.analyzed,
          sidecar: picked('nifti') && o.sidecar,
          warnings: picked('results') || o.failure ? o.warnings : [],
        })),
      })),
      overall: reports ? summary : null,
    };
    const content = JSON.stringify(index);
    entries.push({ name: format.fileName, content, size: new TextEncoder().encode(content).length });
    return entries;
  };
  return { ...files, entries };
};
