/**
 * DICOM conversion and Python analysis operate independently. Direct imports and ambiguous outputs can
 * also be reviewed before analysis. Each step becomes a `RunEvent`
 * through `dispatch`; `src/shell/run.ts` wires it to the page, `test/unit/drive.test.ts` to fakes.
 *
 * Cancel (`signal`) aborts the conversion in progress (dcm2niix can stop) and lets an analysis in progress finish
 * (Python cannot); nothing new starts. Whatever is left unfinished at the end is settled with a `stop`.
 */
import { isRunning, namingInput, nextToAnalyze, parseAnalysis, parseNames } from '../core/run';
import type { Conversion, FailedPreflight, ReadyPreflight, Result, ResultKey, Run, RunEvent, Shape, StopCause } from '../core/run';
import type { BaseBridge } from './pyodide-protocol';
import type { Python } from './python';

export interface Drive<P extends Shape = Shape> {
  readonly python: Pick<Python<BaseBridge>, 'ready' | 'call'>;
  /** What the project checks about one image before its analysis. Runs once Python is ready. */
  readonly preflight: (image: Result<P>) => Promise<ReadyPreflight<P> | FailedPreflight>;
  readonly dispatch: (event: RunEvent<P>) => void;
  /** The run as `dispatch` left it. */
  readonly run: () => Run<P>;
  readonly progress: (update: { readonly done: number; readonly total: number; readonly text: string }) => void;
  readonly signal: AbortSignal;
}

export interface ConversionDrive<S, P extends Shape = Shape> extends Drive<P> {
  readonly series: readonly S[];
  readonly label: (s: S) => string;
  /** The dcm2niix wasm, loaded once for the run. */
  readonly wasm: () => Promise<ArrayBuffer>;
  /** Convert one series; never throws (`runOne`). */
  readonly runOne: (s: S, wasm: ArrayBuffer, signal: AbortSignal) => Promise<Conversion>;
  readonly log: (line: string) => void;
}

/** Bind the page once. A phase uses the epoch captured before scheduling and its own cancellation signal. */
export const bindDrive = <P extends Shape>(inputs: Omit<Drive<P>, 'signal'>, currentEpoch: () => number) =>
  (epoch: number, signal: AbortSignal): Drive<P> => ({
    ...inputs,
    signal,
    dispatch: (event) => {
      if (epoch === currentEpoch()) inputs.dispatch(event);
    },
  });

const abortError = (): DOMException => new DOMException('Run cancelled', 'AbortError');
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** `promise`, or an AbortError as soon as `signal` aborts. */
export const unlessAborted = <T>(promise: Promise<T>, signal: AbortSignal): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    if (signal.aborted) return reject(abortError());
    const onAbort = (): void => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).then(
      () => signal.removeEventListener('abort', onAbort),
      () => signal.removeEventListener('abort', onAbort),
    );
  });

const convertAll = async <S, P extends Shape>(d: ConversionDrive<S, P>, converted?: (job: number) => void): Promise<void> => {
  const wasm = await unlessAborted(d.wasm(), d.signal);
  const pending = [...d.series.entries()].filter(([i]) => d.run().jobs[i]?.status === 'queued');
  for (const [index, [i, s]] of pending.entries()) {
    if (d.signal.aborted) return;
    d.progress({ done: index, total: pending.length, text: `Converting ${index + 1} / ${pending.length}: ${d.label(s)}` });
    d.dispatch({ type: 'convert', job: i });
    const conversion = await d.runOne(s, wasm, d.signal);
    for (const line of conversion.messages) d.log(`${d.label(s)}: ${line}`);
    d.dispatch({ type: 'converted', job: i, conversion });
    if (conversion.status === 'ok') converted?.(i);
  }
};

const name = async <P extends Shape>(d: Drive<P>, job?: number): Promise<void> => {
  if (d.signal.aborted) return;
  const input = namingInput(d.run(), job);
  if ('duplicate' in input) {
    d.dispatch({ type: 'naming-failed', job, reason: `Two series gave dcm2niix the same file name, ${input.duplicate}, so neither could be named.` });
    return;
  }
  if (input.files.size === 0) return;
  d.progress({ done: 0, total: 0, text: 'Waiting for analysis tools to name the converted files…' });
  try {
    await unlessAborted(d.python.ready, d.signal);
  } catch (e) {
    if (!d.signal.aborted) d.dispatch({ type: 'naming-failed', job, reason: `Python did not start: ${message(e)}` });
    return;
  }
  // names_json reads only the sidecars; every other file goes as empty bytes, which spares copying the NIfTIs.
  const files = new Map([...input.files].map(([n, f]) => [n, n.endsWith('.json') ? new Uint8Array(f.buf) : new Uint8Array(0)]));
  d.progress({ done: 0, total: 0, text: 'Naming the files…' });
  try {
    d.dispatch({ type: 'named', job, names: parseNames(await unlessAborted(d.python.call('names_json', [files]), d.signal)) });
  } catch (e) {
    if (!d.signal.aborted) d.dispatch({ type: 'naming-failed', job, reason: `The files could not be named: ${message(e)}` });
  }
};

/** The project's preflight, sequentially for every newly named/imported NIfTI. */
const preflightAll = async <P extends Shape>(d: Drive<P>, index?: number): Promise<void> => {
  const pending = d.run().jobs.flatMap((job, j) => (index === undefined || index === j) && job.status === 'converted'
    ? job.results.flatMap((r, i) => r.status === 'ready-to-analyze' && r.preflight.kind === 'pending' ? [{ key: { job: j, result: i }, result: r }] : [])
    : []);
  for (const [i, { key, result }] of pending.entries()) {
    if (d.signal.aborted) return;
    d.progress({ done: i, total: pending.length, text: `Checking protocol ${i + 1} / ${pending.length}: ${result.stem}` });
    d.dispatch({ type: 'preflight-start', at: key });
    try {
      const parsed = await unlessAborted(d.preflight(result), d.signal);
      if (parsed.kind === 'ready') d.dispatch({ type: 'preflight-ready', at: key, preflight: parsed });
      else d.dispatch({ type: 'preflight-failed', at: key, reason: parsed.reason, warnings: parsed.warnings });
    } catch (e) {
      if (d.signal.aborted) return;
      const reason = `Protocol check failed: ${message(e)}`;
      d.dispatch({ type: 'preflight-failed', at: key, reason });
      // A worker exception means its state is uncertain; stop without sending more work to it.
      throw e;
    }
  }
};

const analyzeAll = async <P extends Shape>(d: Drive<P>): Promise<void> => {
  for (let next = nextToAnalyze(d.run()); next && !d.signal.aborted; next = nextToAnalyze(d.run())) {
    const { key, result } = next;
    d.progress({ done: 0, total: 0, text: `Analyzing ${result.stem}…` });
    d.dispatch({ type: 'analyze', at: key });
    const finishing = (): void => d.progress({ done: 0, total: 0, text: `Cancelling: finishing ${result.stem}…` });
    d.signal.addEventListener('abort', finishing, { once: true });
    const { nifti, sidecar } = result.files;
    try {
      const text = await d.python.call('analyze_json', [new Uint8Array(nifti.buf), sidecar && new Uint8Array(sidecar.buf), result.stem]);
      d.dispatch({ type: 'analyzed', at: key, analysis: parseAnalysis(text, result.stem) });
    } catch (e) {
      d.dispatch({ type: 'analyze-failed', at: key, reason: `Python failed: ${message(e)}` });
    } finally {
      d.signal.removeEventListener('abort', finishing);
    }
    if (d.signal.aborted) d.progress({ done: 0, total: 0, text: `Cancelled; ${result.stem} finished.` });
  }
};

const driveSteps = async <P extends Shape>(d: Drive<P>, work: () => Promise<void>): Promise<void> => {
  // On Cancel, settle at once what can be settled; what is running reports as it finishes.
  const onAbort = (): void => d.dispatch({ type: 'stop', cause: { kind: 'cancelled' } });
  d.signal.addEventListener('abort', onAbort, { once: true });
  if (d.signal.aborted) onAbort();
  let cause: StopCause = { kind: 'cancelled' };
  try {
    await work();
  } catch (e) {
    if (d.signal.aborted && e instanceof DOMException && e.name === 'AbortError') return;
    cause = { kind: 'error', reason: `The run stopped: ${message(e)}` };
    throw e;
  } finally {
    d.signal.removeEventListener('abort', onAbort);
    // A series converted after Cancel, or everything after an unexpected error.
    if (isRunning(d.run())) d.dispatch({ type: 'stop', cause });
  }
};

export type ProcessingDrive<P extends Shape = Shape> = Drive<P> & {
  /** Whether an output that passed its preflight can go straight to analysis. The others wait for a manual choice. */
  readonly accept: (key: ResultKey, facts: P['facts']) => boolean;
  /** Analyze every output of a series. By default a series with several outputs waits for a manual choice. */
  readonly allOutputs?: boolean;
};

/** Both input formats use the same protocol and assignment checks before analysis. */
const processOutput = async <P extends Shape>(d: ProcessingDrive<P>, job: number): Promise<void> => {
  await preflightAll(d, job);
  const source = d.run().jobs[job];
  if (d.signal.aborted || source?.status !== 'converted' || (source.results.length !== 1 && !d.allOutputs)) return;
  for (const [index, result] of source.results.entries()) {
    const at = { job, result: index };
    if (result.status === 'ready-to-analyze' && result.preflight.kind === 'ready' && d.accept(at, result.preflight.facts))
      d.dispatch({ type: 'queue-analysis', at });
  }
  await analyzeAll(d);
};

export const driveNifti = <P extends Shape>(d: ProcessingDrive<P>): Promise<void> => driveSteps(d, async () => {
  d.progress({ done: 0, total: 0, text: 'Waiting for analysis tools to check protocols…' });
  await unlessAborted(d.python.ready, d.signal);
  for (const job of d.run().jobs.keys()) {
    if (d.signal.aborted) return;
    await processOutput(d, job);
  }
});

/** One serialized Python queue fed by the conversion worker. */
export const drivePipeline = <S, P extends Shape>(d: ConversionDrive<S, P> & ProcessingDrive<P>): Promise<void> => driveSteps(d, async () => {
  const process = async (job: number): Promise<void> => {
    await name(d, job);
    await processOutput(d, job);
  };

  let python = Promise.resolve();
  let failure: Error | undefined;
  try {
    await convertAll(d, (job) => {
      // Do not block conversion on Python startup or on an earlier analysis. Observe rejections immediately
      // even while the next conversion is running, then settle both workers before releasing the page.
      python = python.then(() => {
        if (!failure && !d.signal.aborted) return process(job);
      }).catch((e: unknown) => {
        failure = e instanceof Error ? e : new Error(message(e));
      });
    });
  } finally {
    await python;
  }
  if (failure) throw failure;
});

/** Convert every selected series and name its NIfTIs for review. */
export const driveConversion = <S, P extends Shape>(d: ConversionDrive<S, P>): Promise<void> => driveSteps(d, async () => {
  await convertAll(d);
  await name(d);
  await preflightAll(d);
});

/** Preflight newly imported NIfTIs before enabling analysis. */
export const drivePreflight = <P extends Shape>(d: Drive<P>): Promise<void> => driveSteps(d, async () => {
  d.progress({ done: 0, total: 0, text: 'Waiting for analysis tools to check protocols…' });
  await unlessAborted(d.python.ready, d.signal);
  await preflightAll(d);
});

/** Analyze only rows previously selected with `prepare-analysis`. */
export const driveAnalysis = <P extends Shape>(d: Drive<P>): Promise<void> => driveSteps(d, async () => {
  await analyzeAll(d);
});

/** Compatibility helper for existing non-UI callers: run conversion, select every result, then analyze. */
export const drive = async <S, P extends Shape>(d: ConversionDrive<S, P>): Promise<void> => {
  await driveConversion(d);
  if (!d.signal.aborted) {
    const selected = d.run().jobs.flatMap((job, j) => job.status === 'converted' ? job.results.flatMap((r, i) => r.status === 'ready-to-analyze' ? [{ job: j, result: i }] : []) : []);
    d.dispatch({ type: 'prepare-analysis', selected });
    await driveAnalysis(d);
  }
};
