import { randomUUID } from 'crypto';
import mongoose from 'mongoose';
import { env } from '../config/env';
import { EMAIL_BY_DEFAULT, Notification, type INotification, type NotificationKind } from '../models/Notification';
import User from '../models/User';
import { sendEmail } from './emailService';
import { notifyKind } from './email/catalog';
import { appUrl, preferencesUrl } from './email/links';
import { notificationMail } from './email/templates/notification';
import { socketRef } from './socketRef';
import { logger } from '../utils/logger';
import { emailRoute, settingOf } from '../utils/notifyBatch';

/**
 * Puts one line in a person's inbox, tells their open tabs at once over their
 * socket room (user:<id>), and emails it when they asked for that kind by
 * email and this server can send mail. Jobs call it at the end of their work:
 * it never throws, so a notification can never fail an export or a transcript.
 */

export interface NotifyPayload {
  title: string;
  body?: string;
  /** An app path (starts with "/"), opened when the line is clicked. */
  link?: string;
  /** The same key for the same user is stored once (a retried job does not notify twice). */
  dedupeKey?: string;
  /** Stored with the row for events that move on (see INotification.stage). */
  stage?: string;
  /** Who did it: never tell people about their own action. */
  actorId?: string | null;
}

export interface NotificationView {
  id: string; kind: NotificationKind; title: string; body?: string; link?: string; read: boolean; createdAt: string;
}

export function viewOf(n: Pick<INotification, 'kind' | 'title' | 'body' | 'link' | 'read' | 'createdAt'> & { _id: unknown }): NotificationView {
  return {
    id: String(n._id), kind: n.kind, title: n.title, read: Boolean(n.read), createdAt: new Date(n.createdAt).toISOString(),
    ...(n.body ? { body: n.body } : {}), ...(n.link ? { link: n.link } : {}),
  };
}

/** Mail can go out only when the server has an account to send from, or writes to the local outbox (EMAIL_MODE=outbox). */
export function emailConfigured(): boolean {
  return env.EMAIL_MODE === 'outbox' || Boolean(env.EMAIL_USER && env.EMAIL_APP_PASSWORD);
}

export interface EmailPrefs { email?: string[]; emailOff?: string[] }

/** Does this person want `kind` by email? Most kinds are opt-in; EMAIL_BY_DEFAULT kinds are opt-out. */
export function wantsEmail(prefs: EmailPrefs | undefined, kind: NotificationKind): boolean {
  if (EMAIL_BY_DEFAULT.includes(kind)) return !(prefs?.emailOff ?? []).includes(kind);
  return (prefs?.email ?? []).includes(kind);
}

const clip = (v: string | undefined, max: number) => (v ? v.slice(0, max) : undefined);
const safeLink = (v: string | undefined) => (v && v.startsWith('/') && !v.startsWith('//') ? v.slice(0, 500) : undefined);

/** Writes the row unless this key is already there. Returns the new row, or null for a repeat. */
export async function storeNotification(userId: string, kind: NotificationKind, p: NotifyPayload): Promise<INotification | null> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return null;
  const uid = new mongoose.Types.ObjectId(userId);
  const dedupeKey = (p.dedupeKey ?? `${kind}:${randomUUID()}`).slice(0, 200);
  const fields = { kind, title: clip(p.title, 200) ?? '', body: clip(p.body, 500), link: safeLink(p.link), read: false, ...(p.stage ? { stage: clip(p.stage, 20) } : {}) };
  try {
    const r = await Notification.updateOne({ userId: uid, dedupeKey }, { $setOnInsert: { userId: uid, dedupeKey, ...fields } }, { upsert: true });
    if (!r.upsertedId) return null;
    return Notification.findById(r.upsertedId);
  } catch (error) {
    // Two workers finishing the same event at once: the unique index lets one through.
    if ((error as { code?: number }).code === 11000) return null;
    throw error;
  }
}

/** Kinds whose body is words someone wrote (quoted in the email). */
const QUOTED: ReadonlyArray<NotificationKind> = ['comment_mention', 'comment_reply', 'comment_new', 'approval_request', 'approval_decision'];

/**
 * `must`: the line is the only way this person learns of it (their unfinished upload, only their device can finish):
 * emailed unless they turned the kind off, guests with a real address included.
 */
async function maybeEmail(userId: string, n: INotification, must = false): Promise<void> {
  if (!emailConfigured()) return;
  const user = await User.findById(userId).select('email provider notificationPrefs').lean<{ email?: string; provider?: string; notificationPrefs?: EmailPrefs & { batch?: string } }>();
  if (!user?.email || /\.invalid$/i.test(user.email)) return;
  const wanted = must ? !(user.notificationPrefs?.emailOff ?? []).includes(n.kind) : user.provider !== 'guest' && wantsEmail(user.notificationPrefs, n.kind);
  if (!wanted) return;
  // Comments and approvals wait for the person's batch (utils/notifyBatch.ts); @mentions go now.
  const route = must ? 'now' : emailRoute(n.kind, settingOf(user.notificationPrefs?.batch));
  if (route === 'none') return;
  if (route === 'batch') { await Notification.updateOne({ _id: n._id }, { $set: { emailPending: true } }); return; }
  const mail = notificationMail({
    title: n.title, body: n.body, url: n.link ? appUrl(n.link) : undefined, quoted: QUOTED.includes(n.kind), preferencesUrl: preferencesUrl(),
  });
  await sendEmail({ kind: notifyKind(n.kind), to: user.email, ...mail, unsubscribe: { t: 'notification', userId, kind: n.kind } });
}

export async function notify(userId: string, kind: NotificationKind, payload: NotifyPayload, opts: { mustEmail?: boolean } = {}): Promise<void> {
  if (payload.actorId && String(payload.actorId) === String(userId)) return;
  try {
    const row = await storeNotification(userId, kind, payload);
    if (!row) return;
    socketRef()?.to(`user:${userId}`).emit('notification', viewOf(row));
    await maybeEmail(userId, row, opts.mustEmail).catch((e: Error) => logger.warn('Notification email not sent', { kind, error: e.message }));
  } catch (error) {
    logger.warn('Notification not stored', { kind, error: (error as Error).message });
  }
}
