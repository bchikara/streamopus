import crypto from 'node:crypto';
import net from 'node:net';
import mongoose from 'mongoose';
import { ReviewPresence } from '../../models/ReviewPresence';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import { redisWindowHit } from '../../middleware/rateLimitStore';
import { memoryHits, type HitStore } from '../socketRateLimit';

/**
 * Which anonymous review-page viewers are stored (security review
 * 2026-12-19; services/review/reviewPresence.ts). A signed-out visitor's key
 * is whatever the browser sends, so a new anonymous key must earn its row:
 * - at most NEW_PER_MIN new anonymous keys a minute per network per link,
 *   and NEW_PER_LINK_MIN per link (Redis windows, memory when Redis is down);
 * - visitors are grouped by network (IPv4 /24, IPv6 /64: one person easily
 *   holds a whole /64), stored only as an HMAC of link + group; a group keeps
 *   at most MAX_PER_GROUP rows, its own oldest goes first;
 * - a link keeps at most MAX_ANON live anonymous rows; making room never
 *   takes an ESTABLISHED row (seen on two beats or more) of another group,
 *   and prefers the groups holding the most rows; when nothing may go, the
 *   newcomer is turned away (the page still gets 204);
 * - after storing, both caps are trimmed again (count, then delete the
 *   excess, established rows kept first, then the newest), so concurrent
 *   new keys settle back under the caps.
 * Signed-in viewers never pass through here.
 */

export const MAX_ANON = 50;
export const MAX_PER_GROUP = 3;
/** New anonymous keys a minute per network per link, and per link overall. */
export const NEW_PER_MIN = 20;
export const NEW_PER_LINK_MIN = 120;
/** A viewer counts as here this long after their last beat (the page beats every 20 s). */
export const HERE_MS = 50_000;

/** The network a visitor is in: IPv4 /24, IPv6 /64 (IPv4-mapped IPv6 as IPv4). */
export function ipGroup(ip: string): string {
  const v4 = /^(?:::ffff:)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}$/i.exec(ip.trim());
  if (v4) return `${v4[1]}.${v4[2]}.${v4[3]}.0/24`;
  const bare = ip.trim().split('%')[0];
  if (net.isIPv6(bare)) {
    const [head, tail] = bare.toLowerCase().split('::');
    const parts = (s: string | undefined) => (s ? s.split(':').flatMap((p) => (p.includes('.') ? ['0', '0'] : [p])) : []);
    const h = parts(head), t = tail === undefined ? [] : parts(tail);
    const full = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
    return `${full.slice(0, 4).map((p) => parseInt(p || '0', 16).toString(16)).join(':')}::/64`;
  }
  return 'unknown';
}

/** The group as stored: an HMAC per link, so it cannot be read back or matched across links. */
export const groupHashOf = (shareId: string, ip: string): string =>
  crypto.createHmac('sha256', env.JWT_SECRET).update(`review-presence:${shareId}:${ipGroup(ip)}`).digest('hex').slice(0, 32);

const fallback = memoryHits();
const redisHits: HitStore = async (key, windowMs) => {
  try { return await redisWindowHit(key, windowMs); } catch (error) {
    logger.debug('review presence limit: Redis unavailable, counting in memory', { error: (error as Error).message });
    return fallback(key, windowMs);
  }
};
let hits: HitStore = redisHits;
/** Checks swap in a memory store; never called by the app. */
export function setNewKeyHitsForChecks(next: HitStore | null): void { hits = next ?? redisHits; }

type Lean = { _id: mongoose.Types.ObjectId; key: string; ipHash?: string; beats?: number; seenAt: Date };
const established = (r: Lean) => (r.beats ?? 1) >= 2;
/** Who stays first: established rows, then the newest. */
const keepFirst = (a: Lean, b: Lean) => Number(established(b)) - Number(established(a)) || b.seenAt.getTime() - a.seenAt.getTime() || String(b._id).localeCompare(String(a._id));
const liveSince = () => new Date(Date.now() - HERE_MS);
const anonRows = (where: Record<string, unknown>) => ReviewPresence.find({ ...where, signedIn: false }).select('_id key ipHash beats seenAt').lean<Lean[]>();

async function drop(rows: Lean[]): Promise<string[]> {
  if (rows.length) await ReviewPresence.deleteMany({ _id: { $in: rows.map((r) => r._id) } });
  return rows.map((r) => r.key);
}

/** Count, then delete the excess past `cap` (established first, then newest kept). */
async function trim(where: Record<string, unknown>, cap: number): Promise<string[]> {
  const rows = await anonRows(where);
  return rows.length > cap ? drop(rows.sort(keepFirst).slice(cap)) : [];
}

/** Room for one more row of `group`: the keys pushed out, or null when nothing may go. */
async function makeRoom(shareId: mongoose.Types.ObjectId, group: string): Promise<string[] | null> {
  const own = await trim({ shareId, ipHash: group }, MAX_PER_GROUP - 1);
  const live = await anonRows({ shareId, seenAt: { $gt: liveSince() } });
  const need = live.length - MAX_ANON + 1;
  if (need <= 0) return own;
  const size = new Map<string, number>();
  for (const r of live) size.set(r.ipHash ?? '', (size.get(r.ipHash ?? '') ?? 0) + 1);
  const may = live.filter((r) => r.ipHash === group || !established(r))
    .sort((a, b) => (size.get(b.ipHash ?? '') ?? 0) - (size.get(a.ipHash ?? '') ?? 0) || a.seenAt.getTime() - b.seenAt.getTime());
  if (may.length < need) return null;
  return [...own, ...(await drop(may.slice(0, need)))];
}

/** A new anonymous key: stored or turned away, and the keys pushed out (editors are told they left). */
export async function admitAnon(shareId: mongoose.Types.ObjectId, raw: string, ip: string, set: Record<string, unknown>): Promise<{ stored: boolean; evicted: string[] }> {
  const group = groupHashOf(String(shareId), ip);
  // Per network first, so one network cannot spend everyone's budget; then a higher cap for the whole link.
  if ((await hits(`rl:review-new:${String(shareId)}:${group}`, 60_000)).count > NEW_PER_MIN) return { stored: false, evicted: [] };
  if ((await hits(`rl:review-new:${String(shareId)}`, 60_000)).count > NEW_PER_LINK_MIN) return { stored: false, evicted: [] };
  const room = await makeRoom(shareId, group);
  if (!room) return { stored: false, evicted: [] };
  await ReviewPresence.updateOne({ shareId, key: raw }, { $set: { ...set, ipHash: group }, $setOnInsert: { beats: 1 } }, { upsert: true });
  const trimmed = [...(await trim({ shareId, ipHash: group }, MAX_PER_GROUP)), ...(await trim({ shareId, seenAt: { $gt: liveSince() } }, MAX_ANON))];
  return { stored: !trimmed.includes(raw), evicted: [...room, ...trimmed.filter((k) => k !== raw)] };
}
