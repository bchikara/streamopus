import mongoose from 'mongoose';
import { EMAIL_BY_DEFAULT, Notification, NOTIFICATION_KINDS, type INotification, type NotificationKind } from '../models/Notification';
import User from '../models/User';
import { socketRef } from './socketRef';
import { viewOf, wantsEmail, type EmailPrefs, type NotificationView } from './notify';

/** Reading the inbox, marking lines read, and which kinds also email. */

export const PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 50;
const MAX_IDS = 200;

export interface ListQuery { before: string | null; limit: number }

export function parseListQuery(q: Record<string, unknown>): ListQuery {
  const before = typeof q.before === 'string' && mongoose.Types.ObjectId.isValid(q.before) ? q.before : null;
  const n = typeof q.limit === 'string' ? Number.parseInt(q.limit, 10) : NaN;
  return { before, limit: Number.isFinite(n) && n > 0 ? Math.min(n, MAX_PAGE_SIZE) : PAGE_SIZE };
}

export async function unreadCount(userId: string): Promise<number> {
  return Notification.countDocuments({ userId: new mongoose.Types.ObjectId(userId), read: false });
}

/** Newest first; `before` is the last id of the previous page. */
export async function listNotifications(userId: string, q: ListQuery): Promise<{ notifications: NotificationView[]; unread: number; next: string | null }> {
  const uid = new mongoose.Types.ObjectId(userId);
  const filter: Record<string, unknown> = { userId: uid, ...(q.before ? { _id: { $lt: new mongoose.Types.ObjectId(q.before) } } : {}) };
  const rows = await Notification.find(filter).sort({ _id: -1 }).limit(q.limit + 1).lean<INotification[]>();
  const page = rows.slice(0, q.limit);
  return {
    notifications: page.map(viewOf),
    unread: await unreadCount(userId),
    next: rows.length > q.limit ? String(page[page.length - 1]._id) : null,
  };
}

/** Reads `ids` (the caller's own only) or every line. Returns the unread count after, and tells the person's other tabs. */
export async function markRead(userId: string, target: { all: true } | { ids: string[] }): Promise<number> {
  const uid = new mongoose.Types.ObjectId(userId);
  const ids = 'ids' in target ? target.ids.filter((id) => mongoose.Types.ObjectId.isValid(id)).slice(0, MAX_IDS).map((id) => new mongoose.Types.ObjectId(id)) : null;
  if (!ids || ids.length) await Notification.updateMany({ userId: uid, read: false, ...(ids ? { _id: { $in: ids } } : {}) }, { $set: { read: true } });
  const unread = await unreadCount(userId);
  socketRef()?.to(`user:${userId}`).emit('notifications-read', { unread });
  return unread;
}

/** The body of POST /api/notifications/read: { all: true } or { ids: [...] }. Null when it is neither. */
export function parseReadBody(body: unknown): { all: true } | { ids: string[] } | null {
  const b = (body ?? {}) as { all?: unknown; ids?: unknown };
  if (b.all === true) return { all: true };
  if (Array.isArray(b.ids) && b.ids.every((id) => typeof id === 'string')) return { ids: b.ids as string[] };
  return null;
}

export const isKind = (v: unknown): v is NotificationKind => typeof v === 'string' && (NOTIFICATION_KINDS as readonly string[]).includes(v);

export async function emailKinds(userId: string): Promise<NotificationKind[]> {
  const user = await User.findById(userId).select('notificationPrefs').lean<{ notificationPrefs?: EmailPrefs }>();
  return NOTIFICATION_KINDS.filter((k) => wantsEmail(user?.notificationPrefs, k));
}

/** Saves the kinds that email: opt-in kinds as `email`, the kinds that email by default as `emailOff` (the ones left out). */
export async function setEmailKinds(userId: string, kinds: unknown): Promise<NotificationKind[] | null> {
  if (!Array.isArray(kinds)) return null;
  const clean = [...new Set(kinds.filter(isKind))];
  const email = clean.filter((k) => !EMAIL_BY_DEFAULT.includes(k));
  const emailOff = EMAIL_BY_DEFAULT.filter((k) => !clean.includes(k));
  await User.updateOne({ _id: userId }, { $set: { 'notificationPrefs.email': email, 'notificationPrefs.emailOff': emailOff } });
  return clean;
}

export async function deleteNotifications(uid: mongoose.Types.ObjectId): Promise<void> {
  await Notification.deleteMany({ userId: uid });
}
