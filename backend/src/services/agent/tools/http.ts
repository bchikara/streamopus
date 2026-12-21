import type { ApiAnswer } from '../internalApi';
import type { JsonSchema } from '../../llm/types';
import type { ToolContext } from './types';

/**
 * Calls one internal route for a tool and turns a refusal into a short,
 * helpful line the model can act on (or pass to the person). The route's own
 * message is Cue's wording; it is cut short and never logged.
 */

const short = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 200) : '');

export function refusal(a: ApiAnswer): string {
  const msg = short(a.body.message);
  const code = short(a.body.code);
  if (a.status === 401) return 'The person\'s sign-in ended. Stop and ask them to sign in again.';
  if (a.status === 402) return `The person's plan does not allow this${code ? ` (${code})` : ''}. ${msg} Stop and tell them; do not retry.`;
  if (a.status === 403) return `Not allowed: ${msg || 'the person cannot do this here.'} Do not retry.`;
  if (a.status === 404) return `Not found: ${msg || 'check the id with a list tool.'}`;
  if (a.status === 409) return `Cannot do this now: ${msg || 'the item is in a state that does not allow it.'}`;
  if (a.status === 429) return 'Cue is rate limiting this. Wait and do something else, or stop and tell the person.';
  if (a.status === 503) return `Not set up on Cue yet: ${msg || 'this feature is coming soon.'} Tell the person.`;
  if (a.status >= 500) return 'Cue had a problem with this. Try once more later or tell the person.';
  return `Refused: ${msg || `status ${a.status}`}.`;
}

export async function ask(ctx: ToolContext, method: 'GET' | 'POST', path: string, o: { query?: Record<string, string>; body?: unknown; idempotencyKey?: string } = {}): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; error: string }> {
  const a = await ctx.api.call(method, path, { ...o, signal: ctx.signal });
  if (a.status >= 200 && a.status < 300) return { ok: true, body: a.body };
  return { ok: false, error: refusal(a) };
}

/** A Mongo id the model passed: checked before any call, so a guessed or mangled id gets a clear answer. */
export const isId = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{24}$/.test(v);

export const str = (v: unknown): string => (typeof v === 'string' ? v : '');
export const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
/** An id however a route gives it: a plain id, or an object (populated or a view) carrying `id` or `_id`. */
export function idOf(v: unknown): string {
  if (typeof v === 'string') return v;
  if (!v || typeof v !== 'object') return '';
  const o = v as { id?: unknown; _id?: unknown };
  return str(o.id) || (o._id !== undefined && o._id !== null ? String(o._id) : '');
}

/** A time as an ISO string or null (a route may send a string, a number or a Date-like value). */
export function isoOf(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  const d = new Date(v instanceof Date || typeof v === 'string' || typeof v === 'number' ? v : String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** A clip as a Publisher draft carries it: an object with id/title/score, or only its id. */
export function draftClip(d: Record<string, unknown>): { id: string; score: number; title: string } {
  const c = d.clip ?? d.clipId;
  const o = c && typeof c === 'object' ? c as Record<string, unknown> : {};
  return { id: idOf(c), score: num(o.score ?? d.score), title: str(o.title) || str(d.clipTitle) };
}

/** JSON for an untrusted block that never throws (a cycle or a BigInt gives ""). */
export function jsonText(v: unknown): string {
  try { return JSON.stringify(v ?? {}) ?? ''; } catch { return ''; }
}

export const list = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : []);

/** A strict tool schema: every field required, nothing extra (strict tool use). */
export function schema(properties: Record<string, JsonSchema>): JsonSchema {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}
