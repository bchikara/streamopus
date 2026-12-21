import { createHmac, timingSafeEqual } from 'crypto';
import type { NotificationKind } from '../../models/Notification';
import { NOTIFICATION_KINDS } from '../../models/Notification';
import { isLifecycleTopic, type LifecycleTopic } from '../lifecycle/lifecycleRules';

/**
 * The signed token in a List-Unsubscribe address. It names exactly one thing
 * to turn off, so the link needs no sign-in and cannot be bent to anything
 * else: one notification kind for one account, one registrant's event
 * emails, or one invitee's reminders for one booking. HMAC-SHA256 with the
 * server secret over a "cue-unsub" label; pure (the secret is passed in).
 */

export type UnsubscribeScope =
  | { t: 'notification'; userId: string; kind: NotificationKind }
  | { t: 'registrant'; registrantId: string }
  | { t: 'invitee'; sessionId: string; email: string }
  /** Meeting follow-ups and action item reminders to this address, from any host. */
  | { t: 'meeting'; email: string }
  /** One lifecycle topic (tips, digest, usage alerts) of one account. */
  | { t: 'lifecycle'; userId: string; topic: LifecycleTopic }
  /** The batched comment and approval email of one account (utils/notifyBatch.ts): turns the batch off. */
  | { t: 'batch'; userId: string }
  /** A review-link reviewer's reply emails on one link (models/ReviewerEmail.ts): deletes the address. */
  | { t: 'reviewer'; id: string };

const b64 = (v: string): string => Buffer.from(v, 'utf8').toString('base64url');
const unb64 = (v: string): string => Buffer.from(v, 'base64url').toString('utf8');
const sign = (secret: string, payload: string): string => createHmac('sha256', secret).update(`cue-unsub:${payload}`).digest('base64url');
const HEX_ID = /^[0-9a-f]{24}$/i;

function payloadOf(s: UnsubscribeScope): string {
  switch (s.t) {
    case 'notification': return `n|${s.userId}|${s.kind}`;
    case 'registrant': return `r|${s.registrantId}`;
    case 'invitee': return `i|${s.sessionId}|${s.email.trim().toLowerCase()}`;
    case 'meeting': return `m|${s.email.trim().toLowerCase()}`;
    case 'lifecycle': return `l|${s.userId}|${s.topic}`;
    case 'batch': return `b|${s.userId}`;
    case 'reviewer': return `v|${s.id}`;
  }
}

function scopeOf(payload: string): UnsubscribeScope | null {
  const [t, a, b] = payload.split('|');
  if (t === 'n' && HEX_ID.test(a ?? '') && (NOTIFICATION_KINDS as readonly string[]).includes(b ?? '')) return { t: 'notification', userId: a, kind: b as NotificationKind };
  if (t === 'r' && HEX_ID.test(a ?? '') && b === undefined) return { t: 'registrant', registrantId: a };
  if (t === 'i' && HEX_ID.test(a ?? '') && b && b.includes('@') && b.length <= 254) return { t: 'invitee', sessionId: a, email: b };
  if (t === 'l' && HEX_ID.test(a ?? '') && isLifecycleTopic(b)) return { t: 'lifecycle', userId: a, topic: b };
  if (t === 'b' && HEX_ID.test(a ?? '') && b === undefined) return { t: 'batch', userId: a };
  if (t === 'v' && HEX_ID.test(a ?? '') && b === undefined) return { t: 'reviewer', id: a };
  if (t === 'm' && a && a.includes('@') && a.length <= 254 && b === undefined) return { t: 'meeting', email: a };
  return null;
}

export function unsubscribeToken(secret: string, scope: UnsubscribeScope): string {
  const payload = payloadOf(scope);
  return `${b64(payload)}.${sign(secret, payload)}`;
}

/** The scope a token names, or null when it is malformed or not signed by this server. */
export function readUnsubscribeToken(secret: string, token: unknown): UnsubscribeScope | null {
  if (typeof token !== 'string' || token.length > 600) return null;
  const [body, mac] = token.split('.');
  if (!body || !mac) return null;
  let payload: string;
  try { payload = unb64(body); } catch { return null; }
  const want = Buffer.from(sign(secret, payload));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  return scopeOf(payload);
}
