/**
 * Steady picture and Keep in frame in the editor: which camera files need a steadied copy, how the
 * preview plays it, and what to say while it, or the person's position, is being worked out. Pure, no
 * network (that is footageApi.ts). Checked by lib/edit/__checks__/steady-reframe.check.mjs.
 *
 * The server makes the steadied copy of each camera once (backend services/footage/) and both the
 * preview and every export use it, so what is seen while editing is what the file gets. Keep in
 * frame's keyframes are worked out here from the server's samples (keepInFrame.ts followKeys) and
 * stored in the edit, so the export reads the very numbers the preview drew.
 */

import type { EditDoc } from './doc';
import type { EditSource } from './api';
import { pictureOf } from './pictureOps';
import { DEFAULT_WINDOW, followKeys, type FollowKey, type FollowMode, type SteadyStrength, type SubjectSample } from './keepInFrame';
import { orientedSize, type Picture } from './picture';
import { comingSoonLine } from '../availability';

export type FootageKind = 'steady-light' | 'steady-strong' | 'subject';
export type FootageState = 'none' | 'queued' | 'preparing' | 'ready' | 'error';
export interface FootageView { trackId: string; status: FootageState; progress: number; error?: string }
/** [t, faces, motion | null] as the server stores them (backend models/FootageJob.ts StoredSample). */
export type StoredSample = [number, Array<[number, number, number, number]>, [number, number] | null];

export const STEADY_CHOICES: Array<{ id: SteadyStrength | 'off'; label: string; hint: string }> = [
  { id: 'off', label: 'Off', hint: 'The footage as it was filmed.' },
  { id: 'light', label: 'Light', hint: 'Takes out hand shake and keeps the moves you meant. Crops in a little.' },
  { id: 'strong', label: 'Strong', hint: 'Holds the picture almost still, as on a tripod. Crops in a little more.' },
];
export const FOLLOW_CHOICES: Array<{ id: FollowMode; label: string; hint: string }> = [
  { id: 'calm', label: 'Calm', hint: 'Holds still and moves only when they really move. Best for someone talking.' },
  { id: 'active', label: 'Follow', hint: 'Keeps up with someone who walks or leans around.' },
];

export const steadyKind = (s: SteadyStrength): FootageKind => (s === 'strong' ? 'steady-strong' : 'steady-light');

/** The source's id as the doc names it: null for the edit's own take. */
export const srcIdOf = (source: Pick<EditSource, 'recordingId'>, mainId: string): string | null => (source.recordingId === mainId ? null : source.recordingId);

/** Every camera that should be steadied, once each, with its strength. */
export function steadyWanted(sources: ReadonlyArray<EditSource>, mainId: string, doc: EditDoc): Array<{ trackId: string; kind: FootageKind }> {
  const out: Array<{ trackId: string; kind: FootageKind }> = [];
  for (const s of sources) {
    for (const p of s.people) {
      const steady = p.video ? pictureOf(doc, p.id, 'camera', srcIdOf(s, mainId))?.steady : undefined;
      if (p.video && steady && !out.some((w) => w.trackId === p.video?.trackId)) out.push({ trackId: p.video.trackId, kind: steadyKind(steady) });
    }
  }
  return out;
}

/** The key a ready copy is known by: `trackId:kind`. */
export const readyKey = (trackId: string, kind: FootageKind) => `${trackId}:${kind}`;

/**
 * The source as the preview should play it: each camera whose steadied copy is ready (`ready`: the
 * `trackId:kind` keys of copies wanted now and made) is seen from that copy (it holds the camera's own
 * sound too). Returns the same object when nothing changes, so the player is not rebuilt.
 */
export function withSteady(source: EditSource, ready: ReadonlySet<string>): EditSource {
  if (ready.size === 0) return source;
  let changed = false;
  const people = source.people.map((p) => {
    const kind = p.video ? (['steady-light', 'steady-strong'] as const).find((k) => ready.has(readyKey(p.video?.trackId ?? '', k))) : undefined;
    if (!p.video || !kind) return p;
    changed = true;
    return { ...p, video: { ...p.video, url: `/api/stream/track/${p.video.trackId}?v=${kind}`, format: 'video/mp4' } };
  });
  return changed ? { ...source, people } : source;
}

/** One line while something is being made: preparing (with how far), or failed. Empty when there is nothing to say. */
export function footageLine(views: ReadonlyArray<FootageView>, what: 'steady' | 'subject'): { text: string; tone: 'working' | 'ready' | 'failed' | 'none' } {
  if (views.length === 0) return { text: '', tone: 'none' };
  const working = views.some((v) => v.status === 'queued' || v.status === 'preparing' || v.status === 'none');
  if (working) {
    const share = views.reduce((sum, v) => sum + (v.status === 'ready' ? 1 : v.status === 'preparing' ? v.progress : 0), 0) / views.length;
    return { text: `${what === 'steady' ? 'Preparing steady picture' : 'Finding where they are'}… ${Math.round(share * 100)}%`, tone: 'working' };
  }
  const failed = views.find((v) => v.status === 'error');
  if (failed) {
    if (what === 'subject') return { text: /Python|OpenCV/.test(failed.error ?? '') ? comingSoonLine('Keep in frame') : 'Could not find where they are in this footage. The frame stays where you set it.', tone: 'failed' };
    return { text: 'The steady picture could not be made. The preview and exports show the footage as filmed.', tone: 'failed' };
  }
  return { text: what === 'steady' ? 'Showing the steady picture.' : 'Following them.', tone: 'ready' };
}

/** The samples as keepInFrame.ts reads them. */
export const samplesOf = (stored: ReadonlyArray<StoredSample>): SubjectSample[] => stored.map(([t, faces, m]) => ({ t, faces, ...(m ? { motion: m } : {}) }));

/**
 * How much of the camera's width a tile of this shape shows when the picture fills it (cover): the still
 * zone and "do both people fit" scale with it. `src`: the camera's size as recorded.
 */
export function windowShare(p: Picture | undefined, src: { w: number; h: number }, tile: { w: number; h: number }): number {
  const o = orientedSize(p, src);
  if (!(o.w > 0 && o.h > 0 && tile.w > 0 && tile.h > 0)) return DEFAULT_WINDOW;
  const k = Math.max(tile.w / o.w, tile.h / o.h) * (p?.zoom ?? 1);
  return Math.min(1, tile.w / (o.w * k));
}

/** The keyframes for a person's picture from the server's samples. */
export function keysFor(stored: ReadonlyArray<StoredSample>, mode: FollowMode, window: number): FollowKey[] {
  return followKeys(samplesOf(stored), mode, window);
}
