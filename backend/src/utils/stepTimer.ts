/**
 * Milliseconds per named step of one request, for a timing log line (no personal data goes in a step name).
 * `mark(name)` closes the step that ran since the previous mark; `wrap(name, p)` times a promise that runs
 * alongside others (its own start to its own end).
 */
export interface StepTimer {
  mark(step: string): void;
  wrap<T>(step: string, p: Promise<T>): Promise<T>;
  /** The steps so far and the total since the timer started. */
  read(): { steps: Record<string, number>; totalMs: number };
}

export function stepTimer(now: () => number = Date.now): StepTimer {
  const began = now();
  let last = began;
  const steps: Record<string, number> = {};
  return {
    mark(step) {
      const t = now();
      steps[step] = t - last;
      last = t;
    },
    wrap(step, p) {
      const t0 = now();
      const done = () => { steps[step] = now() - t0; };
      return p.then((v) => { done(); return v; }, (e: unknown) => { done(); throw e; });
    },
    read: () => ({ steps: { ...steps }, totalMs: now() - began }),
  };
}
