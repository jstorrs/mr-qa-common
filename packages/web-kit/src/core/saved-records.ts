/** Restore published records without rewriting measurements or interpreting HTML. */
import { archiveStem } from './export-name';
import type { Report } from './run';

/** Whether an exported file `stem` can hold the scan `name`, allowing for the export's collision numbers. */
export const isStemOf = (stem: string, name: string): boolean => {
  if (stem === archiveStem(name)) return true;
  const numbers = [/-(\d+)$/.exec(stem)?.[1], /^(\d+)-/.exec(stem)?.[1]].map(Number);
  return numbers.some((n) => Number.isSafeInteger(n) && n >= 2 && archiveStem(name, n) === stem);
};

/**
 * The report of one exported series, from its page and its one-scan document. The caller has validated the document.
 * `name` is the original scan name, which can differ from the portable, disambiguated `stem`.
 */
export const savedReport = (stem: string, name: string, documentText: string, html: string, warnings: readonly string[]): Report => ({
  kind: 'report', stem, documentText, html, warnings,
  resultText: `{"kind": "report", "stem": ${JSON.stringify(name)}, "record": ${recordText(documentText)}}`,
});

/**
 * The bridge needs the inner record for document_json. Find the top-level scans array in already
 * validated JSON, skipping complete strings so quotes and brackets in descriptions are harmless.
 * Keep Python's number tokens (e.g. 2.0) and remove only indentation between tokens.
 */
const recordText = (documentText: string): string => {
  let depth = 0;
  let key = '';
  let start = -1;
  let record: string | undefined;
  for (const match of documentText.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\]]/g)) {
    const token = match[0];
    if (token.startsWith('"')) {
      if (depth === 1) key = JSON.parse(token);
    } else if (token === '[' || token === '{') {
      if (depth === 1 && token === '[' && key === 'scans') {
        if (record !== undefined) throw new Error('Duplicate scans array in saved QA document.');
        start = match.index! + 1;
      }
      depth++;
    } else {
      depth--;
      if (depth === 1 && start !== -1) {
        record = documentText.slice(start, match.index).trim();
        start = -1;
      }
    }
  }
  if (!record) throw new Error('Missing saved scan record.');
  return record.replace(/,?\r?\n[ \t]*/g, (gap) => gap.startsWith(',') ? ', ' : '');
};
