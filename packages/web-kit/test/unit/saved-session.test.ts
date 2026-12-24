import { expect, test } from 'vitest';
import { reportLink, reportPage } from '../../src/core/report-page';
import type { Cause, Job, Result } from '../../src/core/run';
import { isStemOf } from '../../src/core/saved-records';
import { selectionExport } from '../../src/core/selection-export';
import { categories, parseSessionIndex, type Category, type SessionFormat } from '../../src/core/session-index';
import { buildTree } from '../../src/core/tree';
import { studiesOf } from '../../src/core/studies';
import type { SeriesNode } from '../../src/core/types';
import { restore, type RestoreOptions } from '../../src/shell/restore';
import { openSession } from '../../src/shell/session';
import { fileSource, type ScanInput } from '../../src/shell/source';
import { mk } from '../../src/testing/instance';

interface Plain {
  readonly facts: null;
  readonly role: never;
}
const format: SessionFormat<never> = { fileName: 'plain-session.json', roles: [] };
const signal = new AbortController().signal;
const documentText = '{\n  "scans": [\n    {\n      "tr": 2.0,\n      "note": "[a]"\n    }\n  ]\n}\n';
const nifti = (): ArrayBuffer => new ArrayBuffer(4);
const output = (stem: string): Result<Plain> => ({
  status: 'done', stem, dcm2niix: [],
  files: { nifti: { name: `${stem}.nii.gz`, buf: nifti() }, sidecar: { name: `${stem}.json`, buf: new TextEncoder().encode('{}').buffer }, companions: [] },
  preflight: { kind: 'ready', facts: null, warnings: [] },
  report: { kind: 'report', stem, warnings: ['careful'], html: `<html>${stem}`, documentText },
});
const tree = (name = 'a'): SeriesNode => buildTree([mk({ series: '1.2', name }), mk({ series: '1.2', name: `${name}2` })]).patients[0]!.studies[0]!.series[0]!;
const source = tree();
const job: Job<Plain> = { status: 'converted', series: { uid: source.uid, label: 'x', source }, messages: [], results: [output('one'), output('two')] };
const exported = selectionExport<Plain>({ selected: [source], run: { jobs: [job] }, format, reportIndex: (reports) => reports.map((r) => r.stem).join() });
const options: RestoreOptions<Plain> = {
  parseReport: (stem, text, html, warnings) => ({ scan: stem, facts: null, report: { kind: 'report', stem, documentText: text, html, warnings } }),
};

const reopen = async (included: readonly Category[], from = exported) => {
  const inputs: ScanInput[] = await Promise.all(from.entries(included).map(async ({ name, content }) => {
    const bytes = typeof content === 'string' || content instanceof ArrayBuffer ? content : await content.bytes();
    return { relPath: name, source: fileSource(new File([bytes], name.split('/').at(-1)!)) };
  }));
  const session = await openSession({ inputs, archives: [], skipped: [] }, signal, format);
  if (!session) throw new Error('not a session');
  // The tree is rebuilt from the DICOM headers in the page. Here it keeps the exported paths.
  const paths = session.dicom.map((d) => d.relPath);
  const node = { ...source, instances: source.instances.map((instance, i) => ({ ...instance, relPath: paths[i]! })) };
  return restore(session, session.dicom.length ? studiesOf([node]) : [], signal, options);
};

test('a project without roles gets its whole session back, with every output and the exact record numbers', async () => {
  const restored = await reopen(categories);
  const [saved] = restored.jobs;
  if (saved?.status !== 'converted') throw new Error('expected a converted series');
  expect(saved.results.map((r) => [r.stem, r.status])).toEqual([['one', 'done'], ['two', 'done']]);
  const [first] = saved.results;
  if (first?.status !== 'done') throw new Error('expected a report');
  expect(first.report.documentText).toBe(documentText);
  expect(first.report.warnings).toEqual(['careful']);
  expect([...restored.choices.values()]).toEqual([null]);
  expect(restored.assignment.size).toBe(0);
  expect(restored.remaining.size).toBe(0);
});

test('a NIfTI-only export opens one image per row, waiting for Process', async () => {
  const restored = await reopen(['nifti']);
  expect(restored.studies.flat().map((s) => 'nifti' in s && s.stem)).toEqual(['one', 'two']);
  expect(restored.jobs.map((j) => j.status === 'converted' && j.results[0]?.preflight.kind)).toEqual(['deferred', 'deferred']);
});

test('failed series come back failed, with their reason', async () => {
  const { nifti, sidecar } = output('x').files;
  const failed = (stem: string, cause: Cause): Result<Plain> => ({
    status: 'failed', stem, dcm2niix: [], preflight: { kind: 'ready', facts: null, warnings: [] }, cause,
    files: { nifti: { ...nifti, name: `${stem}.nii.gz` }, sidecar: sidecar && { ...sidecar, name: `${stem}.json` }, companions: [] },
  });
  const causes: Cause[] = [
    { kind: 'failure', stem: 'a', stage: 'analyze', reason: 'too short', warnings: ['careful'] },
    { kind: 'error', reason: 'Python stopped' },
    { kind: 'cancelled', reason: 'Cancelled' },
  ];
  const results = causes.map((cause, i) => failed('abc'[i]!, cause));
  const from = (jobs: Job<Plain>[]) => selectionExport<Plain>({ selected: [source], run: { jobs }, format, reportIndex: () => '' });
  for (const included of [['nifti'], categories] as const) {
    const { jobs } = await reopen(included, from([{ ...job, results }]));
    expect(jobs.flatMap((j) => (j.status === 'converted' ? j.results : [])).map((r) => (r.status === 'failed' ? r.cause : r.status)))
      .toEqual([causes[0], causes[1], 'ready-to-analyze']);
  }
  const { series } = job;
  const unconverted = await reopen(categories, from([{ status: 'failed', series, messages: [], reason: 'dcm2niix stopped' }]));
  expect(unconverted.jobs).toMatchObject([{ status: 'failed', reason: 'dcm2niix stopped' }]);
});

test('a session saved in another format is refused, and says so', () => {
  const entry = exported.entries(categories).find((e) => e.name === format.fileName)!;
  const old = { ...JSON.parse(entry.content as string), version: 1 };
  expect(() => parseSessionIndex(JSON.stringify(old), format)).toThrow('it was saved in format 1, and this page reads format 2');
});

test('images without the index are not a session', async () => {
  const input = (relPath: string): ScanInput => ({ relPath, source: fileSource(new File([''], relPath.split('/').at(-1)!)) });
  const open = (...names: string[]) => openSession({ inputs: names.map(input), archives: [], skipped: [] }, signal, format);
  expect(await open('NIfTI/a.nii.gz', 'results/a.qa.json', 'reports/a.html')).toBeNull();
  expect(await open('results/a.qa.json', 'reports/a.html')).toMatchObject({ index: null });
});

test('an index with a role is refused by a project that has none', () => {
  const entry = exported.entries(categories).find((e) => e.name === format.fileName)!;
  const index = JSON.parse(entry.content as string);
  index.series[0].role = 'acr_t1';
  expect(() => parseSessionIndex(JSON.stringify(index), format)).toThrow('Invalid plain-session.json: unknown role.');
});

test('an exported stem matches its scan name with or without a collision number', () => {
  expect([isStemOf('scan', 'scan'), isStemOf('scan-2', 'scan'), isStemOf('scan-1', 'scan'), isStemOf('other', 'scan')]).toEqual([true, true, false, false]);
});

test('the report page escapes text and links to the neighbouring files', () => {
  const page = reportPage({ title: 'A & B', intro: '<p>i</p>', columns: ['Series', 'SNR'], rows: [[reportLink('a b', '<x>'), '12']] });
  expect(page).toContain('<title>A &amp; B · Reports</title>');
  expect(page).toContain('<tr><th scope="row"><a href="a%20b.html">&lt;x&gt;</a></th><td>12</td></tr>');
});
