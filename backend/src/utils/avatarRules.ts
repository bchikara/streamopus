/**
 * Rules for AI avatars (services/aiAvatar/), pure so the checks can try them
 * without a database: the consent statement, what a request must carry, how
 * long a script runs, and what a plan allows.
 */

/** Bump when the statement changes; stored with every consent. */
export const CONSENT_VERSION = 'avatar-consent-2026-12-01';

/** The statement the person agrees to before their clip goes to the provider (docs/legal/OPEN_QUESTIONS.md 14). */
export function consentText(provider: string): string {
  return [
    'I am the person in this clip, and I am creating an AI avatar of myself.',
    `I agree that Cue sends this clip to ${provider}, its AI avatar provider, which builds a model of my face and voice to make videos of me speaking text I write.`,
    'I will only use it to make videos I would say myself, and every video it makes is labelled AI-generated.',
    'I can delete the avatar at any time; deleting it, or my account, deletes the model at the provider too.',
  ].join(' ');
}

/**
 * What the person says on camera at the start of the clip. Tavus checks for
 * this spoken statement before it trains (docs.tavus.io, "consent
 * statement"), so the provider holds its own proof of consent too.
 */
export function spokenConsentLine(fullName: string): string {
  return `I, ${fullName.trim() || '[your full name]'}, am currently speaking and consent Tavus to create an AI clone of me by using the audio and video samples I provide. I understand that this AI clone can be used to create videos that look and sound like me.`;
}

export const SCRIPT_MAX = 5000;
export const NAME_MAX = 60;
/** Speaking pace used to estimate a script's length before it is made (words per minute). */
export const WORDS_PER_MINUTE = 150;
/**
 * And in characters (about 15 a second spoken). The larger of the two wins,
 * so a script of very long "words" or with no spaces is not estimated short;
 * the real length is billed once the video is made (services/aiAvatar/usage.ts).
 */
export const CHARS_PER_MINUTE = 900;
/** The provider needs at least this much of the person on camera (seconds). */
export const MIN_CLIP_SEC = 20;
export const MAX_CLIP_SEC = 10 * 60;
/** Own avatars an account may hold (any state), and how many may train at once: each training costs at the provider. */
export const MAX_OWN_AVATARS = 3;
export const MAX_TRAINING = 1;

/** Estimated minutes a script takes to say: max(words / 150, characters / 900), rounded up to a tenth, at least a tenth. */
export function estimateMinutes(script: string): number {
  const text = script.trim();
  const words = text.split(/\s+/).filter(Boolean).length;
  const chars = text.replace(/\s+/g, ' ').length;
  return Math.max(0.1, Math.ceil(Math.max(words / WORDS_PER_MINUTE, chars / CHARS_PER_MINUTE) * 10) / 10);
}

export interface PlanAllowance { name: string; avatarMinutes: number }

/** A message saying why the video is refused by the plan, or null. Only asked when USAGE_ENFORCE is on. */
export function planRefusal(plan: PlanAllowance, usedMinutes: number, needMinutes: number): string | null {
  if (plan.avatarMinutes <= 0) return `AI avatar videos are not included in the ${plan.name} plan.`;
  const left = Math.max(0, plan.avatarMinutes - usedMinutes);
  if (needMinutes <= left) return null;
  return `This script needs about ${needMinutes.toFixed(1)} min of avatar video and your ${plan.name} plan has ${left.toFixed(1)} min left this month.`;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

export interface ConsentInput { signedName: string; agreed: true; version: string }

/** The consent as sent by the browser: agreed, the current version, and a typed name. */
export function parseConsent(raw: unknown): Parsed<ConsentInput> {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (c.agreed !== true) return { ok: false, message: 'Agree to the statement to make an avatar of yourself.' };
  if (c.version !== CONSENT_VERSION) return { ok: false, message: 'The statement changed. Read it again and agree.' };
  const signedName = typeof c.signedName === 'string' ? c.signedName.trim() : '';
  if (signedName.length < 2 || signedName.length > 120) return { ok: false, message: 'Type your full name to sign.' };
  return { ok: true, value: { signedName, agreed: true, version: CONSENT_VERSION } };
}

export interface VideoInput {
  requestKey: string;
  projectId: string;
  title: string;
  avatar: { kind: 'own' | 'stock'; id: string };
  voice: { source: 'provider' | 'cue'; id: string };
  script: string;
}

const isId = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v);
const token = (v: unknown, max: number): string => (typeof v === 'string' && /^[A-Za-z0-9._:-]+$/.test(v) && v.length <= max ? v : '');

/** A "make a video" request, checked for shape only (ownership and readiness are checked against the database). */
export function parseVideoRequest(raw: unknown): Parsed<VideoInput> {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const requestKey = token(b.requestKey, 80);
  if (!requestKey) return { ok: false, message: 'requestKey is required' };
  if (!isId(b.projectId)) return { ok: false, message: 'Pick the show it goes in.' };
  const a = (b.avatar && typeof b.avatar === 'object' ? b.avatar : {}) as Record<string, unknown>;
  const kind = a.kind === 'own' || a.kind === 'stock' ? a.kind : null;
  const avatarId = kind === 'own' ? (isId(a.id) ? a.id : '') : token(a.id, 120);
  if (!kind || !avatarId) return { ok: false, message: 'Pick an avatar.' };
  const v = (b.voice && typeof b.voice === 'object' ? b.voice : {}) as Record<string, unknown>;
  const source = v.source === 'provider' || v.source === 'cue' ? v.source : null;
  const voiceId = token(v.id, 120);
  if (!source || !voiceId) return { ok: false, message: 'Pick a voice.' };
  const script = typeof b.script === 'string' ? b.script.replace(/\r\n/g, '\n').trim() : '';
  if (!script) return { ok: false, message: 'Write or paste the script.' };
  if (script.length > SCRIPT_MAX) return { ok: false, message: `Keep the script under ${SCRIPT_MAX.toLocaleString('en-US')} characters.` };
  const title = (typeof b.title === 'string' ? b.title.trim() : '').slice(0, 200) || script.split('\n')[0].slice(0, 60);
  return { ok: true, value: { requestKey, projectId: b.projectId, title, avatar: { kind, id: avatarId }, voice: { source, id: voiceId }, script } };
}

/** The label every output carries, in the file's metadata and on screen. */
export const AI_LABEL = 'AI-generated';
export function outputMetadata(provider: string, avatarKind: 'own' | 'stock'): Record<string, string> {
  return {
    comment: `${AI_LABEL}: AI avatar video made with Cue (${provider}, ${avatarKind === 'own' ? 'the creator\'s own avatar' : 'stock avatar'})`,
    description: `${AI_LABEL} video. The person on screen is an AI avatar.`,
  };
}
