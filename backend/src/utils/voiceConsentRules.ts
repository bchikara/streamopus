import { createHash, randomBytes } from 'crypto';

/**
 * Consent for voice clones and overdub (ux-ai-trust), pure so checks can try
 * it without a database. A voice is cloned only with recorded consent from
 * the person whose voice it is, stored with the voice:
 * - one's own voice (a track the caller recorded or added themselves): an
 *   explicit checkbox with the statement and their typed name;
 * - anyone else's voice: that person reads a spoken consent phrase on a
 *   consent link (ElevenLabs' voice verification and Descript's Overdub
 *   consent statement both ask the voice's owner to say it out loud); the
 *   recording is kept with the voice. Until then the voice cannot be made.
 */

/** Bump when the statement or the phrase changes; stored with every consent. */
export const VOICE_CONSENT_VERSION = 'voice-consent-2026-12-06';
export const NAME_MAX = 80;
export const CONSENT_LINK_DAYS = 7;
/** A spoken phrase takes about 10 seconds; webm/ogg/mp4 audio of up to a minute fits well under this. */
export const CONSENT_AUDIO_MAX_BYTES = 5 * 1024 * 1024;
export const CONSENT_AUDIO_MIN_BYTES = 1024;
export const CONSENT_AUDIO_TYPES = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/wav', 'audio/x-wav'] as const;

/** The checkbox statement for one's own voice. */
export function ownVoiceStatement(): string {
  return 'This is my own voice. I agree that Cue makes an AI copy of it to speak text I write, I will only use it for words I would say myself, and I can delete it at any time.';
}

/** What the voice's owner says out loud on the consent link. */
export function spokenConsentPhrase(subjectName: string, makerName: string): string {
  const me = subjectName.trim() || '[your full name]';
  const them = makerName.trim() || 'the person who asked';
  return `I, ${me}, agree that ${them} may use Cue to make an AI copy of my voice. I understand it can say words I did not say, and I can withdraw this at any time.`;
}

export const cleanName = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX) : '');

export type Whose = 'mine' | 'someone';

export interface CreateInput { recordingId: string; trackId: string; name: string; whose: Whose; agree: boolean; signedName: string; subjectName: string }

const isHex24 = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v);

/** The create body, or a reason. Consent itself is decided against the track (services/voiceClone/voices.ts). */
export function parseCreate(raw: unknown): { ok: true; value: CreateInput } | { ok: false; message: string } {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (!isHex24(b.recordingId) || !isHex24(b.trackId)) return { ok: false, message: 'Pick the recording of the voice.' };
  const whose = b.whose === 'someone' ? 'someone' : b.whose === 'mine' ? 'mine' : null;
  if (!whose) return { ok: false, message: 'Say whose voice it is.' };
  const consent = (b.consent && typeof b.consent === 'object' ? b.consent : {}) as Record<string, unknown>;
  return {
    ok: true,
    value: {
      recordingId: b.recordingId, trackId: b.trackId, name: cleanName(b.name) || 'Voice', whose,
      agree: consent.agree === true, signedName: cleanName(consent.signedName), subjectName: cleanName(b.subjectName),
    },
  };
}

/** Why an own-voice request is refused, or null. */
export function ownConsentProblem(input: Pick<CreateInput, 'agree' | 'signedName'>): string | null {
  if (!input.agree) return 'Tick the box to confirm this is your own voice.';
  if (!input.signedName) return 'Type your full name to sign.';
  return null;
}

/** A consent link token: shown once, only its sha256 stored. */
export function newConsentToken(): { token: string; hash: string } {
  const token = randomBytes(24).toString('base64url');
  return { token, hash: hashToken(token) };
}

export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

export const isConsentToken = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{32}$/.test(v);

/** The base content type of an upload, when it is one the consent recording may be. */
export function consentAudioType(raw: unknown): string | null {
  const t = typeof raw === 'string' ? raw.split(';')[0].trim().toLowerCase() : '';
  return (CONSENT_AUDIO_TYPES as readonly string[]).includes(t) ? t : null;
}
