import mongoose from 'mongoose';
import { PublisherLog, type PublisherLogKind } from '../../models/PublisherLog';
import { logger } from '../../utils/logger';

/** The Publisher's decision log: one plain line per decision, written without ever failing the caller. */

type Id = mongoose.Types.ObjectId;

export interface LogEntry {
  workspaceId: Id;
  kind: PublisherLogKind;
  message: string;
  userId?: Id | string;
  recordingId?: Id;
  clipId?: Id;
  accountId?: Id;
  draftId?: Id;
}

const asId = (v: Id | string | undefined): Id | undefined => (v === undefined ? undefined : typeof v === 'string' ? (mongoose.Types.ObjectId.isValid(v) ? new mongoose.Types.ObjectId(v) : undefined) : v);

export async function logDecision(e: LogEntry): Promise<void> {
  try {
    await PublisherLog.create({ ...e, userId: asId(e.userId), at: new Date() });
  } catch (error) {
    logger.warn('Publisher log line not written', { kind: e.kind, error: (error as Error).message });
  }
}

export interface LogView { id: string; kind: PublisherLogKind; message: string; at: string; draftId?: string; clipId?: string; accountId?: string }

export async function listLog(workspaceId: Id, limit = 100): Promise<LogView[]> {
  const rows = await PublisherLog.find({ workspaceId }).sort({ at: -1, _id: -1 }).limit(Math.min(300, Math.max(1, limit)))
    .lean<Array<{ _id: Id; kind: PublisherLogKind; message: string; at: Date; draftId?: Id; clipId?: Id; accountId?: Id }>>();
  return rows.map((r) => ({
    id: String(r._id), kind: r.kind, message: r.message, at: r.at.toISOString(),
    ...(r.draftId ? { draftId: String(r.draftId) } : {}), ...(r.clipId ? { clipId: String(r.clipId) } : {}), ...(r.accountId ? { accountId: String(r.accountId) } : {}),
  }));
}
