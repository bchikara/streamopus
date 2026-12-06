/**
 * The words for a publishing account's health (Buffer's disconnected-channel
 * banner, Later's "Reconnect" chip and expiry warning): one calm line per
 * affected account, what happens to its posts, the next step. No error codes,
 * no retry counts. Pure, so lib/social/__checks__/health.check.mjs pins them.
 */

export type HealthPlatform = 'youtube' | 'tiktok' | 'instagram' | 'facebook' | 'linkedin' | 'x';
export type HealthState = 'ok' | 'reconnect' | 'expiring';

export interface AccountHealth {
  id: string; platform: HealthPlatform; name: string; state: HealthState;
  /** Plain words, only for 'reconnect'. */
  reason?: string;
  /** When the sign-in ends ('expiring'). */
  endsAt?: string;
  /** Posts still to go out, held until reconnected, and failed in the last 7 days. */
  pending: number; held: number; failed: number;
}

const NAME: Record<HealthPlatform, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', x: 'X' };
export const platformName = (p: HealthPlatform): string => NAME[p];

const sentence = (s: string) => {
  const t = s.trim();
  return !t ? '' : /[.!?]$/.test(t) ? t : `${t}.`;
};

/** "Friday, Dec 12". */
export function dayText(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
}

/** The posts this account is keeping back, in words; empty when none. */
function waitingText(n: number): string {
  if (n <= 0) return '';
  return n === 1 ? '1 post is waiting; it goes out once you reconnect.' : `${n} posts are waiting; they go out once you reconnect.`;
}

/** One line for the account's row on Publish; empty when it is fine. */
export function healthLine(a: AccountHealth): string {
  const on = NAME[a.platform];
  if (a.state === 'reconnect') {
    return [`Reconnect ${on} to keep posting.`, sentence(a.reason ?? ''), waitingText(a.held + a.pending)].filter(Boolean).join(' ');
  }
  if (a.state === 'expiring') {
    const when = a.endsAt ? `ends ${dayText(a.endsAt)}` : 'ends soon';
    return `${on} sign-in ${when}. Reconnect now so ${a.pending > 0 ? 'scheduled posts keep going out' : 'posting keeps working'}.`;
  }
  return '';
}

/** Accounts that need the person, the ones that already stopped first. */
export function needsAttention(list: AccountHealth[]): AccountHealth[] {
  const rank = (a: AccountHealth) => (a.state === 'reconnect' ? 0 : 1);
  return list.filter((a) => a.state !== 'ok').sort((x, y) => rank(x) - rank(y));
}

export interface ReturnQuery { s: string | null; connected: string | null; name: string | null; platform: string | null; error: string | null }

/** The line after coming back from the platform's sign-in (?s=reconnected&...), or null when the address does not carry one. */
export function resolvedLine(q: ReturnQuery): { ok: boolean; text: string } | null {
  if (q.s !== 'reconnected') return null;
  if (q.error) return { ok: false, text: sentence(q.error) };
  const p = q.connected ?? q.platform;
  const known = p && p in NAME ? NAME[p as HealthPlatform] : '';
  const who = q.name || known || 'your account';
  return { ok: true, text: `Reconnected ${who}. Held posts are on their way.` };
}
