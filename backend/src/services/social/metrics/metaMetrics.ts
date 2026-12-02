import type { MetricValues } from '../../../models/PostMetrics';
import { GRAPH, graph, usageFromHeaders } from '../metaGraph';
import { asNumber, asRecord, isSocialError, SocialError } from '../types';
import type { FetchContext, FetchResult } from './types';

/**
 * Shared Graph reading for Instagram and Facebook results.
 *
 * Many ids are read in one call (`GET /?ids=a,b&fields=...`, at most 50).
 * Meta refuses such a call outright when one id no longer exists (code 100),
 * so then each id is read on its own and a missing one is reported gone.
 * After every call the usage headers (X-Business-Use-Case-Usage per Page or
 * Instagram account, X-App-Usage per app) are read: past USAGE_STOP percent
 * the rest waits until Meta says access is back, so Cue never runs an
 * account into Meta's throttle. A throttle answer itself is a quota wait
 * (metaGraph.ts metaFailure).
 */

export const META_BATCH = 50;
export const USAGE_STOP = 80;
const MIN_WAIT_MIN = 15;
const DEFAULT_WAIT_MIN = 60;

export type Node = Record<string, unknown>;

/** A Graph insights edge ({data: [{name, values: [{value}]}]}) as name -> value (number or object). */
export function insightValues(edge: unknown): Map<string, unknown> {
  const out = new Map<string, unknown>();
  const data = asRecord(edge).data;
  for (const raw of Array.isArray(data) ? data : []) {
    const m = asRecord(raw);
    const name = typeof m.name === 'string' ? m.name : '';
    const values = Array.isArray(m.values) ? m.values : [];
    const v = values.length ? asRecord(values[values.length - 1]).value : asRecord(m.total_value).value;
    if (name && v !== undefined && v !== null) out.set(name, v);
  }
  return out;
}

/** A count Meta gave (never negative, never made up). */
export const metaCount = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);

/** A summary edge's total ({summary: {total_count}}), when Meta gave one. */
export const summaryCount = (edge: unknown): number | undefined => {
  const s = asRecord(asRecord(edge).summary);
  return s.total_count === undefined ? undefined : metaCount(asNumber(s.total_count));
};

const isMissing = (e: unknown): boolean => isSocialError(e) && /^100(\/|$)/.test(e.reason);

interface Read { nodes: Map<string, Node>; gone: string[]; usage: number; regainMin: number }

async function readOne(ctx: FetchContext, id: string, fields: string): Promise<{ node?: Node; usage: number; regainMin: number }> {
  try {
    const r = await graph(ctx.http, `${GRAPH}/${encodeURIComponent(id)}?fields=${encodeURIComponent(fields)}`, { token: ctx.token });
    const u = usageFromHeaders(r.headers);
    return { node: r.body, usage: u.percent, regainMin: u.regainMin };
  } catch (error) {
    if (isMissing(error)) return { usage: 0, regainMin: 0 };
    throw error;
  }
}

/** Fields for up to 50 ids; ids Meta no longer has are listed in `gone`. */
export async function metaReadMany(ctx: FetchContext, ids: string[], fields: string): Promise<Read> {
  const nodes = new Map<string, Node>();
  try {
    const r = await graph(ctx.http, `${GRAPH}/?ids=${ids.map(encodeURIComponent).join(',')}&fields=${encodeURIComponent(fields)}`, { token: ctx.token });
    for (const id of ids) if (r.body[id] !== undefined) nodes.set(id, asRecord(r.body[id]));
    const u = usageFromHeaders(r.headers);
    return { nodes, gone: ids.filter((id) => !nodes.has(id)), usage: u.percent, regainMin: u.regainMin };
  } catch (error) {
    if (!isMissing(error) || ids.length === 1) {
      if (isMissing(error)) return { nodes, gone: ids, usage: 0, regainMin: 0 };
      throw error;
    }
  }
  const gone: string[] = [];
  let usage = 0;
  let regainMin = 0;
  for (const id of ids) {
    const one = await readOne(ctx, id, fields);
    usage = Math.max(usage, one.usage);
    regainMin = Math.max(regainMin, one.regainMin);
    if (one.node) nodes.set(id, one.node); else gone.push(id);
  }
  return { nodes, gone, usage, regainMin };
}

/**
 * Reads every id in batches of 50, turning each node into values with
 * `parse`; stops early (the rest in `later`) when Meta's usage passes
 * USAGE_STOP. `fieldsFor(analytics)` picks the fields; a permission refusal
 * on the insights (the person did not grant them, or the app is not
 * reviewed) falls back to the basic fields, like YouTube's analytics.
 */
export async function metaFetch(
  ctx: FetchContext, ids: string[], fieldsFor: (analytics: boolean) => string, parse: (node: Node, analytics: boolean) => MetricValues, name: string,
): Promise<FetchResult> {
  const out: FetchResult = { values: new Map(), gone: [] };
  let analytics = ctx.analytics;
  for (let i = 0; i < ids.length; i += META_BATCH) {
    const batch = ids.slice(i, i + META_BATCH);
    let read: Read;
    try {
      read = await metaReadMany(ctx, batch, fieldsFor(analytics));
    } catch (error) {
      if (!(analytics && isSocialError(error) && error.kind === 'reconnect')) throw error;
      analytics = false;
      read = await metaReadMany(ctx, batch, fieldsFor(false));
    }
    for (const [id, node] of read.nodes) out.values.set(id, parse(node, analytics));
    out.gone.push(...read.gone);
    const rest = ids.slice(i + META_BATCH);
    if (rest.length && read.usage >= USAGE_STOP) {
      const wait = Math.max(MIN_WAIT_MIN, read.regainMin || DEFAULT_WAIT_MIN);
      out.later = { ids: rest, at: new Date(ctx.now + wait * 60_000), message: `${name} asked Cue to slow down; the rest are read a little later.` };
      break;
    }
  }
  return out;
}

/** A Meta refusal in results words (metaFailure speaks of posting). */
export function metaResultsError(error: unknown, name: string): unknown {
  if (isSocialError(error) && error.kind === 'reconnect') {
    return new SocialError('reconnect', `Cue no longer has access to read this ${name} account. Reconnect it in Settings > Publishing accounts.`, error.status, error.reason);
  }
  return error;
}
