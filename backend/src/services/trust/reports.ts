import mongoose from 'mongoose';
import { TrustReport, type ITrustReport, type ReportTarget } from '../../models/TrustReport';
import User from '../../models/User';
import type { ReportAction, ReportInput } from '../../utils/trustRules';
import { staffAudit } from './audit';
import { isDown, restore, takeDown } from './takedown';
import { suspendAccount } from './suspension';
import { mailRestored, mailTakenDown, mailWarning } from './notify';

/**
 * Reports from the public Report link, and the staff queue that handles them
 * (YouTube's and Vimeo's flow: a short reason, optional details, a thank-you;
 * staff then dismiss, take down, warn or suspend). Every staff action writes
 * its audit line first (audit.ts); the owner's email follows the action.
 */

type Id = mongoose.Types.ObjectId;
const STAFF_TARGET = 'This is a staff account (or yours). It cannot be suspended from the queue: hand it to the owner to handle by hand.';
const KEEP_MS = 2 * 365 * 86_400_000;

export async function createReport(input: ReportInput, target: ReportTarget, ipHash: string, reporterId: string | null): Promise<string> {
  const row = await TrustReport.create({
    target, reason: input.reason, details: input.details, email: input.email, ipHash,
    reporterId: reporterId && mongoose.Types.ObjectId.isValid(reporterId) ? new mongoose.Types.ObjectId(reporterId) : null,
  });
  return String(row._id);
}

export interface ReportRow {
  id: string; status: ITrustReport['status']; reason: ITrustReport['reason']; details: string; email: string | null;
  target: { kind: string; id: string | null; editId: string | null; label: string; url: string | null };
  owner: { id: string; name: string; email: string; suspended: boolean } | null;
  action: string | null; note: string; handledBy: string | null; handledAt: string | null; createdAt: string;
}

type Lean = ITrustReport & { _id: Id };
interface OwnerLean { _id: Id; name?: string; email?: string; suspension?: { at?: Date | null } }

function rowOf(r: Lean, owners: Map<string, OwnerLean>): ReportRow {
  const o = r.target.ownerId ? owners.get(String(r.target.ownerId)) : undefined;
  return {
    id: String(r._id), status: r.status, reason: r.reason, details: r.details, email: r.email ?? null,
    target: { kind: r.target.kind, id: r.target.id ? String(r.target.id) : null, editId: r.target.editId ? String(r.target.editId) : null, label: r.target.label, url: r.target.url ?? null },
    owner: o ? { id: String(o._id), name: o.name ?? '', email: o.email ?? '', suspended: Boolean(o.suspension?.at) } : null,
    action: r.action ?? null, note: r.note ?? '', handledBy: r.handledBy ? String(r.handledBy) : null,
    handledAt: r.handledAt ? r.handledAt.toISOString() : null, createdAt: new Date(r.createdAt).toISOString(),
  };
}

async function ownersOf(rows: Lean[]): Promise<Map<string, OwnerLean>> {
  const ids = [...new Set(rows.map((r) => (r.target.ownerId ? String(r.target.ownerId) : '')).filter(Boolean))];
  const users = await User.find({ _id: { $in: ids } }).select('name email suspension.at').lean<OwnerLean[]>();
  return new Map(users.map((u) => [String(u._id), u]));
}

export type QueueView = 'open' | 'handled' | 'all';
export const isQueueView = (v: unknown): v is QueueView => v === 'open' || v === 'handled' || v === 'all';

export async function listReports(view: QueueView, opts: { ownerId?: string; limit?: number } = {}): Promise<{ rows: ReportRow[]; counts: { open: number } }> {
  const filter: Record<string, unknown> = view === 'open' ? { status: 'open' } : view === 'handled' ? { status: { $ne: 'open' } } : {};
  if (opts.ownerId && mongoose.Types.ObjectId.isValid(opts.ownerId)) filter['target.ownerId'] = new mongoose.Types.ObjectId(opts.ownerId);
  const rows = await TrustReport.find(filter).sort({ createdAt: view === 'open' ? 1 : -1 }).limit(Math.min(opts.limit ?? 100, 200)).lean<Lean[]>();
  const owners = await ownersOf(rows);
  return { rows: rows.map((r) => rowOf(r, owners)), counts: { open: await TrustReport.countDocuments({ status: 'open' }) } };
}

export async function reportDetail(id: string): Promise<(ReportRow & { down: boolean; sameTarget: number; ownerReports: number }) | null> {
  if (!mongoose.Types.ObjectId.isValid(id)) return null;
  const r = await TrustReport.findById(id).lean<Lean>();
  if (!r) return null;
  const owners = await ownersOf([r]);
  const [down, sameTarget, ownerReports] = await Promise.all([
    isDown(r.target),
    r.target.id ? TrustReport.countDocuments({ 'target.kind': r.target.kind, 'target.id': r.target.id }) : Promise.resolve(1),
    r.target.ownerId ? TrustReport.countDocuments({ 'target.ownerId': r.target.ownerId }) : Promise.resolve(0),
  ]);
  return { ...rowOf(r, owners), down, sameTarget, ownerReports };
}

export type ActResult = { ok: true; row: ReportRow } | { ok: false; status: 400 | 404 | 409; message: string };

/** The effect of one action on the item or account; the email follows. */
async function apply(r: Lean, action: ReportAction, staffId: string, note: string): Promise<{ ok: true } | { ok: false; status: 400 | 404 | 409; message: string }> {
  const ownerId = r.target.ownerId ? String(r.target.ownerId) : null;
  if (action === 'takedown') {
    const done = await takeDown(r.target, { by: staffId, reportId: String(r._id), reason: r.reason });
    if (!done.ok) return done;
    if (ownerId && done.changed) void mailTakenDown(ownerId, { title: r.target.label, reason: r.reason });
  } else if (action === 'warn') {
    if (!ownerId) return { ok: false, status: 400, message: 'This report has no owner on Cue to warn.' };
    void mailWarning(ownerId, r.target.label, note);
  } else if (action === 'suspend') {
    if (!ownerId) return { ok: false, status: 400, message: 'This report has no owner on Cue to suspend.' };
    const r2 = await suspendAccount(ownerId, 'report', staffId);
    if (r2.refused) return { ok: false, status: 409, message: STAFF_TARGET };
  }
  return { ok: true };
}

/** Dismiss, take down, warn or suspend: open reports only, audit line first. */
export async function actOnReport(id: string, action: ReportAction, staffId: string, note: string): Promise<ActResult> {
  if (!mongoose.Types.ObjectId.isValid(id)) return { ok: false, status: 404, message: 'Report not found' };
  const r = await TrustReport.findById(id).lean<Lean>();
  if (!r) return { ok: false, status: 404, message: 'Report not found' };
  if (r.status !== 'open') return { ok: false, status: 409, message: 'This report was already handled.' };
  await staffAudit({ actorId: staffId, action: `report.${action}`, userId: r.target.ownerId ?? null, ref: { kind: 'report', id }, detail: note });
  const applied = await apply(r, action, staffId, note);
  if (!applied.ok) return applied;
  const now = new Date();
  const status = action === 'dismiss' ? 'dismissed' : 'actioned';
  await TrustReport.updateOne({ _id: r._id, status: 'open' }, { $set: { status, action, note, handledBy: new mongoose.Types.ObjectId(staffId), handledAt: now, purgeAt: new Date(now.getTime() + KEEP_MS) } });
  const fresh = await reportDetail(id);
  return fresh ? { ok: true, row: fresh } : { ok: false, status: 404, message: 'Report not found' };
}

/** Puts a taken-down item back (a mistake, or an appeal upheld). */
export async function restoreReported(id: string, staffId: string, note: string): Promise<ActResult> {
  if (!mongoose.Types.ObjectId.isValid(id)) return { ok: false, status: 404, message: 'Report not found' };
  const r = await TrustReport.findById(id).lean<Lean>();
  if (!r) return { ok: false, status: 404, message: 'Report not found' };
  await staffAudit({ actorId: staffId, action: 'report.restore', userId: r.target.ownerId ?? null, ref: { kind: 'report', id }, detail: note });
  const done = await restore(r.target);
  if (!done.ok) return done;
  if (done.changed && r.target.ownerId) void mailRestored(r.target.ownerId, r.target.label);
  const fresh = await reportDetail(id);
  return fresh ? { ok: true, row: fresh } : { ok: false, status: 404, message: 'Report not found' };
}
