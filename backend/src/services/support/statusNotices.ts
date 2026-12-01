import mongoose from 'mongoose';
import { NOTICE_HISTORY_SECONDS, StatusNotice, type IStatusNotice, type NoticeLevel } from '../../models/StatusNotice';
import type { PublicNotice } from './statusRules';

/** The team's status notice (one active at a time) and the last 90 days of resolved ones. */

const view = (n: IStatusNotice): PublicNotice => ({
  level: n.level,
  body: n.body,
  startedAt: new Date(n.createdAt).toISOString(),
  resolvedAt: n.resolvedAt ? new Date(n.resolvedAt).toISOString() : null,
});

export async function activeNotice(): Promise<PublicNotice | null> {
  const n = await StatusNotice.findOne({ resolvedAt: null }).sort({ createdAt: -1 });
  return n ? view(n) : null;
}

export async function noticeHistory(limit = 10): Promise<PublicNotice[]> {
  const rows = await StatusNotice.find({ resolvedAt: { $ne: null } }).sort({ createdAt: -1 }).limit(limit);
  return rows.map(view);
}

async function resolveAll(now: Date): Promise<number> {
  const r = await StatusNotice.updateMany(
    { resolvedAt: null },
    { $set: { resolvedAt: now, purgeAt: new Date(now.getTime() + NOTICE_HISTORY_SECONDS * 1000) } },
  );
  return r.modifiedCount;
}

/** Posts a notice; the one before it (if any) is resolved at the same moment. */
export async function postNotice(level: NoticeLevel, body: string, staffId: string): Promise<PublicNotice> {
  const now = new Date();
  await resolveAll(now);
  const n = await StatusNotice.create({ level, body, createdBy: new mongoose.Types.ObjectId(staffId) });
  return view(n);
}

export async function resolveNotice(): Promise<boolean> {
  return (await resolveAll(new Date())) > 0;
}
