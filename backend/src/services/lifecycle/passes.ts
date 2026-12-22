import mongoose from 'mongoose';
import { WITH_TRASHED } from '../../models/trash';
import { Clip } from '../../models/Clip';
import { LifecycleSend } from '../../models/LifecycleSend';
import Session from '../../models/Session';
import { SocialPost } from '../../models/SocialPost';
import User from '../../models/User';
import { Usage } from '../../models/Usage';
import { appBase } from '../email/links';
import { sendEmail } from '../emailService';
import { loadFacts } from '../onboarding/onboardingFacts';
import { period, planFor, storageBytes } from '../usage';
import { lifecycleLinksFor, lifecycleMail, type LifecycleData } from './lifecycleEmails';
import {
  activationDue, digestDue, lastWeek, TOPIC_OF, usageDue, winbackDue, WINDOWS,
  type DigestNumbers, type Due, type Meter, type Person,
} from './lifecycleRules';
import { sendOnce, tally, type PassResult } from './send';

/**
 * The lifecycle passes the hourly scheduler runs (queues/lifecycleQueue.ts):
 * each reads the few accounts it could concern, asks the pure rules what is
 * due, and sends each due email once. A pass handles at most BATCH accounts;
 * the rest wait for the next hour.
 */

const BATCH = 500;

interface UserRow {
  _id: mongoose.Types.ObjectId; email: string; name?: string; provider?: string; emailVerified?: boolean; createdAt: Date;
  lastActiveAt?: Date; notificationPrefs?: { lifecycleOff?: string[] };
}

const FIELDS = 'email name provider emailVerified createdAt lastActiveAt notificationPrefs.lifecycleOff';

export const personOf = (u: UserRow): Person => ({
  createdAt: u.createdAt,
  canMail: u.provider !== 'guest' && (u.provider !== 'local' || u.emailVerified === true),
  topicsOff: u.notificationPrefs?.lifecycleOff ?? [],
});

async function deliver(u: UserRow, due: Due, data: LifecycleData): Promise<'sent' | 'already' | 'suppressed' | 'failed'> {
  const userId = String(u._id);
  return sendOnce(userId, `lifecycle_${due.kind}`, due.key, () => sendEmail({
    kind: `lifecycle_${due.kind}`, to: u.email, ...lifecycleMail(data, u.name, lifecycleLinksFor(appBase())),
    unsubscribe: { t: 'lifecycle', userId, topic: TOPIC_OF[due.kind] },
  }));
}

/** Kinds already sent to these accounts, as "userId kind key", so the passes skip them without reading more. */
async function sentSet(ids: mongoose.Types.ObjectId[], kinds: string[]): Promise<Set<string>> {
  const rows = await LifecycleSend.find({ userId: { $in: ids }, kind: { $in: kinds } }).select('userId kind key').lean<Array<{ userId: mongoose.Types.ObjectId; kind: string; key: string }>>();
  return new Set(rows.map((r) => `${r.userId} ${r.kind} ${r.key}`));
}

const ACTIVATION = ['welcome', 'first_show', 'first_clips', 'invite_guest'].map((k) => `lifecycle_${k}`);

async function activationFacts(userId: mongoose.Types.ObjectId) {
  const [{ facts }, session, clip] = await Promise.all([
    loadFacts(String(userId)),
    Session.exists({ userId }).setOptions(WITH_TRASHED),
    Clip.findOne({ userId }).sort({ createdAt: 1 }).select('createdAt').lean<{ createdAt?: Date }>(),
  ]);
  return { take: facts.take, session: Boolean(session), firstClipAt: clip?.createdAt, guest: facts.guest };
}

/** Welcome, first show, first clips, invite a guest: accounts made in the last 60 days. */
export async function activationPass(now = new Date()): Promise<PassResult> {
  const r: PassResult = { sent: 0, failed: 0 };
  const users = await User.find({ createdAt: { $gte: new Date(now.getTime() - WINDOWS.firstClipsMaxAge) }, provider: { $ne: 'guest' } })
    .sort({ createdAt: -1 }).limit(BATCH).select(FIELDS).lean<UserRow[]>();
  const done = await sentSet(users.map((u) => u._id), ACTIVATION);
  for (const u of users) {
    if (ACTIVATION.every((k) => done.has(`${u._id} ${k} once`))) continue;
    const p = personOf(u);
    if (!p.canMail) continue;
    const due = activationDue(p, await activationFacts(u._id), now).filter((d) => !done.has(`${u._id} lifecycle_${d.kind} ${d.key}`));
    for (const d of due) tally(r, await deliver(u, d, { kind: d.kind as 'welcome' }));
  }
  return r;
}

const nextMonthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
  .toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });

/** 80% and 100% of a plan limit this month (AI hours, streaming, storage), for accounts that used something this month. */
export async function usagePass(now = new Date()): Promise<PassResult> {
  const r: PassResult = { sent: 0, failed: 0 };
  const key = period(now);
  const rows = await Usage.find({ period: key, $or: [{ aiSeconds: { $gt: 0 } }, { streamSeconds: { $gt: 0 } }] }).limit(BATCH)
    .select('userId aiSeconds streamSeconds').lean<Array<{ userId: mongoose.Types.ObjectId; aiSeconds?: number; streamSeconds?: number }>>();
  const done = await sentSet(rows.map((x) => x.userId), ['lifecycle_usage_reached']);
  for (const row of rows) {
    if (done.has(`${row.userId} lifecycle_usage_reached ${key}`)) continue;
    const u = await User.findById(row.userId).select(FIELDS).lean<UserRow>();
    if (!u) continue;
    const plan = await planFor(String(u._id));
    const meters: Meter[] = [
      { name: 'AI hours', used: row.aiSeconds ?? 0, limit: plan.aiHours * 3600 },
      { name: 'Streaming hours', used: row.streamSeconds ?? 0, limit: plan.streamHours * 3600 },
      { name: 'Storage', used: await storageBytes(String(u._id)), limit: plan.storageGb * 1e9 },
    ];
    for (const d of usageDue(personOf(u), meters, key)) {
      const over = meters.filter((m) => m.limit > 0 && m.used / m.limit >= 0.8);
      tally(r, await deliver(u, d, { kind: d.kind as 'usage_near', meters: over, plan: plan.name, resets: nextMonthStart(now) }));
    }
  }
  return r;
}

/** Last week's clips, posts and the views those posts have so far, per account that had any. */
export async function digestNumbers(from: Date, to: Date): Promise<Map<string, DigestNumbers>> {
  const [clips, posts] = await Promise.all([
    Clip.aggregate<{ _id: mongoose.Types.ObjectId; n: number }>([{ $match: { createdAt: { $gte: from, $lt: to } } }, { $group: { _id: '$userId', n: { $sum: 1 } } }, { $limit: BATCH }]),
    SocialPost.aggregate<{ _id: mongoose.Types.ObjectId; n: number; views: number }>([
      { $match: { status: 'published', publishedAt: { $gte: from, $lt: to } } },
      { $group: { _id: '$userId', n: { $sum: 1 }, views: { $sum: { $ifNull: ['$metrics.latest.views', 0] } } } }, { $limit: BATCH },
    ]),
  ]);
  const out = new Map<string, DigestNumbers>();
  const at = (id: mongoose.Types.ObjectId) => out.get(String(id)) ?? { clips: 0, posts: 0, views: 0 };
  for (const c of clips) out.set(String(c._id), { ...at(c._id), clips: c.n });
  for (const p of posts) out.set(String(p._id), { ...at(p._id), posts: p.n, views: p.views });
  return out;
}

/** The weekly digest for last week (Monday to Sunday, UTC), once per account and week, never empty. */
export async function digestPass(now = new Date()): Promise<PassResult> {
  const r: PassResult = { sent: 0, failed: 0 };
  const { from, to, key } = lastWeek(now);
  const numbers = await digestNumbers(from, to);
  const ids = [...numbers.keys()].map((id) => new mongoose.Types.ObjectId(id));
  const done = await sentSet(ids, ['lifecycle_digest']);
  for (const id of ids) {
    if (done.has(`${id} lifecycle_digest ${key}`)) continue;
    const u = await User.findById(id).select(FIELDS).lean<UserRow>();
    const n = numbers.get(String(id));
    if (!u || !n) continue;
    for (const d of digestDue(personOf(u), n, key)) tally(r, await deliver(u, d, { kind: 'digest', numbers: n, week: key }));
  }
  return r;
}

/** 30 to 90 days since Cue last saw the account: one calm email, once. */
export async function winbackPass(now = new Date()): Promise<PassResult> {
  const r: PassResult = { sent: 0, failed: 0 };
  const users = await User.find({ lastActiveAt: { $lte: new Date(now.getTime() - WINDOWS.winbackAfter), $gt: new Date(now.getTime() - WINDOWS.winbackBefore) }, provider: { $ne: 'guest' } })
    .limit(BATCH).select(FIELDS).lean<UserRow[]>();
  const done = await sentSet(users.map((u) => u._id), ['lifecycle_winback']);
  for (const u of users) {
    if (done.has(`${u._id} lifecycle_winback once`)) continue;
    for (const d of winbackDue(personOf(u), u.lastActiveAt, now)) tally(r, await deliver(u, d, { kind: 'winback' }));
  }
  return r;
}

