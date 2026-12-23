/** Recognize one exported selection, without interpreting a general mixture of DICOM and NIfTI as a session. */
import { safeStem } from '../core/export-name';
import { REPORT_INDEX_STEM } from '../core/report-page';
import { parseSessionIndex, type SessionFormat, type SessionIndex } from '../core/session-index';
import type { Expansion } from './archive';
import type { ScanInput } from './source';

export interface SessionFiles<R extends string = string> {
  readonly index: SessionIndex<R> | null;
  readonly dicom: ScanInput[];
  readonly nifti: ScanInput[];
  readonly records: Map<string, ScanInput>;
  readonly pages: Map<string, ScanInput>;
  readonly summaries: Map<string, ScanInput>;
}

export const readText = async (item: ScanInput, signal: AbortSignal): Promise<string> => {
  signal.throwIfAborted();
  const data = await item.source.bytes();
  signal.throwIfAborted();
  return new TextDecoder('utf-8', { fatal: true }).decode(data);
};

export const openSession = async <R extends string>(expanded: Expansion, signal: AbortSignal, format: SessionFormat<R>): Promise<SessionFiles<R> | null> => {
  const { fileName } = format;
  const { inputs, archives, skipped } = expanded;
  const indexed = inputs.some((i) => i.source.name === fileName);
  const invalid = (): null => {
    if (indexed) throw new Error('Invalid session layout. Open a single complete export at a time.');
    return null;
  };
  if (!inputs.length || archives.length > 1) return invalid();
  const first = inputs[0]!.relPath;
  const prefix = archives.length ? archives[0]!.relPath + '/' : first.match(/^(.*\/)?(?:DICOM|NIfTI|results|reports)\//)?.[1] ??
    (first.endsWith(fileName) ? first.slice(0, -fileName.length) : '');
  const paths = new Set<string>();
  const folders = new Set<string>();
  const images = new Set<string>();
  const sidecars = new Set<string>();
  const dicom: ScanInput[] = [], nifti: ScanInput[] = [];
  const records = new Map<string, ScanInput>(), pages = new Map<string, ScanInput>(), summaries = new Map<string, ScanInput>();
  let manifest: ScanInput | undefined;
  for (const item of inputs) {
    if (!item.relPath.startsWith(prefix)) return invalid();
    const path = item.relPath.slice(prefix.length);
    if (paths.has(path)) return invalid();
    paths.add(path);
    if (path === fileName) {
      manifest = item;
      continue;
    }
    const original = /^DICOM\/([^/]+)\/\d{6,}\.dcm$/.exec(path);
    const output = /^(NIfTI)\/([^/]+)\.(nii(?:\.gz)?|json)$/.exec(path) ??
      /^(results)\/([^/]+)\.(qa\.json|overall\.json)$/.exec(path) ?? /^(reports)\/([^/]+)\.(html)$/.exec(path);
    if (original && safeStem(original[1]!) === original[1]) {
      folders.add(original[1]!);
      dicom.push(item);
    } else if (output && safeStem(output[2]!) === output[2]) {
      const dir = output[1]!, stem = output[2]!, ext = output[3]!;
      if (dir === 'NIfTI' && ['nii', 'nii.gz', 'json'].includes(ext)) {
        if (ext !== 'json' && images.has(stem)) return invalid();
        (ext === 'json' ? sidecars : images).add(stem);
        nifti.push(item);
      } else if (dir === 'results' && ext === 'qa.json') records.set(stem, item);
      else if (dir === 'results' && ext === 'overall.json') summaries.set(stem, item);
      else if (dir === 'reports' && ext === 'html') pages.set(stem, item);
      else return invalid();
    } else return invalid();
  }
  if (!manifest && dicom.length && images.size && ![...folders].some((f) => images.has(f))) return null;
  if (!manifest && !records.size && !summaries.size && !pages.size && (!dicom.length || !images.size)) return null;
  if (skipped.length || [...sidecars].some((stem) => !images.has(stem)) || summaries.size > 1)
    throw new Error('Incomplete or inconsistent exported files. Open a complete export.');
  const index = manifest ? parseSessionIndex(await readText(manifest, signal), format) : null;
  // The export writes the linked index again. An earlier export could give a series this stem, so keep a page that has one.
  const isSeries = index
    ? index.overall === REPORT_INDEX_STEM || index.series.some((s) => s.outputs.some((o) => o.stem === REPORT_INDEX_STEM))
    : [records, summaries].some((saved) => saved.has(REPORT_INDEX_STEM)) || images.has(REPORT_INDEX_STEM);
  if (!isSeries) pages.delete(REPORT_INDEX_STEM);
  if (index) {
    const outputs = new Set(index.series.flatMap((s) => s.outputs.map((o) => o.stem)));
    const available = { dicom: dicom.length, nifti: images.size, results: records.size + summaries.size, reports: pages.size };
    for (const series of index.series) for (const output of series.outputs) {
      if (output.sidecar !== sidecars.has(output.stem) ||
          (output.analyzed && !!available.results) !== records.has(output.stem) ||
          (output.analyzed && !!available.reports) !== pages.has(output.stem))
        throw new Error(`Missing or unexpected files for ${output.stem}.`);
    }
    if (Object.entries(available).some(([key, count]) => !!count !== index.categories.some((c) => c === key)) ||
        (dicom.length && (folders.size !== index.series.length || index.series.some((s) => !folders.has(s.folder)))) ||
        (images.size && (images.size !== outputs.size || [...images].some((stem) => !outputs.has(stem)))) ||
        [...records.keys()].some((stem) => !outputs.has(stem)) ||
        [...pages.keys()].some((stem) => !outputs.has(stem) && stem !== index.overall) ||
        [...summaries.keys()].some((stem) => stem !== index.overall) ||
        (index.overall && ((available.results && !summaries.has(index.overall)) || (available.reports && !pages.has(index.overall)))) ||
        (available.results && available.reports && (records.size + summaries.size !== pages.size || [...records.keys()].some((stem) => !pages.has(stem)))))
      throw new Error('The files do not match the export index. Open the original complete ZIP.');
  }
  return { index, dicom, nifti, records, pages, summaries };
};
