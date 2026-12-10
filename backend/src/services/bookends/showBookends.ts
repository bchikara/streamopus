import mongoose from 'mongoose';
import { Asset } from '../../models/Asset';
import { ShowBookends } from '../../models/ShowBookends';
import { Recording } from '../../models/Project';
import {
  DEFAULT_SETTINGS, fileProblem, readSlot, readTiming, type BookendChoice, type BookendFile, type ResolvedBookends, type ShowBookendSettings,
} from '../../utils/bookendRules';
import { probeMedia } from '../export/ffmpegRun';
import { inputLink, storedSize } from '../export/storage';
import { logger } from '../../utils/logger';

/**
 * A show's saved intro and outro (models/ShowBookends.ts) and what one export or episode is made
 * with (`resolveBookends`). Files come only from the caller's own asset library and only from Cue's
 * own storage (`/api/setups/assets/<file>`); each is read by ffprobe before it is accepted.
 */

export class BookendError extends Error {
  constructor(public readonly status: number, message: string) { super(message); this.name = 'BookendError'; }
}

const OWN_FILE = /^\/api\/setups\/assets\/([\w.-]+)$/;
type Lean = { intro?: BookendFile; outro?: BookendFile; crossfadeSec?: number; duckDb?: number; updatedAt?: Date } | null;

const settingsOf = (row: Lean): ShowBookendSettings => ({
  ...(row?.intro ? { intro: row.intro } : {}), ...(row?.outro ? { outro: row.outro } : {}),
  crossfadeSec: row?.crossfadeSec ?? DEFAULT_SETTINGS.crossfadeSec, duckDb: row?.duckDb ?? DEFAULT_SETTINGS.duckDb,
});

/** The show's settings (defaults when none were saved). */
export async function readShowBookends(projectId: string): Promise<ShowBookendSettings & { updatedAt?: Date }> {
  const row = await ShowBookends.findOne({ projectId }).lean<Lean>();
  return { ...settingsOf(row), ...(row?.updatedAt ? { updatedAt: row.updatedAt } : {}) };
}

/** One of the caller's library files as an intro or outro, read and checked; refuses anything else. */
export async function fileFromAsset(userId: string, assetId: string, which: 'intro' | 'outro'): Promise<BookendFile> {
  if (!mongoose.Types.ObjectId.isValid(assetId)) throw new BookendError(400, 'Pick the intro and outro from your library.');
  const asset = await Asset.findOne({ _id: assetId, userId, kind: { $in: ['sound', 'video'] } }).select('name kind src').lean<{ _id: mongoose.Types.ObjectId; name: string; kind: 'sound' | 'video'; src: string }>();
  // Not the caller's, or not a sound or video: the same answer, so ids cannot be probed.
  const m = asset ? OWN_FILE.exec(asset.src) : null;
  if (!asset || !m) throw new BookendError(404, 'That file is not in your library.');
  const key = `uploads/setup-assets/${m[1]}`;
  const size = await storedSize(key);
  if (!size) throw new BookendError(409, 'That file is no longer stored. Upload it again.');
  let probe;
  try {
    probe = await probeMedia(await inputLink(key));
  } catch (error) {
    logger.warn('Bookend file unreadable', { assetId, error: (error as Error).message });
    throw new BookendError(422, 'That file could not be read. Try another one.');
  }
  const durationSec = probe.audio?.durationSec || probe.durationSec;
  const problem = fileProblem(which, { durationSec, audio: Boolean(probe.audio), video: Boolean(probe.video) }, size);
  if (problem) throw new BookendError(422, problem);
  return { assetId: String(asset._id), src: asset.src, name: asset.name.slice(0, 120), kind: probe.video ? 'video' : 'sound', durationSec: Math.round(durationSec * 1000) / 1000 };
}

/** PUT body: `intro`/`outro` an asset id, null to clear, absent to keep; `crossfadeSec`, `duckDb`. */
export async function saveShowBookends(projectId: string, userId: string, body: Record<string, unknown>): Promise<ShowBookendSettings> {
  const current = settingsOf(await ShowBookends.findOne({ projectId }).lean<Lean>());
  const timing = readTiming(body, current);
  if (typeof timing === 'string') throw new BookendError(400, timing);
  const next: ShowBookendSettings = { ...current, ...timing };
  for (const which of ['intro', 'outro'] as const) {
    const slot = readSlot(body[which]);
    if (slot === false) throw new BookendError(400, 'Pick the intro and outro from your library.');
    if (slot === null) delete next[which];
    else if (slot !== 'keep') next[which] = await fileFromAsset(userId, slot, which);
  }
  const unset = (['intro', 'outro'] as const).filter((w) => !next[w]);
  await ShowBookends.updateOne(
    { projectId },
    { $set: { userId, crossfadeSec: next.crossfadeSec, duckDb: next.duckDb, ...(next.intro ? { intro: next.intro } : {}), ...(next.outro ? { outro: next.outro } : {}) }, ...(unset.length ? { $unset: Object.fromEntries(unset.map((w) => [w, 1])) } : {}) },
    { upsert: true },
  );
  return next;
}

/** What an export or episode of this show is made with, or null for none. Custom files must be the caller's. */
export async function resolveBookends(projectId: string, userId: string, choice: BookendChoice): Promise<ResolvedBookends | null> {
  if (choice.mode === 'none') return null;
  const show = await readShowBookends(projectId);
  if (choice.mode === 'show') {
    if (!show.intro && !show.outro) return null;
    return { ...(show.intro ? { intro: show.intro } : {}), ...(show.outro ? { outro: show.outro } : {}), crossfadeSec: show.crossfadeSec, duckDb: show.duckDb };
  }
  const intro = choice.intro ? await fileFromAsset(userId, choice.intro, 'intro') : undefined;
  const outro = choice.outro ? await fileFromAsset(userId, choice.outro, 'outro') : undefined;
  if (!intro && !outro) return null;
  return { ...(intro ? { intro } : {}), ...(outro ? { outro } : {}), crossfadeSec: show.crossfadeSec, duckDb: show.duckDb };
}

/** The show a take belongs to. */
export async function showOfRecording(recordingId: unknown): Promise<string | null> {
  if (typeof recordingId !== 'string' && !(recordingId instanceof mongoose.Types.ObjectId)) return null;
  const rec = await Recording.findById(recordingId).select('projectId').lean<{ projectId?: mongoose.Types.ObjectId }>();
  return rec?.projectId ? String(rec.projectId) : null;
}
