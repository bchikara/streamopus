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

export type CleanStrength = 'light' | 'strong';
export type CleanState = 'none' | 'queued' | 'preparing' | 'ready' | 'error';
export interface CleanView { trackId: string; status: CleanState; progress: number }

export const STRENGTHS: Array<{ id: CleanStrength; label: string; hint: string }> = [
  { id: 'light', label: 'Light', hint: 'Takes out most background noise and keeps a little of the room, so voices stay natural.' },
  { id: 'strong', label: 'Strong', hint: 'Takes out as much noise and hiss as it can. For noisy rooms; voices can sound a little closer.' },
];

export const strengthOf = (doc: Pick<EditDoc, 'audio'>): CleanStrength => (doc.audio.enhanceLevel === 'strong' ? 'strong' : 'light');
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

/**
 * The source as the preview should play it: each person whose cleaned copy is
 * ready is heard from that copy (the camera's own sound is then not played).
 * Returns the same object when nothing changes, so the player is not rebuilt.
 */
export function withCleanSound(source: EditSource, ready: ReadonlySet<string>, strength: CleanStrength): EditSource {
  let changed = false;
  const people = source.people.map((p) => {
    const id = soundTrackOf(p);
    if (!id || !ready.has(id)) return p;
    changed = true;
    const duration = p.audio?.duration ?? p.video?.duration ?? 0;
    const video = p.video ? { ...p.video, hasAudio: false } : undefined;
    return { ...p, ...(video ? { video } : {}), audio: cleanRef(id, duration, strength) };
  });
  return changed ? { ...source, people } : source;
}

export const readySet = (views: CleanView[]): Set<string> => new Set(views.filter((v) => v.status === 'ready').map((v) => v.trackId));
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
