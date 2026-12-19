/**
 * Recording consent rules (tracker adv-gdpr). Everyone who is recorded agrees
 * first, once per session: a guest agrees with the line below when they join
 * (the green room's Join button) or, if they have not, when the host brings
 * them on stage (they stay backstage until they press "Join the stage"). The
 * host agrees by starting the take in their own session. A take does not
 * start while anyone on stage has not agreed.
 *
 * Pure, so __checks__/recording-consent.check.ts runs it with nothing started.
 * The text is versioned: a changed wording gets a new version, and each
 * record keeps the exact text the person saw.
 */

export const CONSENT_VERSION = 'rec-2026-11-25';
export const HOST_CONSENT_VERSION = 'host-2026-11-25';

/** The one line a guest sees before they are recorded. */
export function consentLine(hostName: string): string {
  const host = hostName.trim() && hostName.trim().toLowerCase() !== 'someone' ? hostName.trim() : 'the host';
  return `This show is recorded. By joining the stage you agree to be recorded and to ${host}'s use of the recording.`;
}

/** What the host's own record says: starting a take in their own session is their agreement. */
export const HOST_CONSENT_TEXT = 'Host started a recording in their own session.';

/** A host's link to their own terms for guests: https only, short, or nothing. */
export function cleanTermsUrl(value: unknown): string | null | undefined {
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > 300) return undefined;
  try {
    const u = new URL(value.trim());
    return u.protocol === 'https:' && !u.username && !u.password ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The country a CDN in front of the server put on the request (Cloudflare's
 * cf-ipcountry, Vercel's x-vercel-ip-country), two letters, or nothing. The
 * raw IP address is never stored with a consent.
 */
export function countryFrom(headers: Record<string, string | string[] | undefined>): string | undefined {
  for (const name of ['cf-ipcountry', 'x-vercel-ip-country']) {
    const raw = headers[name];
    const v = (Array.isArray(raw) ? raw[0] : raw)?.trim().toUpperCase();
    if (v && /^[A-Z]{2}$/.test(v) && v !== 'XX' && v !== 'T1') return v;
  }
  return undefined;
}

/** Bringing guests on: who goes straight on stage, who is asked first (held backstage). */
export function splitForStage(guests: string[], consented: ReadonlySet<string>): { on: string[]; ask: string[] } {
  const on: string[] = [];
  const ask: string[] = [];
  for (const g of guests) (consented.has(g) ? on : ask).push(g);
  return { on, ask };
}

/**
 * Everyone who still has to agree: guests asked onto the stage, and anyone
 * already on stage without a record (put there before consent existed, or by
 * a seat hand-over). The host never: their record is made when the take starts.
 */
export function needingConsent(o: { hostId: string; stage: string[]; asked: string[]; guests: string[]; consented: ReadonlySet<string> }): string[] {
  const guests = new Set(o.guests);
  const out: string[] = [];
  for (const id of [...o.asked, ...o.stage]) {
    if (id === o.hostId || !guests.has(id) || o.consented.has(id) || out.includes(id)) continue;
    out.push(id);
  }
  return out;
}

/** On-stage people blocking a take (asked-but-backstage guests are not recorded, so they never block). */
export function blockingTake(stage: string[], needConsent: string[]): string[] {
  return needConsent.filter((id) => stage.includes(id));
}

/** "Waiting for Sam to agree to be recorded", for one or several people. */
export function waitingMessage(names: string[]): string {
  const clean = names.map((n) => n.trim() || 'a guest');
  if (clean.length === 0) return '';
  const who = clean.length === 1 ? clean[0] : clean.length === 2 ? `${clean[0]} and ${clean[1]}` : `${clean.slice(0, -1).join(', ')} and ${clean[clean.length - 1]}`;
  return `Waiting for ${who} to agree to be recorded.`;
}

/** What is left of a consent record once the guest who gave it deletes their account. */
export const ANONYMISED_NAME = 'Deleted guest';
