import type { Job, Result, Shape } from './run';

export type JobStage = 'Queued' | 'Converting' | 'Converted' | 'Needs review' | 'Processing' | 'Error' | 'Cancelled' | 'Complete';

/** A cancelled protocol check keeps its review row, while cancelled naming or analysis settles the result. */
export const resultStatus = <P extends Shape>(r: Result<P>): Result['status'] | 'cancelled' => {
  if (r.status === 'failed') return r.cause.kind === 'cancelled' ? 'cancelled' : 'failed';
  return r.preflight.kind === 'cancelled' ? 'cancelled' : r.status;
};

/** One row per logical series. Execution errors come before completion. */
export const jobStage = <P extends Shape>(job: Job<P>): JobStage => {
  switch (job.status) {
    case 'queued': return 'Queued';
    case 'converting': return 'Converting';
    case 'cancelled': return 'Cancelled';
    case 'failed': return 'Error';
  }
  const { results } = job;
  if (results.some((r) => r.status === 'waiting-for-python' || r.status === 'analyzing'))
    return 'Processing';
  if (results.some((r) => r.status === 'naming')) return 'Converted';
  if (results.some((r) => r.preflight.kind === 'running')) return 'Processing';
  if (!results.length || results.some((r) => resultStatus(r) === 'failed' || r.preflight.kind === 'failure'))
    return 'Error';
  if (results.some((r) => resultStatus(r) === 'cancelled')) return 'Cancelled';
  if (results.some((r) => r.status === 'ready-to-analyze' && r.preflight.kind === 'ready'))
    return 'Needs review';
  if (!results.some((r) => r.status === 'done')) return 'Converted';
  return 'Complete';
};
