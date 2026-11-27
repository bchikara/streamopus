import { currentContext, type Crumb } from './context';

/**
 * One place errors leave the process. The sink is Sentry when SENTRY_DSN is
 * set (services/monitoring/index.ts) and nothing otherwise; checks install a
 * fake. Every report carries the current context's tags and steps.
 *
 * A job that throws is reported once by its wrapper (with its tags); the
 * queue's own `failed` handler then logs the same error with logger.error,
 * which would report it a second time without tags. `alreadyReported` drops
 * that echo: same message within a few seconds.
 */

export interface Report {
  error: Error | null;
  message: string;
  tags: Record<string, string>;
  crumbs: Crumb[];
  extra?: Record<string, unknown>;
}
export type Sink = (r: Report) => void;

let sink: Sink | null = null;
export function setSink(s: Sink | null): void { sink = s; }

const ECHO_MS = 10_000;
const recent = new Map<string, number>();

function remember(message: string, now: number): void {
  recent.set(message, now);
  if (recent.size > 200) for (const [k, at] of recent) if (now - at > ECHO_MS) recent.delete(k);
}

export function alreadyReported(message: string | undefined, now = Date.now()): boolean {
  if (!message) return false;
  const at = recent.get(message);
  return at !== undefined && now - at < ECHO_MS;
}

/** Report an error with the current context plus any extra tags. Never throws. */
export function reportError(error: unknown, extraTags: Record<string, string | undefined> = {}, extra?: Record<string, unknown>): void {
  const err = error instanceof Error ? error : null;
  const message = err ? err.message : String(error);
  const ctx = currentContext();
  const tags: Record<string, string> = { ...(ctx?.tags ?? {}) };
  for (const [k, v] of Object.entries(extraTags)) if (v) tags[k] = v;
  remember(message, Date.now());
  try { sink?.({ error: err, message, tags, crumbs: ctx ? [...ctx.crumbs] : [], extra }); } catch { /* reporting never breaks the caller */ }
}

/** What logger.error calls: skipped when the same error was just reported with its tags. */
export function reportLogged(message: string, meta?: Error | Record<string, unknown>): void {
  const errMessage = meta instanceof Error ? meta.message : typeof meta?.error === 'string' ? meta.error : undefined;
  if (alreadyReported(errMessage)) return;
  if (errMessage) remember(errMessage, Date.now());
  const ctx = currentContext();
  const error = meta instanceof Error ? meta : null;
  try {
    sink?.({ error, message, tags: { ...(ctx?.tags ?? {}) }, crumbs: ctx ? [...ctx.crumbs] : [], extra: meta instanceof Error ? { message } : meta });
  } catch { /* reporting never breaks the caller */ }
}
