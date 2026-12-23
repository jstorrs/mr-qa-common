/** Per-output downloads and the pieces of a result row that every project shows. */
import { resultStatus } from '../../core/lifecycle';
import { seriesMetadata } from '../../core/types';
import type { OutputFile } from '../../core/dcm2niix';
import { formatMs } from '../../core/timing';
import type { Job, Report, Result, Shape } from '../../core/run';
import { formatDate } from './format';
import { h } from './h';
import { viewNiftiButton } from './viewer';

/** Keep the original scanner, date and echo visible even if the converted file is renamed. */
export const sourceSummary = <P extends Shape>(job: Job<P>): HTMLElement | null => {
  const first = job.series.source && seriesMetadata(job.series.source);
  if (!first) return null;
  const mr = first.mr;
  const scanner = [mr?.manufacturerModelName, mr?.stationName, mr?.deviceSerialNumber].filter(Boolean).join(' · ');
  const echo = mr?.echoTime == null ? 'TE unknown' : `TE ${formatMs(mr.echoTime)} ms`;
  return h('small', { class: 'muted block' }, [formatDate(first.study.date), scanner || 'Unknown scanner', echo].join(' · '));
};

export interface ResultActions<P extends Shape = Shape> {
  preview(report: Report): void;
  download(name: string, blob: Blob): void;
  zip(result: Result<P>): void;
}

export const RESULT_STATUS: Record<ReturnType<typeof resultStatus>, string> = {
  naming: 'Naming (waits for Python)',
  'ready-to-analyze': 'Ready to analyze',
  skipped: 'Skipped',
  'waiting-for-python': 'Waiting to analyze',
  analyzing: 'Analyzing…',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

export const list = (lines: readonly string[]): HTMLElement | null => (lines.length === 0 ? null : h('ul', {}, ...lines.map((l) => h('li', {}, l))));

/** Why a result has no report, and the warnings to show with it. */
export const resultNotes = <P extends Shape>(r: Result<P>) => {
  const cause = r.status === 'failed' ? r.cause : r.preflight.kind === 'cancelled' ? r.preflight : null;
  const failure = r.preflight.kind === 'failure' ? r.preflight : null;
  const reason = cause === null ? failure?.reason ?? null : cause.kind === 'failure' ? `${cause.stage} failed: ${cause.reason}` : cause.reason;
  const warnings = r.status === 'done' ? r.report.warnings : cause?.kind === 'failure' ? cause.warnings : failure?.warnings ?? [];
  return { cause, reason, warnings, preflightFailed: failure !== null };
};

// Keep the same sandbox as the inline preview. The report becomes an attribute value,
// never executable markup in the surrounding tab. Create a URL only when requested.
export const openReport = (report: Pick<Report, 'stem' | 'html'>): void => {
  const page = document.implementation.createHTMLDocument(report.stem);
  // Fragment links (including figure zoom) must resolve within srcdoc, not to the enclosing Blob.
  page.head.prepend(h('meta', { attrs: { charset: 'utf-8' } }), h('base', { attrs: { href: 'about:srcdoc' } }));
  page.body.append(h('iframe', { attrs: {
    title: `Report for ${report.stem}`, sandbox: '', srcdoc: report.html,
    style: 'position:fixed;inset:0;width:100%;height:100%;border:0',
  } }));
  const url = URL.createObjectURL(new Blob(['<!doctype html>', page.documentElement.outerHTML], { type: 'text/html;charset=utf-8' }));
  window.open(url, '_blank', 'noopener,noreferrer');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

/** The buttons for one result: preview, view, each file, and its folder as a ZIP. */
export const resultButtons = <P extends Shape>(r: Result<P>, actions: ResultActions<P>, canZip: boolean) => {
  const report = r.status === 'done' ? r.report : null;
  const button = (key: string, text: string, label: string, onClick: () => void): HTMLButtonElement =>
    h('button', { attrs: { type: 'button', title: label, 'aria-label': label }, data: { action: key }, on: { click: onClick } }, text);
  const save = (key: string, name: string, blob: () => Blob): HTMLButtonElement =>
    button(key, name.slice(r.stem.length) || name, `Download ${name}`, () => actions.download(name, blob()));
  const file = (key: string, f: OutputFile): HTMLButtonElement => save(key, f.name, () => new Blob([f.buf]));

  // aria-disabled, not disabled: a disabled button cannot keep the focus the redraw gives back while a ZIP is written.
  const zipOff = !canZip || r.status === 'naming' || r.status === 'waiting-for-python' || r.status === 'analyzing';
  const zip = button('zip', 'Zip', `Download ${r.stem}.zip`, () => {
    if (!zipOff) actions.zip(r);
  });
  if (zipOff) zip.setAttribute('aria-disabled', 'true');
  return [
    report && button('preview', 'Preview', `Preview the report for ${r.stem}`, () => actions.preview(report)),
    viewNiftiButton(r.files.nifti),
    file('nifti', r.files.nifti),
    r.files.sidecar && file('sidecar', r.files.sidecar),
    ...r.files.companions.map((f) => file('companion', f)),
    report && save('html', `${r.stem}.html`, () => new Blob([report.html], { type: 'text/html' })),
    report && save('record', `${r.stem}.qa.json`, () => new Blob([report.documentText], { type: 'application/json' })),
    zip,
  ];
};
