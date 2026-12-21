import type { SupportChecks, SupportClientError, SupportContext, SupportRole } from '../../models/SupportThread';
import { scrubText } from '../monitoring/scrub';

/**
 * Pure rules for support chat: what a message and its diagnostics may
 * contain, when a thread can take another message, and when the team is
 * emailed again. No database, no env: services/support/__checks__ runs these
 * directly.
 */

export const SUPPORT_BODY_MAX = 4000;
export const SUPPORT_MAX_MESSAGES = 100;
/** Follow-ups inside this window ride on the last team email instead of sending another. */
export const TEAM_NOTIFY_GAP_MS = 15 * 60 * 1000;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ROLES: readonly SupportRole[] = ['host', 'producer', 'guest', 'other'];
const PAGES = ['green-room', 'studio', 'other'] as const;
const PERMISSIONS = ['granted', 'prompt', 'denied', 'unknown'] as const;
const OBJECT_ID_RE = /^[a-f0-9]{24}$/i;

export interface CreateInput { body: string; context?: SupportContext; replyEmail?: string }
export interface Parsed<T> { value?: T; error?: string }

function text(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return t ? t.slice(0, max) : undefined;
}

function triState(v: unknown): boolean | null | undefined {
  if (v === null) return null;
  return typeof v === 'boolean' ? v : undefined;
}

export function parseBody(raw: unknown): Parsed<string> {
  if (typeof raw !== 'string' || !raw.trim()) return { error: 'Write a message first' };
  const body = raw.trim();
  if (body.length > SUPPORT_BODY_MAX) return { error: 'Keep the message under 4,000 characters' };
  return { value: body };
}

/** A typed address, or nothing. Guest identities (guest.cue.invalid) and test domains are not someone's inbox. */
export function realEmail(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const email = raw.trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 200) return undefined;
  if (/\.(invalid|test|localhost|local)$/.test(email)) return undefined;
  return email;
}

function sanitizeChecks(raw: unknown): SupportChecks | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const c = raw as Record<string, unknown>;
  const out: SupportChecks = {};
  for (const key of ['camera', 'micHeard', 'headphones'] as const) {
    const v = triState(c[key]);
    if (v !== undefined) out[key] = v;
  }
  if (typeof c.uplinkMbps === 'number' && Number.isFinite(c.uplinkMbps) && c.uplinkMbps >= 0) out.uplinkMbps = Math.min(10_000, Math.round(c.uplinkMbps * 10) / 10);
  const perm = PERMISSIONS.find((p) => p === c.permission);
  if (perm) out.permission = perm;
  return Object.keys(out).length ? out : undefined;
}

export const SUPPORT_MAX_ERRORS = 5;

/** Up to 5 recent browser errors: message and page path only, scrubbed again here (the browser already did). */
function sanitizeErrors(raw: unknown): SupportClientError[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: SupportClientError[] = [];
  for (const e of raw.slice(-SUPPORT_MAX_ERRORS)) {
    if (typeof e !== 'object' || e === null) continue;
    const r = e as Record<string, unknown>;
    const message = text(r.message, 200);
    const at = typeof r.at === 'string' && !Number.isNaN(Date.parse(r.at)) ? new Date(r.at).toISOString() : undefined;
    if (!message || !at) continue;
    const where = text(r.where, 80);
    out.push({ message: scrubText(message), at, ...(where ? { where: scrubText(where.split(/[?#]/)[0]) } : {}) });
  }
  return out.length ? out : undefined;
}

/** Keeps only the known diagnostic fields, each short and typed; anything else the browser sends is dropped. */
export function sanitizeContext(raw: unknown): SupportContext | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const c = raw as Record<string, unknown>;
  const out: SupportContext = {};
  const page = PAGES.find((p) => p === c.page);
  if (page) out.page = page;
  if (typeof c.sessionId === 'string' && OBJECT_ID_RE.test(c.sessionId)) out.sessionId = c.sessionId;
  const role = ROLES.find((r) => r === c.role);
  if (role) out.role = role;
  for (const [key, max] of [['browser', 60], ['os', 60], ['device', 20], ['screen', 20], ['language', 20]] as const) {
    const v = text(c[key], max);
    if (v) out[key] = v;
  }
  if (typeof c.online === 'boolean') out.online = c.online;
  const checks = sanitizeChecks(c.checks);
  if (checks) out.checks = checks;
  const errors = sanitizeErrors(c.errors);
  if (errors) out.errors = errors;
  return Object.keys(out).length ? out : undefined;
}

export function parseCreate(raw: unknown): Parsed<CreateInput> {
  if (typeof raw !== 'object' || raw === null) return { error: 'Write a message first' };
  const b = raw as Record<string, unknown>;
  const body = parseBody(b.body);
  if (!body.value) return { error: body.error };
  if (b.replyEmail !== undefined && b.replyEmail !== '' && !realEmail(b.replyEmail)) return { error: 'Enter a valid email address' };
  const replyEmail = realEmail(b.replyEmail);
  const context = sanitizeContext(b.context);
  return { value: { body: body.value, ...(context ? { context } : {}), ...(replyEmail ? { replyEmail } : {}) } };
}

/** A signed-in account (not a guest made on the fly in the green room): the panel never asks them for an email. */
export function isSignedInAccount(account: { provider?: string } | null): boolean {
  return Boolean(account && account.provider !== 'guest');
}

/**
 * The address the account signs in with. Only a guest identity (*.invalid)
 * is refused: unlike a typed address the person owns this one, so a test
 * domain on a dev account still counts (send mode refuses reserved domains
 * itself; outbox mode only writes files).
 */
function accountAddress(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const email = raw.trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 200 || email.endsWith('.invalid')) return undefined;
  return email;
}

/** The address the team's reply also goes to: a signed-in account's own email first, then one they typed. */
export function replyAddress(account: { email?: string; provider?: string } | null, typed?: string): string | undefined {
  if (account && isSignedInAccount(account)) {
    const own = accountAddress(account.email);
    if (own) return own;
  }
  return typed;
}

export type AppendRefusal = 'too-many';

/** A closed thread reopens when the person writes again; a very long one asks them to start fresh. */
export function appendAllowed(thread: { messages: { from: string }[] }): AppendRefusal | null {
  return thread.messages.length >= SUPPORT_MAX_MESSAGES ? 'too-many' : null;
}

/** Email the team for a new thread always; for a follow-up only once the last email is older than the gap. */
export function shouldNotifyTeam(input: { isNew: boolean; teamNotifiedAt?: Date | null; now: Date }): boolean {
  if (input.isNew || !input.teamNotifiedAt) return true;
  return input.now.getTime() - input.teamNotifiedAt.getTime() >= TEAM_NOTIFY_GAP_MS;
}

/** The diagnostics as the lines the team reads (and the person saw before sending). */
export function contextLines(c: SupportContext | undefined): string[] {
  if (!c) return ['No diagnostics attached (the person turned them off).'];
  const yesNo = (v: boolean | null | undefined) => (v === true ? 'yes' : v === false ? 'no' : 'not checked');
  const lines: string[] = [];
  if (c.page) lines.push(`Page: ${c.page}`);
  if (c.role) lines.push(`Role: ${c.role}`);
  if (c.sessionId) lines.push(`Session: ${c.sessionId}`);
  if (c.browser) lines.push(`Browser: ${c.browser}`);
  if (c.os) lines.push(`System: ${c.os}`);
  if (c.device) lines.push(`Device: ${c.device}`);
  if (c.screen) lines.push(`Screen: ${c.screen}`);
  if (c.language) lines.push(`Language: ${c.language}`);
  if (c.online !== undefined) lines.push(`Online: ${c.online ? 'yes' : 'no'}`);
  const k = c.checks;
  if (k) {
    if ('camera' in k) lines.push(`Camera working: ${yesNo(k.camera)}`);
    if ('micHeard' in k) lines.push(`Mic heard sound: ${yesNo(k.micHeard)}`);
    if ('headphones' in k) lines.push(`Headphones: ${yesNo(k.headphones)}`);
    if (typeof k.uplinkMbps === 'number') lines.push(`Upload speed: ${k.uplinkMbps} Mbps`);
    if (k.permission) lines.push(`Camera/mic permission: ${k.permission}`);
  }
  for (const e of c.errors ?? []) lines.push(`Browser error: ${e.message}${e.where ? ` on ${e.where}` : ''} at ${e.at.slice(11, 19)} UTC`);
  return lines;
}
