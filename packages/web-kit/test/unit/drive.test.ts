import { expect, test, vi } from 'vitest';
import type { OutputFile } from '../../src/core/dcm2niix';
import { importRun, startRun, step, type Conversion, type Run, type RunEvent } from '../../src/core/run';
import { driveNifti, drivePipeline, type ConversionDrive, type ProcessingDrive } from '../../src/shell/drive';
import type { Python } from '../../src/shell/python';

/** A project with no preflight facts and no roles, as fmri-qa is. */
interface Plain {
  readonly facts: null;
  readonly role: never;
}
const file = (name: string): OutputFile => ({ name, buf: new ArrayBuffer(1) });
const report = (stem: string): string =>
  JSON.stringify({ kind: 'report', stem, html: '<html>', record_document_json: '{}\n', result_json: '{}', warnings: [] });

const setup = (initial: Run<Plain>, options: Partial<ProcessingDrive<Plain>> = {}) => {
  let run = initial;
  const call = vi.fn(async (...[fn, args]: Parameters<Python['call']>): Promise<string> =>
    fn === 'names_json' ? '{}' : report((args as readonly unknown[])[2] as string));
  const drive: ProcessingDrive<Plain> = {
    python: { ready: Promise.resolve('{}'), call },
    preflight: async () => ({ kind: 'ready', facts: null, warnings: [] }),
    accept: () => true,
    dispatch: (event: RunEvent<Plain>) => { run = step(run, event); },
    run: () => run,
    progress: vi.fn(),
    signal: new AbortController().signal,
    ...options,
  };
  return { drive, call, statuses: () => run.jobs.map((j) => j.status === 'converted' ? j.results.map((r) => r.status) : j.status) };
};
const pipeline = (drive: ProcessingDrive<Plain>, conversion: Conversion): ConversionDrive<string, Plain> & ProcessingDrive<Plain> => ({
  ...drive, series: ['a'], label: (s) => s, wasm: async () => new ArrayBuffer(1), runOne: async () => conversion, log: vi.fn(),
});
const echoes: Conversion = { status: 'ok', messages: [], files: [file('a_e1.nii.gz'), file('a_e2.nii.gz')] };

test('every output of a series is analyzed when the project asks for all of them', async () => {
  const { drive, statuses } = setup(startRun<Plain>([{ uid: 'a', label: 'a' }]), { allOutputs: true });
  await drivePipeline(pipeline(drive, echoes));
  expect(statuses()).toEqual([['done', 'done']]);
});

test('by default a series with several outputs waits for a choice', async () => {
  const { drive, statuses, call } = setup(startRun<Plain>([{ uid: 'a', label: 'a' }]));
  await drivePipeline(pipeline(drive, echoes));
  expect(statuses()).toEqual([['ready-to-analyze', 'ready-to-analyze']]);
  expect(call.mock.calls.map(([fn]) => fn)).toEqual(['names_json']);
});

test('a failed preflight stops its own image only', async () => {
  const run = importRun<Plain>([{ nifti: file('a.nii'), sidecar: null, companions: [] }, { nifti: file('b.nii'), sidecar: null, companions: [] }]);
  const { drive, statuses } = setup(run, {
    allOutputs: true,
    preflight: async ({ stem }) => stem === 'a' ? { kind: 'failure', reason: 'unreadable', warnings: [] } : { kind: 'ready', facts: null, warnings: [] },
  });
  await driveNifti(drive);
  expect(statuses()).toEqual([['ready-to-analyze', 'done']]);
});
