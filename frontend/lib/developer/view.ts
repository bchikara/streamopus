/**
 * Settings > Developer, the words and rules only (no React, no network), so
 * frontend lib/developer/__checks__/developer-view.check.mjs can pin them:
 * how a key is shown once it is made, its state chip, "last used" in plain
 * words, the permission groups of the create form, and a delivery's line in
 * the log.
 */

export type KeyState = 'active' | 'revoked' | 'expired';
export type KeyKind = 'personal' | 'workspace';

export interface KeyView {
  id: string; name: string; kind: KeyKind; prefix: string; last4: string; scopes: string[]; role: 'viewer' | 'editor';
  state: KeyState; expiresAt: string | null; revokedAt: string | null; createdAt: string; lastUsedAt: string | null; lastUsedCountry: string | null;
  createdBy: { id: string; name: string }; mine: boolean;
}

export interface EndpointView {
  id: string; url: string; description: string; events: string[]; enabled: boolean; disabledReason: string | null;
  secretLast4: string; failingSince: string | null; lastDeliveryAt: string | null; lastStatus: number | null; createdAt: string;
}

export interface DeliveryView {
  id: string; eventId: string; eventType: string; test: boolean; status: 'pending' | 'retrying' | 'succeeded' | 'failed'; createdAt: string;
  nextAttemptAt: string | null; attempts: DeliveryAttempt[]; lastResponse: string;
  /** The exact JSON body sent. */
  payload: string;
}

export interface DeliveryAttempt { at: string; status: number | null; error?: string; durationMs: number; manual?: boolean }

/** The body as sent, indented for reading; anything that is not JSON is shown as it came. */
export function prettyPayload(raw: string): string {
  try { return JSON.stringify(JSON.parse(raw), null, 2); } catch { return raw; }
}

/** One attempt in plain words: "Resent · Answered 200 · 140 ms" or "Attempt · No answer within 10 s". */
export function attemptLine(a: DeliveryAttempt): string {
  const who = a.manual ? 'Resent' : 'Sent';
  const answer = a.status === null ? (a.error ?? 'No answer') : `Answered ${a.status}`;
  return `${who} · ${answer} · ${a.durationMs < 1000 ? `${a.durationMs} ms` : `${(a.durationMs / 1000).toFixed(1)} s`}`;
}

/** The key as listed once it is made: Stripe's prefix and last four, never more. */
export const maskedKey = (k: Pick<KeyView, 'prefix' | 'last4'>): string => `${k.prefix}…${k.last4}`;

/** What each permission lets a key do, grouped as the create form shows them. */
export const SCOPE_GROUPS: ReadonlyArray<{ title: string; scopes: ReadonlyArray<{ id: string; label: string; write?: boolean; admin?: boolean }> }> = [
  {
    title: 'Read',
    scopes: [
      { id: 'shows:read', label: 'Shows' }, { id: 'sessions:read', label: 'Sessions' }, { id: 'recordings:read', label: 'Recordings and download links' },
      { id: 'transcripts:read', label: 'Transcripts' }, { id: 'clips:read', label: 'Clips and moment scores' }, { id: 'posts:read', label: 'Posts and results' },
    ],
  },
  {
    title: 'Write',
    scopes: [
      { id: 'posts:write', label: 'Schedule posts from clips', write: true },
      { id: 'webhooks:manage', label: 'Manage webhooks', write: true, admin: true },
    ],
  },
];

/** Which permissions this person may tick: viewers read only; webhooks need an owner or admin. */
export function scopeAllowed(s: { write?: boolean; admin?: boolean }, me: { canWrite: boolean; canWorkspaceKeys: boolean }): boolean {
  if (s.admin) return me.canWorkspaceKeys;
  if (s.write) return me.canWrite;
  return true;
}

export const EXPIRY_LABEL = (days: number | 'never'): string => (days === 'never' ? 'Never' : days === 365 ? '1 year' : `${days} days`);

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** "Just now", "5 min ago", "3 h ago", "2 days ago", else the date. */
export function ago(iso: string | null, now: number): string {
  if (!iso) return 'Never';
  const ms = now - new Date(iso).getTime();
  if (ms < MIN) return 'Just now';
  if (ms < HOUR) return `${Math.floor(ms / MIN)} min ago`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)} h ago`;
  if (ms < 30 * DAY) { const d = Math.floor(ms / DAY); return `${d} ${d === 1 ? 'day' : 'days'} ago`; }
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

/** Last use with the country, for the key row ("Used 5 min ago from DE"). */
export function lastUsedLine(k: Pick<KeyView, 'lastUsedAt' | 'lastUsedCountry'>, now: number): string {
  if (!k.lastUsedAt) return 'Never used';
  return `Used ${ago(k.lastUsedAt, now).toLowerCase()}${k.lastUsedCountry ? ` from ${k.lastUsedCountry}` : ''}`;
}

/** The chip on a key row; null for an active key with no end in sight. */
export function keyChip(k: Pick<KeyView, 'state' | 'expiresAt'>, now: number): { label: string; danger: boolean } | null {
  if (k.state === 'revoked') return { label: 'Revoked', danger: false };
  if (k.state === 'expired') return { label: 'Expired', danger: false };
  if (!k.expiresAt) return null;
  const left = new Date(k.expiresAt).getTime() - now;
  if (left < 7 * DAY) { const d = Math.max(1, Math.ceil(left / DAY)); return { label: `Expires in ${d} ${d === 1 ? 'day' : 'days'}`, danger: false }; }
  return { label: `Expires ${new Date(k.expiresAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`, danger: false };
}

/** One delivery's line in the log: what, how it went, in plain words. */
export function deliveryLine(d: Pick<DeliveryView, 'status' | 'attempts' | 'nextAttemptAt'>, now: number): string {
  const last = d.attempts[d.attempts.length - 1];
  const answer = last ? (last.status === null ? (last.error ?? 'No answer') : `Answered ${last.status}`) : '';
  const tries = d.attempts.length === 1 ? '1 attempt' : `${d.attempts.length} attempts`;
  if (d.status === 'succeeded') return `Delivered · ${answer} · ${tries}`;
  if (d.status === 'failed') return `Failed · ${answer} · ${tries}`;
  if (d.status === 'retrying') {
    const wait = d.nextAttemptAt ? Math.max(0, new Date(d.nextAttemptAt).getTime() - now) : 0;
    const when = wait < MIN ? 'in under a minute' : wait < HOUR ? `in ${Math.ceil(wait / MIN)} min` : `in ${Math.ceil(wait / HOUR)} h`;
    return `Trying again ${when} · ${answer}`;
  }
  return 'Sending…';
}

/** The endpoint's health line, calm unless something is actually wrong. */
export function endpointLine(e: Pick<EndpointView, 'enabled' | 'disabledReason' | 'failingSince' | 'lastDeliveryAt' | 'lastStatus'>, now: number): { text: string; problem: boolean } {
  if (!e.enabled) return { text: e.disabledReason ?? 'Turned off', problem: Boolean(e.disabledReason) };
  if (e.failingSince) return { text: `Failing since ${ago(e.failingSince, now).toLowerCase()}`, problem: true };
  if (!e.lastDeliveryAt) return { text: 'No events sent yet', problem: false };
  return { text: `Last event ${ago(e.lastDeliveryAt, now).toLowerCase()}${e.lastStatus ? ` · ${e.lastStatus}` : ''}`, problem: false };
}

export const EVENT_LABEL: Record<string, string> = {
  'recording.ready': 'A recording is ready', 'transcript.ready': 'A transcript is ready', 'clips.ready': 'Clips were found',
  'post.published': 'A post went out', 'post.failed': 'A post failed', ping: 'Test event',
  'webinar.registered': 'Someone registered for a webinar', 'webinar.attended': 'A registrant attended', 'webinar.replay_viewed': 'A registrant watched the replay', 'webinar.no_show': 'A registrant did not attend',
};
