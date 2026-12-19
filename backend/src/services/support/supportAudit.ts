import mongoose from 'mongoose';
import { SupportAudit, type SupportAuditAction } from '../../models/SupportAudit';
import { logger } from '../../utils/logger';

/**
 * Records what staff did with a support thread (models/SupportAudit.ts).
 * Awaited by the routes, so an audit line exists before the person's data is
 * returned; a failed write is logged and the request goes on (support must
 * keep working when the audit collection hiccups).
 */

const asId = (v: string | null | undefined): mongoose.Types.ObjectId | null =>
  v && /^[a-f0-9]{24}$/i.test(v) ? new mongoose.Types.ObjectId(v) : null;

export async function audit(actorId: string | null, action: SupportAuditAction, threadId?: string | null, detail?: string): Promise<void> {
  try {
    const thread = asId(threadId ?? null);
    await SupportAudit.create({
      actorId: asId(actorId),
      action,
      ...(thread ? { threadId: thread } : {}),
      ...(detail ? { detail: detail.slice(0, 80) } : {}),
    });
  } catch (error) {
    logger.warn('Support audit line not written', { action, error: (error as Error).message });
  }
}

export interface AuditLine { actorId: string | null; action: SupportAuditAction; detail?: string; at: string }

/** The last 50 lines for one thread, newest first (shown in the inbox's details panel). */
export async function auditOf(threadId: string): Promise<AuditLine[]> {
  const id = asId(threadId);
  if (!id) return [];
  const rows = await SupportAudit.find({ threadId: id }).sort({ createdAt: -1, _id: -1 }).limit(50).lean();
  return rows.map((r) => ({
    actorId: r.actorId ? String(r.actorId) : null,
    action: r.action,
    ...(r.detail ? { detail: r.detail } : {}),
    at: new Date(r.createdAt).toISOString(),
  }));
}
