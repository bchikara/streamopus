/**
 * Trust and safety, the rules only (no database): what a report and a DMCA
 * notice must carry, what a counter-notice must carry, when restored content
 * may come back, when an account is a repeat infringer, and which requests a
 * "view as user" session may make. Pinned by utils/__checks__/trust-rules.check.ts.
 *
 * Reports (YouTube and Vimeo): a reason from a short list, optional details
 * and an optional email; copyright goes to the DMCA form instead, which asks
 * for every element 17 USC 512(c)(3)(A) lists. A counter-notice asks for the
 * elements of 512(g)(3); the material may come back 10 to 14 business days
 * after it reaches the complainant unless they say they filed suit (512(g)(2)(C)).
 * The legal wording around these fields is a placeholder for the owner and
 * counsel (docs/OWNER_ACTIONS.md).
 */

export const REPORT_REASONS = ['copyright', 'harassment', 'illegal', 'spam', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export const isReportReason = (v: unknown): v is ReportReason => typeof v === 'string' && (REPORT_REASONS as readonly string[]).includes(v);

/** What a report can point at: a webinar watch or registration page, a review link, a podcast episode or feed, or any other link. */
export const TARGET_KINDS = ['webinar', 'review', 'episode', 'podcast', 'link'] as const;
export type TargetKind = (typeof TARGET_KINDS)[number];

export const DETAILS_MAX = 2000;
export const EMAIL_MAX = 254;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

export const isEmail = (v: unknown): v is string => typeof v === 'string' && v.length <= EMAIL_MAX && EMAIL_RE.test(v.trim());
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\u0000/g, '').trim().slice(0, max) : '');

export interface ReportInput { reason: ReportReason; details: string; email: string | null }
export type Checked<T> = { ok: true; value: T } | { ok: false; field: string; message: string };

/** The body of POST /api/trust/reports, checked. Only the listed fields are read (no mass assignment). */
export function checkReport(body: unknown): Checked<ReportInput> {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  if (!isReportReason(b.reason)) return { ok: false, field: 'reason', message: 'Pick a reason.' };
  const details = text(b.details, DETAILS_MAX);
  if (b.reason === 'other' && details.length < 10) return { ok: false, field: 'details', message: 'Tell us a little about what is wrong.' };
  const email = typeof b.email === 'string' && b.email.trim() ? b.email.trim().toLowerCase() : null;
  if (email !== null && !isEmail(email)) return { ok: false, field: 'email', message: 'That email address does not look right.' };
  return { ok: true, value: { reason: b.reason, details, email } };
}

/** The 512(c)(3)(A) elements, as fields of the notice form. */
export interface DmcaNoticeInput {
  name: string; address: string; phone: string; email: string;
  /** (ii) the copyrighted work claimed to be infringed. */
  work: string;
  /** (iii) where the material is: one or more links on Cue. */
  urls: string[];
  /** (v) good-faith belief that the use is not authorised. */
  goodFaith: true;
  /** (vi) the information is accurate and, under penalty of perjury, the sender is authorised to act. */
  accurate: true;
  /** (i) a physical or electronic signature: the full name typed. */
  signature: string;
  /** Acting for the owner rather than as the owner. */
  onBehalfOf: string;
}

export const URLS_MAX = 20;

/** Pulls up to URLS_MAX http(s) links out of an array or a newline-separated string. */
export function linksOf(v: unknown): string[] {
  const raw = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/\s+/) : [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const s = item.trim();
    if (!s) continue;
    try { const u = new URL(s); if ((u.protocol === 'https:' || u.protocol === 'http:') && s.length <= 2048 && !out.includes(s)) out.push(s); } catch { /* not a link */ }
    if (out.length >= URLS_MAX) break;
  }
  return out;
}

const sameName = (a: string, b: string): boolean => a.trim().toLowerCase().replace(/\s+/g, ' ') === b.trim().toLowerCase().replace(/\s+/g, ' ');

/** The body of POST /api/trust/dmca, checked against 512(c)(3)(A). */
export function checkDmcaNotice(body: unknown): Checked<DmcaNoticeInput> {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const name = text(b.name, 120);
  if (name.length < 2) return { ok: false, field: 'name', message: 'Your full legal name is needed.' };
  const address = text(b.address, 400);
  if (address.length < 8) return { ok: false, field: 'address', message: 'A postal address is needed.' };
  const phone = text(b.phone, 40);
  if (!/^[+()\d][\d\s().-]{5,}$/.test(phone)) return { ok: false, field: 'phone', message: 'A phone number is needed.' };
  const email = text(b.email, EMAIL_MAX).toLowerCase();
  if (!isEmail(email)) return { ok: false, field: 'email', message: 'An email address is needed.' };
  const work = text(b.work, DETAILS_MAX);
  if (work.length < 10) return { ok: false, field: 'work', message: 'Describe the copyrighted work.' };
  const urls = linksOf(b.urls);
  if (!urls.length) return { ok: false, field: 'urls', message: 'Add at least one link to the material on Cue.' };
  if (b.goodFaith !== true) return { ok: false, field: 'goodFaith', message: 'The good-faith statement is required.' };
  if (b.accurate !== true) return { ok: false, field: 'accurate', message: 'The accuracy and authority statement is required.' };
  const signature = text(b.signature, 120);
  if (!sameName(signature, name)) return { ok: false, field: 'signature', message: 'Type your full name exactly as above to sign.' };
  return { ok: true, value: { name, address, phone, email, work, urls, goodFaith: true, accurate: true, signature, onBehalfOf: text(b.onBehalfOf, 200) } };
}

/** The 512(g)(3) elements of a counter-notice. */
export interface CounterNoticeInput {
  name: string; address: string; phone: string; email: string;
  /** (B) good-faith belief, under penalty of perjury, that it was removed by mistake or misidentification. */
  mistake: true;
  /** (D) consent to the jurisdiction of the federal court and to accept service from the complainant. */
  consent: true;
  explanation: string;
  signature: string;
}

export function checkCounterNotice(body: unknown): Checked<CounterNoticeInput> {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const name = text(b.name, 120);
  if (name.length < 2) return { ok: false, field: 'name', message: 'Your full legal name is needed.' };
  const address = text(b.address, 400);
  if (address.length < 8) return { ok: false, field: 'address', message: 'A postal address is needed.' };
  const phone = text(b.phone, 40);
  if (!/^[+()\d][\d\s().-]{5,}$/.test(phone)) return { ok: false, field: 'phone', message: 'A phone number is needed.' };
  const email = text(b.email, EMAIL_MAX).toLowerCase();
  if (!isEmail(email)) return { ok: false, field: 'email', message: 'An email address is needed.' };
  if (b.mistake !== true) return { ok: false, field: 'mistake', message: 'The statement under penalty of perjury is required.' };
  if (b.consent !== true) return { ok: false, field: 'consent', message: 'Consent to jurisdiction is required.' };
  const explanation = text(b.explanation, DETAILS_MAX);
  if (explanation.length < 10) return { ok: false, field: 'explanation', message: 'Say why the removal was a mistake.' };
  const signature = text(b.signature, 120);
  if (!sameName(signature, name)) return { ok: false, field: 'signature', message: 'Type your full name exactly as above to sign.' };
  return { ok: true, value: { name, address, phone, email, mistake: true, consent: true, explanation, signature } };
}

const DAY_MS = 86_400_000;

/** `n` business days (Monday to Friday, UTC) after `from`. Public holidays are not counted out: counsel may lengthen it. */
export function addBusinessDays(from: Date, n: number): Date {
  const d = new Date(from.getTime());
  let left = n;
  while (left > 0) {
    d.setTime(d.getTime() + DAY_MS);
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) left--;
  }
  return d;
}

/** The earliest restore after a counter-notice is forwarded (512(g)(2)(C): not less than 10 business days). */
export const COUNTER_WAIT_BUSINESS_DAYS = 10;
export const restoreNotBefore = (forwardedAt: Date): Date => addBusinessDays(forwardedAt, COUNTER_WAIT_BUSINESS_DAYS);

/**
 * Repeat infringers (512(i)(1)(A)): an account with this many upheld DMCA
 * strikes in the window is suspended. A strike lifted by a counter-notice
 * that ended in a restore does not count. The policy numbers are the owner's
 * to confirm (docs/OWNER_ACTIONS.md).
 */
export const REPEAT_INFRINGER_STRIKES = 3;
export const STRIKE_WINDOW_DAYS = 365;
export const strikeSince = (now: number): Date => new Date(now - STRIKE_WINDOW_DAYS * DAY_MS);
export const isRepeatInfringer = (strikes: number): boolean => strikes >= REPEAT_INFRINGER_STRIKES;

/** Staff actions on a report. */
export const REPORT_ACTIONS = ['dismiss', 'takedown', 'warn', 'suspend'] as const;
export type ReportAction = (typeof REPORT_ACTIONS)[number];
export const isReportAction = (v: unknown): v is ReportAction => typeof v === 'string' && (REPORT_ACTIONS as readonly string[]).includes(v);

/** A staff note on an action: required for anything but dismiss, so the audit log says why. */
export function checkStaffNote(action: string, note: unknown): Checked<string> {
  const n = text(note, 1000);
  if (action !== 'dismiss' && n.length < 3) return { ok: false, field: 'note', message: 'Add a short note on why.' };
  return { ok: true, value: n };
}

/** "View as user": at most this long, read only. */
export const VIEW_AS_MINUTES = 15;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
/** The only writes a view-as session may send: ending it, and the refresh that hands the staff member's own sign-in back. */
const VIEW_AS_EXITS = new Set(['/api/auth/view-as/end', '/api/auth/refresh']);

/** Whether a request made with a view-as sign-in may go through. Everything that is not a read is refused. */
export function viewAsAllows(method: string, path: string): boolean {
  if (SAFE_METHODS.has(method.toUpperCase())) return true;
  return method.toUpperCase() === 'POST' && VIEW_AS_EXITS.has(path.split('?')[0].replace(/\/+$/, ''));
}

/** A Cue link a report or notice points at, recognised by its path. */
export type CueLink =
  | { kind: 'webinar'; token: string }
  | { kind: 'register'; publicId: string }
  | { kind: 'review'; token: string }
  | { kind: 'episode'; slug: string; guid: string }
  | { kind: 'podcast'; slug: string };

/** Reads a link to a Cue page or feed; null for anything else (staff resolve those by hand). */
export function parseCueLink(raw: string): CueLink | null {
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  const p = u.pathname.replace(/\/+$/, '');
  let m = /^\/watch\/([A-Za-z0-9_-]{16,128})$/.exec(p);
  if (m) return { kind: 'webinar', token: m[1] };
  m = /^\/register\/([A-Za-z0-9_-]{4,64})$/.exec(p);
  if (m) return { kind: 'register', publicId: m[1] };
  m = /^\/review\/([A-Za-z0-9_-]{16,128})$/.exec(p);
  if (m) return { kind: 'review', token: m[1] };
  m = /^\/api\/pod\/([A-Za-z0-9_-]{8,32})\/e\/([0-9a-f-]{36})(?:\.[a-z0-9]{2,4}|\/[a-z]+\.[a-z0-9]{2,5})?$/.exec(p);
  if (m) return { kind: 'episode', slug: m[1], guid: m[2] };
  m = /^\/api\/pod\/([A-Za-z0-9_-]{8,32})(?:\/feed\.xml)?$/.exec(p);
  if (m) return { kind: 'podcast', slug: m[1] };
  return null;
}

/** The words people see where taken-down or suspended content used to be. */
export const REMOVED = {
  takedown: 'This content was removed after a report.',
  suspended: 'This page is not available.',
} as const;

/** Plans staff may comp, and for how long at most. */
export const COMP_MAX_DAYS = 366;

/** What the sign-in page says to a suspended account (after the password is proven). */
export const SUSPENDED_SIGNIN = 'This account is paused. If you think this is a mistake, write to support from the contact page.';
