/** The page that links the reports of one export. Each project fills in its own rows. */

/** Beside the reports, so moving the directory keeps the links. The export reserves this stem for it. */
export const REPORT_INDEX_STEM = 'index';

export const escapeHtml = (s: string): string =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
export const reportLink = (stem: string, label: string): string => `<a href="${escapeHtml(encodeURIComponent(`${stem}.html`))}">${escapeHtml(label)}</a>`;

export interface ReportPage {
  /** Plain text. */
  readonly title: string;
  /** HTML between the heading and the table. */
  readonly intro: string;
  readonly columns: readonly string[];
  /** One list of cells per report, each HTML. The first cell is the row's heading. */
  readonly rows: readonly (readonly string[])[];
}

export const reportPage = ({ title, intro, columns, rows }: ReportPage): string => {
  const head = columns.map((c) => `<th scope="col">${escapeHtml(c)}</th>`).join('');
  const body = rows.map(([first, ...rest]) => `<tr><th scope="row">${first ?? ''}</th>${rest.map((c) => `<td>${c}</td>`).join('')}</tr>`);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · Reports</title>
<style>
:root{color-scheme:light dark}
body{max-width:72rem;margin:auto;padding:1.5rem;font:14px/1.5 system-ui,sans-serif}
h1{font-size:26px}table{border-collapse:collapse;width:100%;text-align:left}
th,td{padding:.75em .5em;border-bottom:1px solid GrayText;vertical-align:top}
tbody th,td:last-child{overflow-wrap:anywhere}
@media print{:root{color-scheme:light}}
</style></head><body><main>
<h1>${escapeHtml(title)}</h1>
${intro}
<table><thead><tr>${head}</tr></thead>
<tbody>${body.join('\n')}</tbody></table></main></body></html>
`;
};
