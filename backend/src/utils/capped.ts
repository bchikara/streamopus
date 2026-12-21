/** Rejects when `work` has not settled within `ms` (the work itself keeps running). */
export function capped<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} took longer than ${ms} ms`)), ms); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** How long one LiveKit Egress stop may take when a show or take ends. */
export const EGRESS_STOP_MS = 3000;
