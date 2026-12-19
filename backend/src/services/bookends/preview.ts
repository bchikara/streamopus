import fs from 'fs';
import os from 'os';
import path from 'path';
import mongoose from 'mongoose';
import { Export, Recording } from '../../models/Project';
import { NOT_TRASHED } from '../../utils/trashRules';
import { PREVIEW_SPAN_SEC, type ResolvedBookends } from '../../utils/bookendRules';
import { bookendAudio, fetchBookends } from '../export/bookends';
import { probeMedia, runFfmpeg } from '../export/ffmpegRun';
import { inputLink } from '../export/storage';
import { takeSoundTrack } from '../podcast/episodeMedia';
import { BookendError } from './showBookends';

/**
 * A short listen of how the intro and outro sit on a real episode of the show: the intro into the
 * first 15 s of it, a breath of silence, then its last 15 s into the outro, each part levelled to
 * -16 LUFS like a podcast episode. Made in the request (at most about four minutes of sound), in a
 * temporary folder that is removed afterwards; only a take or ready export of this show is read.
 */

const PREVIEW_MS = 120_000;
const GAP_SEC = 0.75;

/** The storage key of the sound to preview against: a ready export of the show, or a take of it. */
async function sourceKey(projectId: string, source: unknown): Promise<string> {
  const s = (source && typeof source === 'object' ? source : {}) as { kind?: unknown; id?: unknown };
  if (typeof s.id !== 'string' || !mongoose.Types.ObjectId.isValid(s.id)) throw new BookendError(400, 'Pick an export or a take of this show to preview with.');
  if (s.kind === 'export') {
    const row = await Export.findOne({ _id: s.id, projectId, status: { $in: ['ready', 'completed'] }, kind: { $in: ['audio', 'video'] } }).select('files').lean<{ files?: Array<{ key: string }> }>();
    if (!row?.files?.[0]?.key) throw new BookendError(404, 'That export is not ready.');
    return row.files[0].key;
  }
  if (s.kind === 'take') {
    const rec = await Recording.findOne({ _id: s.id, projectId, ...NOT_TRASHED }).select('_id').lean<{ _id: mongoose.Types.ObjectId }>();
    if (!rec) throw new BookendError(404, 'That take is not in this show.');
    try {
      return String((await takeSoundTrack(rec._id)).s3Key);
    } catch (error) {
      throw new BookendError(409, (error as Error).message);
    }
  }
  throw new BookendError(400, 'Pick an export or a take of this show to preview with.');
}

async function cut(link: string, out: string, from: 'start' | 'end', signal: AbortSignal): Promise<number> {
  const where = from === 'start' ? ['-i', link, '-t', String(PREVIEW_SPAN_SEC)] : ['-sseof', `-${PREVIEW_SPAN_SEC}`, '-i', link];
  await runFfmpeg(['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', ...where, '-vn', '-map', '0:a:0', '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s16le', out], { signal });
  return (await probeMedia(out)).durationSec;
}

/** Renders the preview MP3 and returns its bytes. */
export async function renderPreview(projectId: string, source: unknown, b: ResolvedBookends): Promise<Buffer> {
  const key = await sourceKey(projectId, source);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-bookend-preview-'));
  const signal = AbortSignal.timeout(PREVIEW_MS);
  const ctx = { signal, workDir: dir };
  try {
    const link = await inputLink(key);
    const inputs = await fetchBookends(b, dir, signal);
    const parts: string[] = [];
    if (inputs.intro) {
      const head = path.join(dir, 'head.wav');
      const sec = await cut(link, head, 'start', signal);
      const out = path.join(dir, 'part-intro.wav');
      await bookendAudio({ mainPath: head, mainSec: sec, inputs: { intro: inputs.intro }, b, overlap: true, loudness: '-16', format: 'wav', outPath: out }, ctx);
      parts.push(out);
    }
    if (inputs.outro) {
      const tail = path.join(dir, 'tail.wav');
      const sec = await cut(link, tail, 'end', signal);
      const out = path.join(dir, 'part-outro.wav');
      await bookendAudio({ mainPath: tail, mainSec: sec, inputs: { outro: inputs.outro }, b, overlap: true, loudness: '-16', format: 'wav', outPath: out }, ctx);
      parts.push(out);
    }
    const mp3 = path.join(dir, 'preview.mp3');
    const gap = `anullsrc=r=48000:cl=stereo:d=${GAP_SEC}`;
    const graph = parts.length === 2 ? `[0:a][2:a][1:a]concat=n=3:v=0:a=1[o]` : '[0:a]anull[o]';
    await runFfmpeg(['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', ...parts.flatMap((p) => ['-i', p]), ...(parts.length === 2 ? ['-f', 'lavfi', '-i', gap] : []), '-filter_complex', graph, '-map', '[o]', '-c:a', 'libmp3lame', '-b:a', '128k', mp3], { signal });
    return fs.readFileSync(mp3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
