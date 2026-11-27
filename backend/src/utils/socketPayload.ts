/**
 * One small shape-and-size check for every socket event (security review
 * 2026-11-25, "socket handler audit"). Each event has a rule in
 * socket/eventRules.ts; the socket middleware (socket/payloadGuard.ts) drops
 * a packet that breaks it before any handler runs, so a handler never sees a
 * missing payload, a non-string session id or a megabyte of nested junk.
 *
 * Field rules are short strings: `kind`, `kind?` (may be missing or null) and
 * `kind:N` for a length cap. Kinds: id (24-hex ObjectId; '' counts as missing
 * when optional), str, num (finite), bool, obj (plain object), arr. Fields a
 * rule does not name are not type-checked, only counted in the size cap.
 */

export interface EventRule {
  /** The event carries one bare value instead of an object (e.g. 'leave-studio', sessionId). */
  arg?: string;
  /** The object payload may be left out entirely. */
  optional?: boolean;
  fields?: Record<string, string>;
  /** Approximate size cap of the whole payload, in characters. Default DEFAULT_MAX_BYTES. */
  maxBytes?: number;
}

export type Verdict = { ok: true } | { ok: false; reason: string };

export const DEFAULT_MAX_BYTES = 8 * 1024;
const MAX_DEPTH = 12;
const DEFAULT_STR = 1000;
const DEFAULT_ARR = 1000;
const OBJECT_ID = /^[0-9a-f]{24}$/i;
const RULE = /^(id|str|num|bool|obj|arr)(\?)?(?::(\d+))?$/;

export const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Does a value pass one field rule? An unknown rule never passes (a typo must not open a hole). */
export function fieldOk(rule: string, v: unknown): boolean {
  const m = RULE.exec(rule);
  if (!m) return false;
  const [, kind, opt, n] = m;
  const missing = v === undefined || v === null || (kind === 'id' && v === '');
  if (missing) return Boolean(opt);
  switch (kind) {
    case 'id': return typeof v === 'string' && OBJECT_ID.test(v);
    case 'str': return typeof v === 'string' && v.length <= Number(n ?? DEFAULT_STR);
    case 'num': return typeof v === 'number' && Number.isFinite(v);
    case 'bool': return typeof v === 'boolean';
    case 'obj': return isPlainObject(v);
    case 'arr': return Array.isArray(v) && v.length <= Number(n ?? DEFAULT_ARR);
    default: return false;
  }
}

/**
 * Is the value no bigger than `max` characters, counted roughly as JSON?
 * Walks with a running budget and stops at the first overflow, so a huge
 * payload costs no more than the cap to refuse. Too deep counts as too big.
 */
export function withinSize(value: unknown, max: number): boolean {
  let budget = max;
  const stack: Array<{ v: unknown; depth: number }> = [{ v: value, depth: 0 }];
  while (stack.length) {
    const { v, depth } = stack.pop() as { v: unknown; depth: number };
    if (depth > MAX_DEPTH) return false;
    if (typeof v === 'string') budget -= v.length + 2;
    else if (typeof v === 'number' || typeof v === 'boolean' || v === null || v === undefined) budget -= 8;
    else if (Array.isArray(v)) {
      budget -= 2 + v.length;
      if (budget < 0) return false;
      for (const item of v) stack.push({ v: item, depth: depth + 1 });
    } else if (typeof v === 'object') {
      const entries = Object.entries(v as Record<string, unknown>);
      budget -= 2;
      for (const [k, item] of entries) {
        budget -= k.length + 4;
        if (budget < 0) return false;
        stack.push({ v: item, depth: depth + 1 });
      }
    } else return false;
    if (budget < 0) return false;
  }
  return true;
}

/** The event's arguments without a trailing acknowledgement callback. */
export function payloadArgs(args: unknown[]): unknown[] {
  return args.length && typeof args[args.length - 1] === 'function' ? args.slice(0, -1) : args;
}

export function checkPayload(rule: EventRule, rawArgs: unknown[]): Verdict {
  const args = payloadArgs(rawArgs);
  const max = rule.maxBytes ?? DEFAULT_MAX_BYTES;
  if (!withinSize(args, max)) return { ok: false, reason: 'too-big' };
  const payload = args[0];
  if (rule.arg) return fieldOk(rule.arg, payload) ? { ok: true } : { ok: false, reason: 'bad-arg' };
  if (payload === undefined || payload === null) return rule.optional ? { ok: true } : { ok: false, reason: 'missing' };
  if (!isPlainObject(payload)) return { ok: false, reason: 'not-object' };
  for (const [name, fieldRule] of Object.entries(rule.fields ?? {})) {
    if (!fieldOk(fieldRule, payload[name])) return { ok: false, reason: `bad-${name}` };
  }
  return { ok: true };
}
