import mongoose from 'mongoose';
import { Track } from '../models/Track';
import type { EditSource } from './editSource';
import { shotsFor, type ShotsResult, type ShotsTrack } from './trackShots';

/**
 * Shots and picture activity per source of an edit (the take and each added
 * take or file), from each video track's analysis (services/trackShots.ts).
 * Used by GET /api/edits/:id/shots (ticks and Split at shots) and by the
 * boring finder in services/editCleanup.ts.
 */

/** Every picture of a source: each person's camera and shared screen, else the mixed program when it has one. */
export function videoTrackIds(source: EditSource): string[] {
  const ids = source.people.flatMap((p) => [p.video?.trackId, p.screen?.trackId]).filter((id): id is string => Boolean(id));
  if (ids.length === 0 && source.program && !source.audioOnly && /video|mp4|webm|mov/i.test(source.program.format)) ids.push(source.program.trackId);
  return ids;
}

async function tracksOf(ids: string[]): Promise<ShotsTrack[]> {
  if (ids.length === 0) return [];
  return Track.find({ _id: { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) } }).select('recordingId s3Key fps').lean<ShotsTrack[]>();
}

export type SourceShots = { status: 'ready'; cuts: number[] } | { status: 'preparing' | 'none' | 'error' };

/**
 * Where a source's shots change, in its own seconds. Only for a source with
 * one picture (an added file, a solo take): with several cameras a cut in
 * one is not a cut of the edit, so none are shown ('none').
 */
export async function sourceShots(source: EditSource): Promise<SourceShots> {
  const ids = videoTrackIds(source);
  if (ids.length !== 1) return { status: 'none' };
  const [track] = await tracksOf(ids);
  if (!track) return { status: 'none' };
  const r = await shotsFor(track);
  return r.status === 'ready' ? { status: 'ready', cuts: r.cuts } : { status: r.status };
}

export type SourceActivity = { status: 'ready'; tracks: Uint8Array[] } | { status: 'preparing' | 'none' };

/** How much every picture of a source moves ('none' when it has no picture; a picture that could not be read is left out). */
export async function sourceActivity(source: EditSource): Promise<SourceActivity> {
  const tracks = await tracksOf(videoTrackIds(source));
  if (tracks.length === 0) return { status: 'none' };
  const results: ShotsResult[] = await Promise.all(tracks.map((t) => shotsFor(t)));
  if (results.some((r) => r.status === 'preparing')) return { status: 'preparing' };
  const ready = results.flatMap((r) => (r.status === 'ready' ? [r.activity] : []));
  return ready.length ? { status: 'ready', tracks: ready } : { status: 'none' };
}
