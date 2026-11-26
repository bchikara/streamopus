import { randomUUID } from 'crypto';
import mongoose from 'mongoose';
import { env } from '../config/env';
import { EMAIL_BY_DEFAULT, Notification, type INotification, type NotificationKind } from '../models/Notification';
import User from '../models/User';
import { sendEmail } from './emailService';
import { esc } from './inviteEmail';
import { socketRef } from './socketRef';
import { logger } from '../utils/logger';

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

async function maybeEmail(userId: string, n: INotification): Promise<void> {
  if (!emailConfigured()) return;
  const user = await User.findById(userId).select('email provider notificationPrefs').lean<{ email?: string; provider?: string; notificationPrefs?: EmailPrefs }>();
  if (!user?.email || user.provider === 'guest' || !wantsEmail(user.notificationPrefs, n.kind)) return;
  const url = n.link ? `${env.FRONTEND_URL.split(',')[0].trim()}${n.link}` : undefined;
  const html = `<!doctype html><html><body style="margin:0;background:#F6F7F8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#000;padding:24px 12px">
<div style="max-width:520px;margin:0 auto;background:#fff;border:2px solid #000;border-radius:20px;box-shadow:0 4px 0 0 #000;padding:24px 28px">
<p style="margin:0;font-size:20px;font-weight:600">${esc(n.title)}</p>
${n.body ? `<p style="margin:8px 0 0;font-size:15px;color:#4A4E55">${esc(n.body)}</p>` : ''}
${url ? `<p style="margin:20px 0 0"><a href="${esc(url)}" style="display:inline-block;background:#C7F000;color:#000;text-decoration:none;font-weight:700;font-size:15px;padding:12px 22px;border:2px solid #000;border-radius:999px">Open in Cue</a></p>` : ''}
</div><p style="max-width:520px;margin:12px auto 0;font-size:12px;color:#6B6F76">You get this email because you turned it on in Cue's settings, under Notifications.</p></body></html>`;
  const text = [n.title, n.body, url].filter(Boolean).join('\n\n');
  await sendEmail({ to: user.email, subject: n.title, html, text });
}

export async function notify(userId: string, kind: NotificationKind, payload: NotifyPayload): Promise<void> {
  try {
    const row = await storeNotification(userId, kind, payload);
    if (!row) return;
    socketRef()?.to(`user:${userId}`).emit('notification', viewOf(row));
    await maybeEmail(userId, row).catch((e: Error) => logger.warn('Notification email not sent', { kind, error: e.message }));
  } catch (error) {
    logger.warn('Notification not stored', { kind, error: (error as Error).message });
  }
}
