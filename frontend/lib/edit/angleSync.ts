/**
 * Camera sync offsets: Sync by sound and nudges inside the editor. Mirrors backend utils/camOffsets.ts.
 *
 * `doc.camOffsets[trackId]` is how many seconds a camera file's picture plays later than it was recorded
 * on the take's clock, so the player and the export read it at `source - slot - offset`. Only pictures
 * move; the sound the edit plays stays where it is, so a camera whose own sound is the one heard (a
 * person with no separate voice file) is never moved. Absent means 0: an old edit plays exactly as
 * before. Before a moved camera's file starts it shows black in the export (nothing in the preview).
 *
 * Research (Premiere "Synchronize" by audio, Final Cut "Synchronize clips", Resolve "Auto sync audio",
 * PluralEyes): pick the reference, sync the others to it by their sound, show how sure each match is,
 * say plainly when one did not match, and allow nudging a clip by frames or milliseconds afterwards.
 * Checked by lib/edit/__checks__/angle-sync.check.mjs.
 */

import type { SourcePerson } from './api';
import { round3, type EditDoc } from './doc';

export const MAX_CAM_OFFSET_SEC = 600;
const MAX_CAM_OFFSETS = 64;
/** One frame at the edit's 30 fps when a file does not say its own. */
export const frameSec = (fps?: number): number => 1 / (fps && fps > 0 ? fps : 30);

export const camOffsetOf = (doc: Pick<EditDoc, 'camOffsets'>, trackId: string | undefined): number => (trackId ? doc.camOffsets?.[trackId] ?? 0 : 0);

/** Where a file plays at a SOURCE moment: its source's slot and its own offset taken off. */
export const fileTime = (source: number, slot: number, offset: number): number => source - slot - offset;

/** The document with these offsets set (0 removes one), held to range, to the millisecond. Null when nothing changes. */
export function withCamOffsets(doc: EditDoc, changes: Readonly<Record<string, number>>): EditDoc | null {
  const next: Record<string, number> = { ...(doc.camOffsets ?? {}) };
  for (const [id, raw] of Object.entries(changes)) {
    if (!Number.isFinite(raw)) continue;
    const sec = round3(Math.min(MAX_CAM_OFFSET_SEC, Math.max(-MAX_CAM_OFFSET_SEC, raw)));
    if (sec === 0) delete next[id]; else next[id] = sec;
  }
  const keys = Object.keys(next).slice(0, MAX_CAM_OFFSETS);
  const tidy = Object.fromEntries(keys.map((k) => [k, next[k]]));
  if (JSON.stringify(tidy) === JSON.stringify(doc.camOffsets ?? {})) return null;
  const { camOffsets: _old, ...rest } = doc;
  return keys.length ? { ...rest, camOffsets: tidy } : rest;
}

/** Moves one camera by `deltaSec` (a frame, 10 ms) on top of where it is. */
export const nudgeCam = (doc: EditDoc, trackId: string, deltaSec: number): EditDoc | null => withCamOffsets(doc, { [trackId]: camOffsetOf(doc, trackId) + deltaSec });

/** A file of the take that can take part in Sync by sound. `movable`: a picture that is not the sound heard. */
export interface SyncFile { id: string; personId: string; label: string; kind: 'camera' | 'voice'; hasAudio: boolean; movable: boolean; fps?: number }

/** Every camera and voice file of a source's people shown, in the take's order. */
export function syncFilesOf(people: ReadonlyArray<SourcePerson>, doc: Pick<EditDoc, 'people'>): SyncFile[] {
  const out: SyncFile[] = [];
  for (const p of people) {
    if (doc.people[p.id]?.hidden === true) continue;
    const cams = p.video ? [p.video, ...(p.angles ?? [])] : [];
    cams.forEach((ref, i) => out.push({
      id: ref.trackId, personId: p.id, label: cams.length > 1 ? `${p.name} camera ${i + 1}` : `${p.name} camera`, kind: 'camera',
      hasAudio: ref.hasAudio === true, movable: i > 0 || Boolean(p.audio) || ref.hasAudio !== true, ...(ref.fps ? { fps: ref.fps } : {}),
    }));
    if (p.audio) out.push({ id: p.audio.trackId, personId: p.id, label: `${p.name} sound`, kind: 'voice', hasAudio: true, movable: false });
  }
  return out;
}

/** The reference a sync starts from: the first file whose sound is heard and never moves, else the first with sound. */
export function defaultReference(files: ReadonlyArray<SyncFile>): string | null {
  return (files.find((f) => f.hasAudio && !f.movable) ?? files.find((f) => f.hasAudio))?.id ?? null;
}

/** The cameras a sync against `reference` moves: every movable one with sound but the reference. */
export const syncTargets = (files: ReadonlyArray<SyncFile>, reference: string): SyncFile[] => files.filter((f) => f.movable && f.hasAudio && f.id !== reference);

/** What the server answers per file (backend services/multitrack/angleSync.ts). */
export interface SyncResult { id: string; found: boolean; offsetSec: number; confidence: number; driftPpm: number; reason?: string }

/** The answer as offsets: each camera found goes where its sound puts it on the reference, which keeps its own offset. Null when nothing moves. */
export function applySync(doc: EditDoc, reference: string, results: ReadonlyArray<SyncResult>): EditDoc | null {
  const base = camOffsetOf(doc, reference);
  const changes = Object.fromEntries(results.filter((r) => r.found).map((r) => [r.id, base + r.offsetSec]));
  return Object.keys(changes).length ? withCamOffsets(doc, changes) : null;
}

/** How sure a match is, in words (the multitrack dialog's words). */
export function matchWords(r: Pick<SyncResult, 'found' | 'confidence'>): string {
  if (!r.found) return 'Not found';
  return r.confidence >= 0.8 ? 'Synced' : r.confidence >= 0.5 ? 'Synced, check it' : 'Weak match, check it';
}

/** Clock drift left in after a sync (offsets do not change speed): how far apart it gets by the end, in ms; 0 when it stays within a frame. */
export function driftMs(driftPpm: number, durationSec: number): number {
  const ms = Math.round(Math.abs(driftPpm) * 1e-6 * durationSec * 1000);
  return ms * 1e-3 < frameSec() ? 0 : ms;
}
