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

/** A stored strength (backend services/cleanSound/chain.ts): 40 keeps the old name `light`, 80 `strong`, other amounts `a<amount>`. */
export type CleanStrength = 'light' | 'strong' | `a${number}`;
export type CleanState = 'none' | 'queued' | 'preparing' | 'ready' | 'error';
/** `strength`: which copy this is (filled in by the editor; the server answers one strength per request). */
export interface CleanView { trackId: string; status: CleanState; progress: number; strength?: CleanStrength }

export const LIGHT_AMOUNT = 40;
export const STRONG_AMOUNT = 80;
export const CLEAN_MIN = 10;

export const strengthKey = (amount: number): CleanStrength => (amount === LIGHT_AMOUNT ? 'light' : amount === STRONG_AMOUNT ? 'strong' : `a${amount}`);

/** The edit's clean-up amount: `enhanceAmount`, else the old `enhanceLevel` (strong 80, light or nothing 40). */
export const editCleanAmount = (audio: Pick<EditDoc['audio'], 'enhanceLevel' | 'enhanceAmount'>): number =>
  cleanAmount(audio.enhanceAmount) ?? (audio.enhanceLevel === 'strong' ? STRONG_AMOUNT : LIGHT_AMOUNT);

/** One person's amount: their own when set, else the edit's. */
export const personCleanAmount = (doc: Pick<EditDoc, 'audio' | 'people'>, personId: string): number =>
  cleanAmount(doc.people[personId]?.voice?.clean) ?? editCleanAmount(doc.audio);

/** "light", "strong" or "60%": how undo steps and templates name a strength. */
export function strengthLabel(audio: Pick<EditDoc['audio'], 'enhanceLevel' | 'enhanceAmount'>): string {
  const n = editCleanAmount(audio);
  return n === LIGHT_AMOUNT ? 'light' : n === STRONG_AMOUNT ? 'strong' : `${n}%`;
}

/** What an amount does, in a line (the server's chain: blend up to 60, the hiss pass from 70). */
export function amountHint(amount: number): string {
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
export function wantedCopies(sources: EditSource[], strengthFor: (personId: string) => CleanStrength): Map<CleanStrength, string[]> {
  const out = new Map<CleanStrength, string[]>();
  for (const s of sources) for (const p of s.people) {
    const id = soundTrackOf(p);
    if (!id) continue;
    const strength = strengthFor(p.id);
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
export function withCleanSound(source: EditSource, ready: ReadonlySet<string>, strengthFor: (personId: string) => CleanStrength): EditSource {
  let changed = false;
  const people = source.people.map((p) => {
    const id = soundTrackOf(p);
    const strength = strengthFor(p.id);
    if (!id || !ready.has(copyKey(id, strength))) return p;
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
export function cleanLine(views: CleanView[], on: boolean): { text: string; tone: 'working' | 'ready' | 'failed' | 'none' } {
  if (!on || views.length === 0) return { text: '', tone: 'none' };
  const ready = views.filter((v) => v.status === 'ready').length;
  const failed = views.filter((v) => v.status === 'error').length;
  if (stillWorking(views) || views.some((v) => v.status === 'none')) {
    const share = views.reduce((sum, v) => sum + (v.status === 'ready' ? 1 : v.status === 'preparing' ? v.progress : 0), 0) / views.length;
    const many = views.length > 1 ? ` · ${ready} of ${views.length} voices` : '';
    return { text: `Preparing clean sound… ${Math.round(share * 100)}%${many}`, tone: 'working' };
  }
  if (failed > 0) return { text: failed === views.length ? 'Clean sound could not be made. The preview plays the original; exports still clean the sound.' : `${failed} of ${views.length} voices could not be cleaned for the preview; exports still clean them.`, tone: 'failed' };
  return { text: views.length > 1 ? 'Playing the cleaned voices.' : 'Playing the cleaned voice.', tone: 'ready' };
}
