import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { StaffAudit } from '../../models/StaffAudit';
import { env } from '../../config/env';

/**
 * The staff audit log (models/StaffAudit.ts). Unlike the support inbox's
 * best-effort log, a staff action writes its line FIRST and stops when the
 * line cannot be written: nothing a staff member does goes unrecorded.
 */

type Id = mongoose.Types.ObjectId;
const asId = (v: unknown): Id | null => (typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v) ? new mongoose.Types.ObjectId(v) : v instanceof mongoose.Types.ObjectId ? v : null);

export interface AuditInput {
  actorId: string | null;
  action: string;
  userId?: string | Id | null;
  ref?: { kind: string; id: string } | null;
  detail?: string;
  system?: boolean;
}

/** Writes one line; throws when it cannot (the caller's action then does not happen). */
export async function staffAudit(a: AuditInput): Promise<void> {
  await StaffAudit.create({
    actorId: asId(a.actorId),
    actor: a.system ? 'system' : 'staff',
    action: a.action.slice(0, 60),
    userId: asId(a.userId ?? null),
    ref: a.ref ? { kind: a.ref.kind.slice(0, 30), id: String(a.ref.id).slice(0, 64) } : null,
    ...(a.detail ? { detail: a.detail.slice(0, 500) } : {}),
    at: new Date(),
  });
}

export interface AuditRow { id: string; actorId: string | null; actor: 'staff' | 'system'; action: string; userId: string | null; ref: { kind: string; id: string } | null; detail: string; at: string }

/** Newest first, optionally for one account or one staff member; `before` pages back. */
export async function auditLog(q: { userId?: string; actorId?: string; before?: string; limit?: number }): Promise<AuditRow[]> {
  const filter: Record<string, unknown> = {};
  const user = asId(q.userId); if (user) filter.userId = user;
  const actor = asId(q.actorId); if (actor) filter.actorId = actor;
  const before = q.before ? new Date(q.before) : null;
  if (before && !Number.isNaN(before.getTime())) filter.at = { $lt: before };
  const rows = await StaffAudit.find(filter).sort({ at: -1 }).limit(Math.min(Math.max(q.limit ?? 100, 1), 200)).lean();
  return rows.map((r) => ({
    id: String(r._id), actorId: r.actorId ? String(r.actorId) : null, actor: r.actor, action: r.action,
    userId: r.userId ? String(r.userId) : null, ref: r.ref ?? null, detail: r.detail ?? '', at: new Date(r.at).toISOString(),
  }));
}

/** A salted hash of the connection, for spotting floods of reports without keeping the address. */
export function ipHashOf(ip: string | undefined): string {
  return crypto.createHmac('sha256', `trust:${env.JWT_SECRET}`).update(ip ?? 'unknown').digest('hex').slice(0, 32);
}
