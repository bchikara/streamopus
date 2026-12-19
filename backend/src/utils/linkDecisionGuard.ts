import { createHash } from 'crypto';

/**
 * Review-link approvals by people without an account (security review L14).
 * Such a reviewer is known by a key their browser makes, so clearing it would
 * let one link holder decide again as someone new. Rules for those decisions:
 *
 * - one decision per browser per approval: a browser that decided keeps a
 *   cookie with its key, and a different key from that browser is refused (the
 *   same key may change its mind);
 * - at most MAX_PER_SOURCE different anonymous reviewers per approval round
 *   from one network address (an office behind one address still has room);
 * - a name is required (the controller refuses without one), and the owner
 *   sees every decision with that name.
 *
 * Signed-in link holders decide as their account and are not limited here.
 */

export const MAX_PER_SOURCE = 3;
export const DECIDED_COOKIE = 'cue_review_decided';

export interface PriorLinkDecision { key: string; name?: string; src?: string }
export type GuardVerdict = { ok: true } | { ok: false; status: number; message: string };

/** The network address as stored on a decision: hashed with the approval's id, never the address itself. */
export const sourceOf = (approvalId: string, ip: string): string =>
  createHash('sha256').update(`cue-approval-src:${approvalId}:${ip}`).digest('hex').slice(0, 32);

/** Cookie value: which approval round this browser decided in, and as which key. */
export const decidedCookieValue = (approvalId: string, round: number, key: string): string => `${approvalId}.${round}.${key}`;

/** The key this browser decided with in this approval round, or null (no cookie, or another round). */
export function browserKeyOf(cookie: unknown, approvalId: string, round: number): string | null {
  if (typeof cookie !== 'string' || cookie.length > 200) return null;
  const prefix = `${approvalId}.${round}.`;
  return cookie.startsWith(prefix) && cookie.length > prefix.length ? cookie.slice(prefix.length) : null;
}

export function linkDecisionVerdict(input: { links: PriorLinkDecision[]; key: string; src: string; browserKey: string | null }): GuardVerdict {
  const { links, key, src, browserKey } = input;
  if (browserKey && browserKey !== key) {
    const earlier = links.find((l) => l.key === browserKey);
    return { ok: false, status: 409, message: earlier?.name ? `This browser already decided as ${earlier.name}. Only one decision per browser.` : 'This browser already decided on this review. Only one decision per browser.' };
  }
  if (links.some((l) => l.key === key)) return { ok: true };
  const others = new Set(links.filter((l) => l.src === src && l.key !== key).map((l) => l.key));
  if (others.size >= MAX_PER_SOURCE) return { ok: false, status: 429, message: 'Several people already decided from this network. Sign in to Cue to add your decision.' };
  return { ok: true };
}
