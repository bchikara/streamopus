/**
 * Sound clean-up in the editor: which tracks get a cleaned copy, how the
 * preview plays it, and what to say while it is being made. Pure, no network
 * (that is cleanSoundApi.ts). Checked by lib/edit/__checks__/clean-sound.check.mjs.
 *
 * The server makes the cleaned copy of each person's sound once (backend
 * services/cleanSound/) and both the preview and every export use it, so what
 * is heard while editing is what the file gets.
 */

import type { EditDoc } from './doc';
import type { EditSource, MediaRef, SourcePerson } from './api';
import { cleanAmount } from './voiceFx';

/**
 * A stored strength (backend services/cleanSound/chain.ts). Noise removal: 40 keeps the old name `light`,
 * 80 `strong`, other amounts `a<amount>`. Studio sound (the fuller chain, services/cleanSound/studio.ts): `s<amount>`.
 */
export type CleanStrength = 'light' | 'strong' | `a${number}` | `s${number}`;
/** `studio`: Studio sound (noise, echo, de-ess, voice EQ, gentle compressor, level, blended by strength); `clean`: noise removal only. */
export type CleanMode = 'clean' | 'studio';
export type CleanState = 'none' | 'queued' | 'preparing' | 'ready' | 'error';
/** `strength`: which copy this is (filled in by the editor; the server answers one strength per request). */
export interface CleanView { trackId: string; status: CleanState; progress: number; strength?: CleanStrength }

export const LIGHT_AMOUNT = 40;
export const STRONG_AMOUNT = 80;
/** 0 = as recorded: no copy is made and the original plays. */
export const CLEAN_MIN = 0;
/** Studio sound's strength when the edit has not set one: subtle, since users distrust over-processed voices. */
export const STUDIO_DEFAULT = 60;

type AudioAsk = Pick<EditDoc['audio'], 'enhanceLevel' | 'enhanceAmount' | 'enhanceMode'>;
export const modeOf = (audio: Pick<EditDoc['audio'], 'enhanceMode'>): CleanMode => (audio.enhanceMode === 'studio' ? 'studio' : 'clean');

export const strengthKey = (amount: number, mode: CleanMode = 'clean'): CleanStrength =>
  (mode === 'studio' ? `s${amount}` : amount === LIGHT_AMOUNT ? 'light' : amount === STRONG_AMOUNT ? 'strong' : `a${amount}`);

/** The edit's amount: `enhanceAmount`, else Studio sound's 60, else the old `enhanceLevel` (strong 80, light or nothing 40). */
export const editCleanAmount = (audio: AudioAsk): number =>
  cleanAmount(audio.enhanceAmount) ?? (modeOf(audio) === 'studio' ? STUDIO_DEFAULT : audio.enhanceLevel === 'strong' ? STRONG_AMOUNT : LIGHT_AMOUNT);

/** The copy one person needs: null at strength 0 (their sound as recorded). */
export function personStrength(doc: Pick<EditDoc, 'audio' | 'people'>, personId: string): CleanStrength | null {
  const amount = personCleanAmount(doc, personId);
  return amount > 0 ? strengthKey(amount, modeOf(doc.audio)) : null;
}

/** One person's amount: their own when set, else the edit's. */
export const personCleanAmount = (doc: Pick<EditDoc, 'audio' | 'people'>, personId: string): number =>
  cleanAmount(doc.people[personId]?.voice?.clean) ?? editCleanAmount(doc.audio);

/** "light", "strong" or "60%": how undo steps and templates name a strength. */
export function strengthLabel(audio: AudioAsk): string {
  const n = editCleanAmount(audio);
  if (modeOf(audio) === 'studio') return `studio ${n}%`;
  return n === LIGHT_AMOUNT ? 'light' : n === STRONG_AMOUNT ? 'strong' : `${n}%`;
}

/** What a Studio sound strength does, in a line (studio.ts: the processed share is 1 - (1 - s)^2). */
function studioHint(amount: number): string {
  if (amount === 0) return 'As recorded: nothing is changed.';
  if (amount <= 30) return 'A light touch: some noise off, voices a little clearer, most of the room kept.';
  if (amount <= 60) return 'Clearer, even voices with background noise mostly gone. Still sounds like the room you were in.';
  return 'Close to fully processed: noise gone, voices close and even. For noisy or echoey rooms.';
}

/** What an amount does, in a line (the server's chain: blend up to 60, the hiss pass from 70). */
export function amountHint(amount: number, mode: CleanMode = 'clean'): string {
  if (mode === 'studio') return studioHint(amount);
  if (amount === 0) return 'As recorded: nothing is changed.';
  if (amount <= 30) return 'Takes the edge off the noise and keeps most of the room. For a quiet room.';
  if (amount <= 50) return 'Takes out most background noise and keeps a little of the room, so voices stay natural.';
  if (amount <= 70) return 'Takes out the background noise fully. Voices can sound a little closer.';
  return 'Takes out as much noise and hiss as it can. For noisy rooms; voices can sound a little closer.';
}

export const cleanOn = (doc: Pick<EditDoc, 'audio'>): boolean => doc.audio.enhance === true;

/** The track that carries a person's sound: their own sound file, else their camera's sound (the export's rule, planTimeline.ts soundTrackOf). */
export function soundTrackOf(p: SourcePerson): string | undefined {
  return p.audio?.trackId ?? (p.video?.hasAudio ? p.video.trackId : undefined);
}

/** Every sound track of these sources, once each. */
export function soundTracks(sources: EditSource[]): string[] {
  const out: string[] = [];
  for (const s of sources) for (const p of s.people) { const id = soundTrackOf(p); if (id && !out.includes(id)) out.push(id); }
  return out;
}

const cleanRef = (trackId: string, duration: number, strength: CleanStrength): MediaRef => ({
  trackId, url: `/api/stream/track/${trackId}?v=clean-${strength}`, format: 'audio/mp4', duration,
});

/** The key of one copy in a ready set. */
export const copyKey = (trackId: string, strength: CleanStrength): string => `${trackId}:${strength}`;

/** Each sound track the sources need, grouped by the strength its person asks for. */
export function wantedCopies(sources: EditSource[], strengthFor: (personId: string) => CleanStrength | null): Map<CleanStrength, string[]> {
  const out = new Map<CleanStrength, string[]>();
  for (const s of sources) for (const p of s.people) {
    const id = soundTrackOf(p);
    const strength = strengthFor(p.id);
    if (!id || !strength) continue;
    const list = out.get(strength) ?? [];
    if (!list.includes(id)) list.push(id);
    out.set(strength, list);
  }
  return out;
}

/**
 * The source as the preview should play it: each person whose cleaned copy (at their strength) is
 * ready is heard from that copy (the camera's own sound is then not played).
 * Returns the same object when nothing changes, so the player is not rebuilt.
 */
export function withCleanSound(source: EditSource, ready: ReadonlySet<string>, strengthFor: (personId: string) => CleanStrength | null): EditSource {
  let changed = false;
  const people = source.people.map((p) => {
    const id = soundTrackOf(p);
    const strength = strengthFor(p.id);
    if (!id || !strength || !ready.has(copyKey(id, strength))) return p;
    changed = true;
    const duration = p.audio?.duration ?? p.video?.duration ?? 0;
    const video = p.video ? { ...p.video, hasAudio: false } : undefined;
    return { ...p, ...(video ? { video } : {}), audio: cleanRef(id, duration, strength) };
  });
  return changed ? { ...source, people } : source;
}

export const readySet = (views: CleanView[]): Set<string> => new Set(views.filter((v) => v.status === 'ready').map((v) => copyKey(v.trackId, v.strength ?? 'light')));
export const stillWorking = (views: CleanView[]): boolean => views.some((v) => v.status === 'queued' || v.status === 'preparing');

/**
 * One line for the Sound panel: preparing (with how far), ready, or failed.
 * Empty when clean-up is off or nothing has been asked yet.
 */
export function cleanLine(views: CleanView[], on: boolean, mode: CleanMode = 'clean'): { text: string; tone: 'working' | 'ready' | 'failed' | 'none' } {
  if (!on || views.length === 0) return { text: '', tone: 'none' };
  const what = mode === 'studio' ? 'studio sound' : 'clean sound';
  const ready = views.filter((v) => v.status === 'ready').length;
  const failed = views.filter((v) => v.status === 'error').length;
  if (stillWorking(views) || views.some((v) => v.status === 'none')) {
    const share = views.reduce((sum, v) => sum + (v.status === 'ready' ? 1 : v.status === 'preparing' ? v.progress : 0), 0) / views.length;
    const many = views.length > 1 ? ` · ${ready} of ${views.length} voices` : '';
    return { text: `Preparing ${what}… ${Math.round(share * 100)}%${many}`, tone: 'working' };
  }
  if (failed > 0) return { text: failed === views.length ? `The ${what} could not be made. The preview plays the original; exports still apply it.` : `${failed} of ${views.length} voices could not be prepared for the preview; exports still apply it.`, tone: 'failed' };
  if (mode === 'studio') return { text: views.length > 1 ? 'Playing the voices with studio sound.' : 'Playing the voice with studio sound.', tone: 'ready' };
  return { text: views.length > 1 ? 'Playing the cleaned voices.' : 'Playing the cleaned voice.', tone: 'ready' };
}
