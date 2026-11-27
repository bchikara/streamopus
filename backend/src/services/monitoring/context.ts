import { AsyncLocalStorage } from 'async_hooks';

/**
 * Who an error belongs to, carried through async work without passing it by
 * hand: a queue job, a socket event or a timed sweep runs inside
 * `runInContext`, its steps add breadcrumbs with `step()`, and any error
 * reported meanwhile (logger.error or a thrown job) carries those tags and
 * steps. Kept here, not in Sentry's own scope, so it works and is checked
 * the same with monitoring off.
 */

export interface Crumb { at: number; message: string; data?: Record<string, unknown> }
export interface MonitorContext { tags: Record<string, string>; crumbs: Crumb[] }

const MAX_CRUMBS = 40;
const store = new AsyncLocalStorage<MonitorContext>();

export function runInContext<R>(tags: Record<string, string | undefined>, fn: () => R): R {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(tags)) if (v !== undefined && v !== '') clean[k] = v;
  return store.run({ tags: clean, crumbs: [] }, fn);
}

export const currentContext = (): MonitorContext | undefined => store.getStore();

/** A breadcrumb for the job or event in progress (no-op outside one). Keep data free of names and addresses. */
export function step(message: string, data?: Record<string, unknown>): void {
  const ctx = store.getStore();
  if (!ctx) return;
  ctx.crumbs.push({ at: Date.now(), message, data });
  if (ctx.crumbs.length > MAX_CRUMBS) ctx.crumbs.shift();
}

/** Adds or replaces a tag on the context in progress (a job learns its session id part way). */
export function tag(key: string, value: string | undefined): void {
  const ctx = store.getStore();
  if (ctx && value) ctx.tags[key] = value;
}
