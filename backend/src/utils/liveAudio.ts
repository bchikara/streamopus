/**
 * Live mic processing reports, voice effects permission and live TTS lines: the rules only, no
 * database (socket/handlers/liveAudioHandlers.ts and services/liveTts.ts apply them; checked by
 * utils/__checks__/live-audio.check.ts).
 *
 * Each person's browser runs its own chain (frontend lib/audio/liveDsp/, order documented in
 * settings.ts there) and reports what runs as an AudioReport; the crew sees every report, a guest
 * none but the voice-effect labels, which everyone sees (a changed voice is always labelled).
 * Voice effects (fixed signal presets, never a copy of a voice) are off by default; guests may use them
 * only while the host or a producer allows it (`Session.voiceFx.guests`).
 */

export const AUDIO_MODES = ['bypass', 'full', 'lite'] as const;
export const LIVE_EQS = ['off', 'clarity', 'warmth'] as const;
export const COMP_CHOICES = ['off', 'light', 'medium', 'strong'] as const;
export const VOICE_EFFECTS = ['none', 'higher', 'deeper', 'robot', 'radio', 'megaphone'] as const;
export type VoiceEffect = (typeof VOICE_EFFECTS)[number];

export interface AudioReport {
  mode: (typeof AUDIO_MODES)[number];
  gate: boolean;
  eq: (typeof LIVE_EQS)[number];
  deess: boolean;
  comp: (typeof COMP_CHOICES)[number];
  limiter: boolean;
  fx: VoiceEffect;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const oneOf = <T extends string>(v: unknown, list: readonly T[]): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

/** A browser's report, read strictly: every field present and known, nothing else; a string says why not. */
export function readAudioReport(raw: unknown): AudioReport | string {
  if (!isObj(raw)) return 'Send the report as an object.';
  const keys = ['mode', 'gate', 'eq', 'deess', 'comp', 'limiter', 'fx'];
  if (Object.keys(raw).some((k) => !keys.includes(k))) return 'Unknown field in the report.';
  const { mode, gate, eq, deess, comp, limiter, fx } = raw;
  if (!oneOf(mode, AUDIO_MODES) || !oneOf(eq, LIVE_EQS) || !oneOf(comp, COMP_CHOICES) || !oneOf(fx, VOICE_EFFECTS)) return 'Unknown setting in the report.';
  if (typeof gate !== 'boolean' || typeof deess !== 'boolean' || typeof limiter !== 'boolean') return 'Switches are on or off.';
  return { mode, gate, eq, deess, comp, limiter, fx };
}

export type SessionRole = 'host' | 'producer' | 'guest';

/** May this person use a voice effect now? Host and producers always; guests only while allowed. */
export const mayUseVoiceFx = (role: SessionRole, guestsAllowed: boolean): boolean => role !== 'guest' || guestsAllowed;

/** A report as stored: a guest's effect is dropped when effects are not allowed (their browser turns it off too). */
export function storedReport(report: AudioReport, role: SessionRole, guestsAllowed: boolean): AudioReport {
  return mayUseVoiceFx(role, guestsAllowed) ? report : { ...report, fx: 'none' };
}

/** Reports kept per person (user id -> report); unknown shapes dropped. */
export function readReports(raw: unknown): Record<string, AudioReport> {
  const out: Record<string, AudioReport> = {};
  if (!isObj(raw)) return out;
  for (const [id, r] of Object.entries(raw)) {
    if (!/^[a-f0-9]{24}$/.test(id)) continue;
    const rep = readAudioReport(r);
    if (typeof rep !== 'string') out[id] = rep;
  }
  return out;
}

export interface LiveAudioView {
  /** Guests may use voice effects. */
  guestsFx: boolean;
  /** Every person's voice effect (labels; everyone sees them). */
  fx: Record<string, VoiceEffect>;
  /** Every person's full report: the crew only. */
  reports?: Record<string, AudioReport>;
}

/** The crew's view (everything) or a guest's (the permission and the labels). */
export function liveAudioView(reports: Record<string, AudioReport>, guestsFx: boolean, crew: boolean): LiveAudioView {
  const fx: Record<string, VoiceEffect> = {};
  for (const [id, r] of Object.entries(reports)) if (r.fx !== 'none') fx[id] = r.fx;
  return crew ? { guestsFx, fx, reports } : { guestsFx, fx };
}

// ---- Live TTS -------------------------------------------------------------------------------------

export const TTS_MAX_CHARS = 200;

export type TtsLine = { ok: true; text: string; voiceId: string } | { ok: false; code: 'text' | 'voice' | 'link'; message: string };

/** A request body {text, voiceId}: one line of plain text, 1..TTS_MAX_CHARS, no links, a voice id of the right shape. */
export function readTtsLine(body: unknown): TtsLine {
  const b = isObj(body) ? body : {};
  const text = typeof b.text === 'string' ? b.text.normalize('NFKC').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  if (!text || text.length > TTS_MAX_CHARS) return { ok: false, code: 'text', message: `Type a line of 1 to ${TTS_MAX_CHARS} characters.` };
  if (/(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|gg|tv|ly|xyz|co)\b)/i.test(text)) return { ok: false, code: 'link', message: 'Links are not read out. Take the link out of the line.' };
  const voiceId = typeof b.voiceId === 'string' ? b.voiceId : '';
  if (!/^[a-z][a-z0-9_-]{1,31}$/.test(voiceId)) return { ok: false, code: 'voice', message: 'Pick one of the listed voices.' };
  return { ok: true, text, voiceId };
}

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i' };

/**
 * The ways a line is checked against blocked words, so simple disguises do not get a word read out:
 * as typed (lower case, accents folded), with look-alike digits and symbols read as letters, with
 * repeated letters squeezed ("fuuuck"), and with spaced or dotted single letters joined ("f u c k").
 */
export function moderationVariants(text: string): string[] {
  const base = text.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  const leet = base.replace(/[013457@$!]/g, (c) => LEET[c] ?? c);
  const squeezed = leet.replace(/(\p{L})\1+/gu, '$1');
  const joined = leet.replace(/(?<![\p{L}\p{N}])(\p{L})(?:[\s._*-]+(\p{L})(?![\p{L}\p{N}]))+/gu, (m) => m.replace(/[\s._*-]+/g, ''));
  return [...new Set([base, leet, squeezed, joined, joined.replace(/(\p{L})\1+/gu, '$1')])];
}

/** True when any variant of the line has a blocked word (`mask` is the workspace's masker: it changes a line that has one). */
export function hasBlockedWord(text: string, mask: (t: string) => string): boolean {
  return moderationVariants(text).some((v) => mask(v) !== v);
}
