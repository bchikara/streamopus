import { AsyncLocalStorage } from 'async_hooks';
import type { Job } from 'bull';

/**
 * One run (attempt) of a Bull job that has a time limit, stopped for real
 * when it passes that limit.
 *
 * Bull's own `timeout` only rejects the job's promise: the handler keeps
 * running in the background while Bull schedules the retry. That leftover run
 * then raced the retry: when it failed later it read `job.attemptsMade` (which
 * Bull had already raised on the same object), took itself for the last
 * attempt and marked the item failed while the retry was still working, or
 * after the retry had succeeded.
 *
 * Here every run gets an AbortController that fires at the job's `timeout`:
 * - the run's promise rejects at once (as Bull's timeout does);
 * - ffmpeg, ffprobe and R2 downloads started inside the run see the signal
 *   through `attemptSignal()` (carried by AsyncLocalStorage, so no signature
 *   changes all the way down) and are killed or cancelled;
 * - `number` and `final` are read once at the start, never from the job
 *   object later;
 * - `token` is unique per run, for writes made conditional on the run still
 *   being the current one (a field on the row set when the run starts), and
 *   `current()` is false once the run has timed out.
 *
 * Checked by queues/__checks__/clip-render-timeout-db.check.ts.
 */

export class AttemptTimedOutError extends Error {
  constructor(ms: number) {
    super(`timed out after ${Math.round(ms / 1000)}s`);
    this.name = 'AttemptTimedOutError';
  }
}

export interface JobAttempt {
  /** 1 for the first run. */
  number: number;
  /** No retry follows this run when it fails. */
  final: boolean;
  /** `<job id>:<number>`: what a row records as the run allowed to write to it. */
  token: string;
  /** Aborted when the run passed its time limit. */
  signal: AbortSignal;
  /** False once the run has timed out: it may not write anything any more. */
  current(): boolean;
  /** Runs the work inside this attempt: rejects at the time limit and aborts what the work started. */
  run<R>(fn: () => Promise<R>): Promise<R>;
}

const store = new AsyncLocalStorage<AbortSignal>();

/** The signal of the job run in progress, if any (undefined outside one). */
export const attemptSignal = (): AbortSignal | undefined => store.getStore();

/** Spawn / execFile options that kill the child when the run in progress times out. */
export function attemptKillOptions(): { signal?: AbortSignal; killSignal?: NodeJS.Signals } {
  const signal = store.getStore();
  return signal ? { signal, killSignal: 'SIGKILL' } : {};
}

/** Throws the abort reason when the run in progress has timed out. */
export function throwIfAttemptAborted(): void {
  const signal = store.getStore();
  if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new AttemptTimedOutError(0);
}

export function startAttempt<T>(job: Pick<Job<T>, 'id' | 'attemptsMade' | 'opts'>): JobAttempt {
  const number = job.attemptsMade + 1;
  const controller = new AbortController();
  const limit = job.opts.timeout;
  return {
    number,
    final: number >= (job.opts.attempts ?? 1),
    token: `${String(job.id)}:${number}`,
    signal: controller.signal,
    current: () => !controller.signal.aborted,
    run: <R>(fn: () => Promise<R>) => new Promise<R>((resolve, reject) => {
      const timer = limit && limit > 0 ? setTimeout(() => {
        const error = new AttemptTimedOutError(limit);
        controller.abort(error);
        reject(error);
      }, limit) : null;
      store.run(controller.signal, fn).then(resolve, reject).finally(() => { if (timer) clearTimeout(timer); });
    }),
  };
}
