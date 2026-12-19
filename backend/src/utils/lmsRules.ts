import { createHash, randomBytes } from 'crypto';
import type { PlanId } from '../config/plans';

/**
 * Export for LMS (adv-scorm-lms), the rules only (no database, no network), so
 * every decision is checked in `__checks__/lms-rules.check.ts`.
 *
 * A package is a SCORM zip of one finished video: an edit's export or a
 * webinar's replay. Two ways to carry the video:
 * - 'embedded': the MP4 is inside the zip. Works offline and forever, but the
 *   zip is as large as the video and many LMSs cap uploads (often 100-500 MB).
 * - 'streamed': the zip holds only the player; the video plays from a Cue link
 *   that ends on a date the creator picks and can be revoked. Small zip, but
 *   the link is a bearer link: any learner can copy it out of the page. So it
 *   is refused for anything private (PRIVATE_WHY).
 */

export const SCORM_VERSIONS = ['scorm12', 'scorm2004'] as const;
export type ScormVersion = (typeof SCORM_VERSIONS)[number];
export const HOSTING_MODES = ['embedded', 'streamed'] as const;
export type HostingMode = (typeof HOSTING_MODES)[number];

/** Completed when this share of the video was watched (Articulate's "percentage viewed" default is 100; 90 forgives skipped credits). */
export const DEFAULT_PASS_PERCENT = 90;
export const MIN_PASS_PERCENT = 10;
export const MAX_PASS_PERCENT = 100;
/** Days a streamed package's link works (revocable any time). A year stays a choice; the default is 90 (security sweep 2026-12-17). */
export const STREAM_DAYS = [30, 90, 365] as const;
export const DEFAULT_STREAM_DAYS = 90;
/** Quiz questions answered right needed to pass (the webinar's quiz polls), when a quiz is in the package. */
export const QUIZ_PASS_PERCENT = 70;
/** Plans with Export for LMS (owner decision, docs/OWNER_ACTIONS.md 3.31). */
export const LMS_PLANS: readonly PlanId[] = ['business'];
/** Above this an embedded package gets the size warning. */
export const SIZE_WARN_BYTES = 100 * 1024 * 1024;
/** A built zip is kept this long for download; a streamed package's link lives on its own date. */
export const PACKAGE_KEEP_DAYS = 7;
export const MAX_TITLE = 200;
/** Packages per export or webinar a person can hold at once. */
export const MAX_PACKAGES_PER_SOURCE = 20;

/**
 * The public address a streamed package plays from. Never the request's Host
 * header (a forged one would be baked into a package handed to an LMS):
 * PUBLIC_API_URL, else in development the API on this machine; in
 * production without it, null and streamed packages are refused.
 */
export function lmsStreamBase(configured: string, production: boolean, port: number): string | null {
  const base = configured.trim().replace(/\/+$/, '');
  if (base) return base;
  return production ? null : `http://localhost:${port}`;
}

export interface LmsOptions {
  version: ScormVersion;
  mode: HostingMode;
  passPercent: number;
  streamDays: number;
  quiz: boolean;
}

const oneOf = <T extends string>(v: unknown, list: readonly T[]): T | null => (list.includes(v as T) ? (v as T) : null);

/** The creator's choices from a request body, or the reason they cannot be used. */
export function readLmsOptions(body: Record<string, unknown>): LmsOptions | string {
  const version = body.version === undefined ? 'scorm12' : oneOf(body.version, SCORM_VERSIONS);
  if (!version) return 'Choose SCORM 1.2 or SCORM 2004.';
  const mode = body.mode === undefined ? 'embedded' : oneOf(body.mode, HOSTING_MODES);
  if (!mode) return 'Choose whether the video goes inside the package or plays from Cue.';
  const pass = body.passPercent === undefined ? DEFAULT_PASS_PERCENT : Number(body.passPercent);
  if (!Number.isInteger(pass) || pass < MIN_PASS_PERCENT || pass > MAX_PASS_PERCENT) return `Completion must be a whole percent from ${MIN_PASS_PERCENT} to ${MAX_PASS_PERCENT}.`;
  const days = body.streamDays === undefined ? DEFAULT_STREAM_DAYS : Number(body.streamDays);
  if (!(STREAM_DAYS as readonly number[]).includes(days)) return 'The streaming link can last 30, 90 or 365 days.';
  if (body.quiz !== undefined && typeof body.quiz !== 'boolean') return 'Quiz must be on or off.';
  return { version, mode, passPercent: pass, streamDays: days, quiz: body.quiz === true };
}

/** Why a video counts as private for a streamed link: a learner could pass the link on. */
export type PrivateReason = 'meeting' | 'rehearsal' | 'paid' | 'members' | 'watermark' | 'review';
export const PRIVATE_WHY: Readonly<Record<PrivateReason, string>> = {
  meeting: 'It was recorded in a team meeting.',
  rehearsal: 'It was recorded in a private rehearsal.',
  paid: 'The webinar sells tickets or its replay.',
  members: 'The webinar is for members only.',
  watermark: 'The webinar marks each viewer with a watermark.',
  review: 'It still needs approval before it can leave the workspace.',
};

export type Verdict = { ok: true } | { ok: false; why: string };

/**
 * Streamed mode puts a playable link in a file that every learner's browser
 * reads. Refused for anything private: put the video inside the package
 * instead (the LMS then controls who sees it).
 */
export function streamVerdict(reasons: readonly PrivateReason[]): Verdict {
  if (reasons.length === 0) return { ok: true };
  return { ok: false, why: `Streaming is off for this video: the link inside the package could be copied and shared. ${PRIVATE_WHY[reasons[0]]} Put the video inside the package instead.` };
}

/** Approval still needed blocks both modes (the file may not leave the workspace yet). */
export function exportVerdict(reasons: readonly PrivateReason[]): Verdict {
  return reasons.includes('review') ? { ok: false, why: PRIVATE_WHY.review } : { ok: true };
}

/** Export for LMS is on the Business plan; refused only when plan limits are enforced, like every limit. */
export function planVerdict(plan: { id: PlanId; name: string }, enforced: boolean): Verdict {
  if (!enforced || LMS_PLANS.includes(plan.id)) return { ok: true };
  return { ok: false, why: `Export for LMS is on the Business plan. This show is on ${plan.name}.` };
}

const MB = 1024 * 1024;
export const sizeText = (bytes: number): string => (bytes >= 1024 * MB ? `${(bytes / 1024 / MB).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / MB))} MB`);

/** The plain warning for an embedded package of this many bytes, or null. */
export function sizeWarning(bytes: number): string | null {
  if (bytes <= SIZE_WARN_BYTES) return null;
  return `The package will be about ${sizeText(bytes)}. Many LMSs refuse uploads over 100 to 500 MB; check yours, or stream the video from Cue.`;
}

/** Embedded packages above the server's cap are refused before any work. */
export function embedVerdict(bytes: number, maxBytes: number): Verdict {
  return bytes <= maxBytes ? { ok: true } : { ok: false, why: `The video is ${sizeText(bytes)}, over the ${sizeText(maxBytes)} a package can hold. Stream it from Cue, or export a smaller file.` };
}

/** A manifest identifier (xsd:ID: a letter first, then letters, digits, '-', '_', '.'). */
export function courseIdentifier(id: string): string {
  const tail = id.replace(/[^A-Za-z0-9]/g, '').slice(0, 40);
  return `cue-${tail || 'course'}`;
}

/** The title as stored: one line, trimmed, at most MAX_TITLE characters. */
export function cleanTitle(raw: unknown, fallback = 'Course'): string {
  const t = typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim() : '';
  return (t || fallback).slice(0, MAX_TITLE);
}

/** The zip's download name: ASCII letters, digits and '-', then the version. */
export function packageFileName(title: string, version: ScormVersion): string {
  const base = title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'course';
  return `${base}-${version === 'scorm12' ? 'scorm12' : 'scorm2004'}.zip`;
}

/** A new link token for a streamed package (256 bits) and the hash that is stored. */
export function newStreamToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: tokenHashOf(token) };
}
export const tokenHashOf = (token: string): string => createHash('sha256').update(token).digest('hex');
/** A token as minted (43 base64url characters); anything else is not looked up. */
export const looksLikeToken = (raw: unknown): raw is string => typeof raw === 'string' && /^[A-Za-z0-9_-]{43}$/.test(raw);

/** The address the package's player streams from. */
export const streamUrlOf = (apiBase: string, token: string): string => `${apiBase.replace(/\/+$/, '')}/api/lms/stream/${token}`;

export const daysFrom = (from: Date, days: number): Date => new Date(from.getTime() + days * 86_400_000);
