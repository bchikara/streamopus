/**
 * Words and small rules of Export for LMS (adv-scorm-lms), kept free of React
 * so lib/lms/__checks__/lms-view.check.mjs pins them. The server decides what
 * is allowed (backend utils/lmsRules.ts); this file only says it.
 */

export type ScormVersion = 'scorm12' | 'scorm2004';
export type HostingMode = 'embedded' | 'streamed';
export type PackageStatus = 'queued' | 'building' | 'ready' | 'failed' | 'expired';

export interface Verdict { ok: boolean; why?: string }

export interface LmsOptions {
  title: string; sizeBytes: number; durationSec: number; chapters: number; captions: boolean; quizQuestions: number;
  plan: Verdict; blocked: string | null; embedded: Verdict & { warning?: string | null }; streamed: Verdict;
  defaults: { version: ScormVersion; mode: HostingMode; passPercent: number; streamDays: number };
  streamDays: number[];
}

export interface LmsPackage {
  id: string; title: string; version: ScormVersion; mode: HostingMode; passPercent: number; quiz: boolean; quizQuestions: number;
  status: PackageStatus; error?: string; fileName?: string; sizeBytes?: number; createdAt: string; readyAt?: string; zipExpiresAt?: string;
  stream?: { until?: string; revoked: boolean; active: boolean };
}

export interface LmsChoice { version: ScormVersion; mode: HostingMode; passPercent: number; streamDays: number; quiz: boolean }

export const VERSION_LABEL: Record<ScormVersion, string> = { scorm12: 'SCORM 1.2', scorm2004: 'SCORM 2004' };
export const MODE_LABEL: Record<HostingMode, string> = { embedded: 'Video inside', streamed: 'Streams from Cue' };
export const MIN_PERCENT = 10;
export const MAX_PERCENT = 100;

export function sizeText(bytes: number | undefined): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}

const day = (iso: string): string => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** "SCORM 1.2 · Video inside · completes at 90% · quiz" */
export const settingsLine = (p: Pick<LmsPackage, 'version' | 'mode' | 'passPercent' | 'quiz' | 'quizQuestions'>): string =>
  [VERSION_LABEL[p.version], MODE_LABEL[p.mode], `completes at ${p.passPercent}%`, p.quiz && p.quizQuestions > 0 ? `quiz of ${p.quizQuestions}` : ''].filter(Boolean).join(' · ');

export function statusLine(p: LmsPackage): string {
  if (p.status === 'queued') return 'Waiting to start';
  if (p.status === 'building') return 'Making the package';
  if (p.status === 'failed') return p.error ?? 'The package could not be made.';
  if (p.status === 'expired') return 'The zip was deleted after 7 days. Make a new one to download it again.';
  return [sizeText(p.sizeBytes), p.zipExpiresAt ? `download until ${day(p.zipExpiresAt)}` : ''].filter(Boolean).join(' · ');
}

/** The streamed link's state, or '' for a package with the video inside. */
export function linkLine(p: LmsPackage, now = Date.now()): string {
  if (p.mode !== 'streamed' || p.status !== 'ready' && p.status !== 'expired' || !p.stream) return '';
  if (p.stream.revoked) return 'Link stopped. Learners can no longer play this video.';
  if (!p.stream.until || new Date(p.stream.until).getTime() <= now) return 'Link ended. Learners can no longer play this video.';
  return `Plays from Cue until ${day(p.stream.until)}.`;
}

export const isWorking = (p: LmsPackage): boolean => p.status === 'queued' || p.status === 'building';

/** The percent typed, or null when it is not a whole number in range. */
export function readPercent(raw: string): number | null {
  if (!/^\d{1,3}$/.test(raw.trim())) return null;
  const n = Number(raw.trim());
  return n >= MIN_PERCENT && n <= MAX_PERCENT ? n : null;
}

/** The one-line trade-off under each way to carry the video. */
export function modeHint(mode: HostingMode, o: Pick<LmsOptions, 'sizeBytes'>): string {
  if (mode === 'embedded') return `Works offline and keeps working forever. The zip is about ${sizeText(o.sizeBytes) || 'the size of the video'}.`;
  return 'A small zip; the video plays from Cue until the link ends, and you can stop it any time. Anyone who opens the course can copy the link.';
}

/** What the Make button would do, or why it cannot. */
export function makeBlock(o: LmsOptions, c: LmsChoice): string | null {
  if (!o.plan.ok) return o.plan.why ?? 'Export for LMS is on the Business plan.';
  if (o.blocked) return o.blocked;
  const v = c.mode === 'embedded' ? o.embedded : o.streamed;
  if (!v.ok) return v.why ?? 'Not available for this video.';
  return null;
}

/** What goes in with the video besides it. */
export function extrasLine(o: Pick<LmsOptions, 'captions' | 'chapters'>): string {
  const parts = [o.captions ? 'captions' : '', o.chapters ? `${o.chapters} ${o.chapters === 1 ? 'chapter' : 'chapters'} as a menu` : ''].filter(Boolean);
  return parts.length ? `The ${parts.join(' and ')} go in with the video.` : 'This video has no captions or chapters to add.';
}
