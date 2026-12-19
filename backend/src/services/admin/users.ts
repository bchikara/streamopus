import mongoose from 'mongoose';
import { TwoFactor } from '../../models/TwoFactor';
import User from '../../models/User';
import { Workspace } from '../../models/Workspace';
import Session from '../../models/Session';
import { SocialPost } from '../../models/SocialPost';
import { SupportThread } from '../../models/SupportThread';
import { ApiKey } from '../../models/ApiKey';
import { usageReport } from '../usage';
import { billingSummary } from '../billing/billingAccount';
import { listReports, type ReportRow } from '../trust/reports';
import { listCases, strikesOf } from '../trust/dmca';
import { logger } from '../../utils/logger';

/**
 * The admin console's people lookups (Stripe's customer search: one box that
 * takes an email, a name, a workspace or an id). Results carry only what the
 * console shows; nothing here writes, and the routes log every lookup.
 */

type Id = mongoose.Types.ObjectId;
const HEX = /^[a-f0-9]{24}$/i;
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface UserHit { id: string; name: string; email: string; provider: string; suspended: boolean; createdAt: string; via: 'id' | 'email' | 'name' | 'workspace' }

interface Lean { _id: Id; name?: string; email?: string; provider?: string; suspension?: { at?: Date | null }; createdAt: Date }
const hitOf = (u: Lean, via: UserHit['via']): UserHit => ({
  id: String(u._id), name: u.name ?? '', email: u.email ?? '', provider: u.provider ?? 'local', suspended: Boolean(u.suspension?.at), createdAt: new Date(u.createdAt).toISOString(), via,
});
const FIELDS = 'name email provider suspension.at createdAt';
const iso = (d: Date | undefined | null): string | null => (d ? new Date(d).toISOString() : null);

/** Up to 25 people for a query of 2+ characters, best match first (id, then email, name, workspace). */
export async function searchUsers(raw: unknown): Promise<UserHit[]> {
  const q = typeof raw === 'string' ? raw.trim().slice(0, 120) : '';
  if (q.length < 2) return [];
  const seen = new Map<string, UserHit>();
  const add = (rows: Lean[], via: UserHit['via']) => { for (const u of rows) if (!seen.has(String(u._id))) seen.set(String(u._id), hitOf(u, via)); };
  if (HEX.test(q)) {
    add(await User.find({ _id: q }).select(FIELDS).lean<Lean[]>(), 'id');
    const ws = await Workspace.findById(q).select('members.userId ownerId').lean<{ ownerId: Id; members: Array<{ userId: Id }> }>();
    if (ws) add(await User.find({ _id: { $in: [ws.ownerId, ...ws.members.map((m) => m.userId)] } }).select(FIELDS).limit(25).lean<Lean[]>(), 'workspace');
  }
  const like = new RegExp(escape(q), 'i');
  add(await User.find({ email: q.toLowerCase() }).select(FIELDS).lean<Lean[]>(), 'email');
  add(await User.find({ email: like }).select(FIELDS).limit(25).lean<Lean[]>(), 'email');
  add(await User.find({ name: like }).select(FIELDS).limit(25).lean<Lean[]>(), 'name');
  const spaces = await Workspace.find({ name: like, personalOf: { $exists: false } }).select('ownerId members.userId').limit(10).lean<Array<{ ownerId: Id; members: Array<{ userId: Id }> }>>();
  if (spaces.length) add(await User.find({ _id: { $in: spaces.flatMap((w) => [w.ownerId, ...w.members.map((m) => m.userId)]) } }).select(FIELDS).limit(25).lean<Lean[]>(), 'workspace');
  return [...seen.values()].slice(0, 25);
}

async function workspacesOf(id: Id): Promise<Array<{ id: string; name: string; role: string; members: number; personal: boolean }>> {
  const rows = await Workspace.find({ 'members.userId': id }).select('name members personalOf').limit(50).lean<Array<{ _id: Id; name: string; personalOf?: Id; members: Array<{ userId: Id; role: string }> }>>();
  return rows.map((w) => ({ id: String(w._id), name: w.name, role: w.members.find((m) => String(m.userId) === String(id))?.role ?? 'member', members: w.members.length, personal: Boolean(w.personalOf) }));
}

async function recentOf(id: Id) {
  const [sessions, posts, tickets, keys] = await Promise.all([
    Session.find({ userId: id }).sort({ createdAt: -1 }).limit(10).select('name status scheduledStart createdAt').lean<Array<{ _id: Id; name: string; status: string; createdAt?: Date }>>(),
    SocialPost.find({ userId: id }).sort({ createdAt: -1 }).limit(10).select('platform accountName status hold scheduledAt error createdAt').lean<Array<{ _id: Id; platform: string; accountName: string; status: string; hold?: string; scheduledAt?: Date | null; error?: string; createdAt: Date }>>(),
    SupportThread.find({ userId: id }).sort({ updatedAt: -1 }).limit(10).select('status updatedAt messages').lean<Array<{ _id: Id; status: string; updatedAt?: Date; messages: Array<{ body: string }> }>>(),
    ApiKey.countDocuments({ createdBy: id, revokedAt: null }),
  ]);
  return {
    sessions: sessions.map((s) => ({ id: String(s._id), name: s.name, status: s.status, createdAt: iso(s.createdAt) })),
    posts: posts.map((p) => ({ id: String(p._id), platform: p.platform, account: p.accountName, status: p.status, hold: p.hold ?? null, scheduledAt: p.scheduledAt?.toISOString() ?? null, error: p.error ?? '' })),
    tickets: tickets.map((t) => ({ id: String(t._id), status: t.status, updatedAt: iso(t.updatedAt), preview: (t.messages[0]?.body ?? '').slice(0, 120), messages: t.messages.length })),
    apiKeys: keys,
  };
}

async function billingOf(userId: string) {
  try { return await billingSummary(userId); } catch (error) {
    logger.warn('Admin: billing summary unavailable', { error: (error as Error).message });
    return null;
  }
}

/** Everything the account page shows. Null for an unknown id. */
export async function userDetail(userId: string) {
  if (!HEX.test(userId)) return null;
  const id = new mongoose.Types.ObjectId(userId);
  const u = await User.findById(id).select('name email provider emailVerified plan comp suspension createdAt updatedAt billing.status billing.plan billing.customerId').lean<Lean & {
    emailVerified?: boolean; plan?: string; comp?: { plan?: string; until?: Date | null; note?: string } | null; suspension?: { at?: Date | null; reason?: string };
    billing?: { status?: string; plan?: string; customerId?: string }; updatedAt: Date;
  }>();
  if (!u) return null;
  const [workspaces, recent, usage, billing, reports, dmca, strikes, twoStep] = await Promise.all([
    workspacesOf(id), recentOf(id), usageReport(userId), billingOf(userId),
    listReports('all', { ownerId: userId, limit: 20 }), listCases('all', userId), strikesOf(id),
    TwoFactor.findOne({ userId: id }).select('enabledAt').lean<{ enabledAt?: Date | null }>(),
  ]);
  return {
    account: {
      id: userId, name: u.name ?? '', email: u.email ?? '', provider: u.provider ?? 'local', emailVerified: Boolean(u.emailVerified),
      createdAt: new Date(u.createdAt).toISOString(),
      suspension: u.suspension?.at ? { at: u.suspension.at.toISOString(), reason: u.suspension.reason ?? 'other' } : null,
      twoStep: twoStep?.enabledAt ? { since: twoStep.enabledAt.toISOString() } : null,
    },
    plan: {
      stored: u.plan ?? 'free', effective: usage.plan.id, comp: u.comp?.plan ? { plan: u.comp.plan, until: u.comp.until?.toISOString() ?? null, note: u.comp.note ?? '' } : null,
      subscription: u.billing?.status ? { status: u.billing.status, plan: u.billing.plan ?? null, hasCustomer: Boolean(u.billing.customerId) } : null,
      billingReady: Boolean(billing?.configured),
    },
    usage: { period: usage.period, ai: usage.ai, stream: usage.stream, storage: usage.storage, enforced: usage.enforced },
    workspaces, ...recent,
    reports: reports.rows as ReportRow[],
    dmca: dmca.map((c) => ({ id: String(c._id), status: c.status, work: c.work.slice(0, 120), strike: c.strike, createdAt: c.createdAt.toISOString() })),
    strikes,
  };
}
