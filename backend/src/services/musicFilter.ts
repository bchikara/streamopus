import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import mongoose from 'mongoose';
import Setup from '../models/Setup';
import { Track } from '../models/Track';
import { Recording } from '../models/Project';
import { downloadFromR2, deleteTempFile, putFile } from './r2Service';
import { ffArgs } from '../utils/ffmpegInput';
import { logger } from '../utils/logger';
import {
  musicIsSilent, musicKeptOut, musicRisk, muteFilter, scenesPlayComputerSound, type MusicRisk, type SoundMute,
} from '../utils/musicFilter';

/**
 * Keep music out of recordings and clips (rules and the reasoning: utils/musicFilter.ts).
 * The take's facts are fixed when it starts (the setup can change later; the take keeps what it was
 * recorded with), copied from Session.recordingMusic to Recording.music by takeParts.ensureRecording.
 */

const run = promisify(execFile);
const FFMPEG_MS = 30 * 60_000;

export interface TakeMusic { out: boolean; computerSound: boolean }

/** The session's setup (the one chosen for it, else the host's default) as the take starts. */
export async function musicFactsForSession(s: { userId: unknown; live?: { setupId?: unknown } | null }): Promise<TakeMusic> {
  const hostId = String(s.userId);
  const setupId = s.live?.setupId ? String(s.live.setupId) : '';
  const query = mongoose.Types.ObjectId.isValid(setupId) ? { _id: setupId, userId: hostId } : { userId: hostId, isDefault: true };
  const setup = await Setup.findOne(query).select('musicOut destinations.platform scenes').lean<{ musicOut?: boolean; destinations?: Array<{ platform?: string }>; scenes?: unknown }>();
  return { out: musicKeptOut(setup), computerSound: scenesPlayComputerSound(setup?.scenes) };
}

/** What may be music in a take, from its stored facts and tracks. */
export async function takeMusicRisk(recordingId: string): Promise<MusicRisk & { durationSec: number }> {
  const [rec, sources] = await Promise.all([
    Recording.findById(recordingId).select('music duration').lean<{ music?: { out?: boolean; computerSound?: boolean }; duration?: number }>(),
    Track.distinct('sourceType', { recordingId, status: 'ready', isTranslatedTrack: { $ne: true } }) as Promise<string[]>,
  ]);
  return { ...musicRisk({ musicOut: rec?.music?.out, computerSound: rec?.music?.computerSound, sources }), durationSec: rec?.duration ?? 0 };
}

async function ffmpeg(args: string[]): Promise<string> {
  const { stderr } = await run('ffmpeg', ffArgs('ffmpeg', ['-hide_banner', '-nostdin', '-y', ...args]), { timeout: FFMPEG_MS, maxBuffer: 16 * 1024 * 1024 });
  return stderr;
}

/** The loudest sample of a file in dB, or null when it has no sound stream. */
export async function maxVolumeDb(file: string): Promise<number | null> {
  try {
    const err = await ffmpeg(['-i', file, '-vn', '-af', 'volumedetect', '-f', 'null', '-']);
    const m = /max_volume:\s*(-?[\d.]+|-inf) dB/.exec(err);
    if (!m) return null;
    return m[1] === '-inf' ? -Infinity : Number(m[1]);
  } catch (error) {
    logger.warn('Music track: could not measure its level', { error: (error as Error).message });
    return null;
  }
}

/** A music stream with no sound in it (the host played nothing) is not kept as a track. */
export async function musicStreamIsSilent(file: string): Promise<boolean> {
  return musicIsSilent(await maxVolumeDb(file));
}

const ENCODE: Record<string, string[]> = {
  mp3: ['-c:a', 'libmp3lame', '-b:a', '128k'],
  m4a: ['-c:a', 'aac', '-b:a', '160k'],
  webm: ['-c:a', 'libopus', '-b:a', '128k'],
  wav: ['-c:a', 'pcm_s16le'],
};

function extOf(format: string | undefined): string {
  const f = (format ?? '').toLowerCase();
  if (/mpeg|mp3/.test(f)) return 'mp3';
  if (/wav/.test(f)) return 'wav';
  if (/webm|ogg|opus/.test(f)) return 'webm';
  return 'm4a';
}

/**
 * Silences the stretches in every computer-sound track of the take, in its stored file (the
 * Library download, the editor and the content export all read that file). Idempotent: the
 * stretches are stored on the track and silencing a silent stretch again changes nothing.
 * The browser copy is dropped so playback reads the muted original.
 */
export async function muteComputerSound(recordingId: string, mutes: SoundMute[]): Promise<number> {
  const tracks = await Track.find({ recordingId, sourceType: 'system-audio', type: 'audio', status: 'ready' }).select('s3Key format soundMutes');
  let done = 0;
  for (const t of tracks) {
    if (!t.s3Key || t.s3Key.startsWith('pending-')) continue;
    const ext = extOf(t.format);
    const local = await downloadFromR2(t.s3Key);
    const out = path.join(os.tmpdir(), `cue-mute-${String(t._id)}-${Date.now()}.${ext}`);
    try {
      await ffmpeg(['-i', local, '-map', '0:a:0', '-af', muteFilter(mutes), ...ENCODE[ext], out]);
      await putFile(t.s3Key, out, ext === 'mp3' ? 'audio/mpeg' : ext === 'wav' ? 'audio/wav' : ext === 'webm' ? 'audio/webm' : 'audio/mp4');
      const size = fs.statSync(out).size;
      await Track.updateOne({ _id: t._id }, { $set: { soundMutes: mutes, size, 'proxy.status': 'none', 'proxy.reason': 'muted computer sound' } });
      done += 1;
    } finally {
      await deleteTempFile(local);
      fs.rmSync(out, { force: true });
    }
  }
  logger.info('Computer sound muted', { recordingId, tracks: done, stretches: mutes.length });
  return done;
}
