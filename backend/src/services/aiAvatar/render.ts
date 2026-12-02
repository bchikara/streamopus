import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { env } from '../../config/env';
import { AvatarVideo, type IAvatarVideo } from '../../models/AvatarVideo';
import { logger } from '../../utils/logger';
import { outputMetadata } from '../../utils/avatarRules';
import { aiRegistry, ttsProvider } from '../aiProviders';
import type { AvatarJobState, AvatarProvider } from '../aiProviders/types';
import { VOICE_OPTIONS } from '../aiVoiceService';
import { admitFile } from '../media/admit';
import { SAFE_DEMUXERS, run } from '../media/probe';
import { ffArgs } from '../../utils/ffmpegInput';
import { deleteObject, getPresignedDownloadUrl, putFileStreamed } from '../r2Service';
import { createRecordingFromFile } from '../uploadRecordingService';
import { settleVideo } from './usage';

/**
 * One turn of a video's work (queues/aiAvatarQueue.ts runs it and queues the
 * next turn while the answer is 'again'):
 *   queued    -> claim, make Cue's AI voice audio when asked, ask the provider
 *                (its id is saved at once, so a later turn never asks twice)
 *   rendering -> ask the provider where it stands
 *   ready at the provider -> claim the store, download, stamp "AI-generated"
 *                into the file's metadata (no re-encode), store it as a take in
 *                the show (origin 'avatar'), delete the provider's copy and
 *                the voice audio.
 * Everything outside the database is in `RenderDeps`, so the checks can run
 * the whole turn with a fake provider and fake storage.
 */

export interface RenderDeps {
  provider: () => AvatarProvider | null;
  /** Cue's AI voice: the script as audio on disk. */
  speak: (script: string, voiceId: string, outBase: string) => Promise<string>;
  store: (key: string, file: string, type: string) => Promise<number>;
  link: (key: string) => Promise<string>;
  remove: (key: string) => Promise<boolean>;
  /** Writes the AI-generated metadata into a copy of the file. */
  stamp: (inFile: string, outFile: string, meta: Record<string, string>) => Promise<void>;
  /** The stored video becomes a take; returns its id and length. */
  addTake: (row: IAvatarVideo, key: string, file: string, size: number) => Promise<{ recordingId: string; durationSec: number }>;
}

/** Poll turns before giving up: every 15 s for 2 hours. */
export const MAX_TURNS = 480;
export const TURN_MS = 15_000;
const START_STALE_MS = 5 * 60_000;
const STORE_STALE_MS = 15 * 60_000;

async function speakWithCue(script: string, voiceId: string, outBase: string): Promise<string> {
  const voice = VOICE_OPTIONS.find((v) => v.id === voiceId);
  const res = await ttsProvider().synthesize({ text: script, voiceId, gender: voice?.gender ?? 'neutral', speed: 1 });
  if (res.kind === 'bytes') { await fs.writeFile(`${outBase}${res.ext}`, res.audio); return `${outBase}${res.ext}`; }
  // The local voice service answers with a link; only links on that service are fetched.
  if (!res.url.startsWith(env.TTS_SERVICE_URL)) throw new Error('voice link is not on the voice service');
  const got = await fetch(res.url);
  if (!got.ok) throw new Error(`voice download ${got.status}`);
  const file = `${outBase}${res.ext || '.wav'}`;
  await fs.writeFile(file, Buffer.from(await got.arrayBuffer()));
  return file;
}

async function stampWithFfmpeg(inFile: string, outFile: string, meta: Record<string, string>): Promise<void> {
  const tags = Object.entries(meta).flatMap(([k, v]) => ['-metadata', `${k}=${v}`]);
  // The provider's file is untrusted input: demuxer and protocol whitelists, like every other ffmpeg run (utils/ffmpegInput.ts).
  const r = await run('ffmpeg', ffArgs('ffmpeg', ['-y', '-v', 'error', '-format_whitelist', SAFE_DEMUXERS, '-i', inFile, '-map', '0', '-c', 'copy', ...tags, '-movflags', '+faststart', outFile]), 10 * 60_000);
  if (r.code !== 0) throw new Error(`could not label the video: ${r.err.slice(0, 200)}`);
}

async function addAsTake(row: IAvatarVideo, key: string, file: string, size: number): Promise<{ recordingId: string; durationSec: number }> {
  const admitted = await admitFile(file);
  if (!admitted.ok || admitted.probe.kind !== 'video') throw new Error('the provider sent a file that is not a video');
  const rec = await createRecordingFromFile({ userId: String(row.userId), projectId: String(row.projectId), name: row.title, size, r2Key: key, probe: admitted.probe, origin: 'avatar' });
  return { recordingId: String(rec._id), durationSec: admitted.probe.duration };
}

export const defaultRenderDeps: RenderDeps = {
  provider: () => aiRegistry().avatar,
  speak: speakWithCue,
  store: putFileStreamed,
  link: (key) => getPresignedDownloadUrl(key, 24 * 3600),
  remove: deleteObject,
  stamp: stampWithFfmpeg,
  addTake: addAsTake,
};

const keyBase = (row: IAvatarVideo): string => `uploads/ai-avatars/${String(row.userId)}`;

async function fail(id: unknown, message: string): Promise<'done'> {
  const r = await AvatarVideo.updateOne({ _id: id, status: { $in: ['queued', 'rendering'] } }, { $set: { status: 'failed', error: message.slice(0, 300), minutes: 0 }, $unset: { storingAt: 1 } });
  // Its reserved minutes go back (once: settleVideo claims the row).
  if (r.modifiedCount) await settleVideo(id, 0);
  return 'done';
}

/** queued -> rendering: exactly one turn gets to ask the provider. */
async function start(row: IAvatarVideo, deps: RenderDeps, provider: AvatarProvider): Promise<'again' | 'done'> {
  const claimed = await AvatarVideo.findOneAndUpdate(
    { _id: row._id, status: 'queued', providerVideoId: { $exists: false } },
    { $set: { status: 'rendering', beatAt: new Date(), progress: 0.02 } }, { new: true },
  );
  if (!claimed) return 'again';
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'cue-avatar-'));
  try {
    let audioUrl: string | undefined;
    if (row.voice.source === 'cue') {
      const audio = await deps.speak(row.script, row.voice.id, path.join(work, 'voice'));
      const key = `${keyBase(row)}/audio/${String(row._id)}${path.extname(audio)}`;
      await deps.store(key, audio, path.extname(audio) === '.mp3' ? 'audio/mpeg' : 'audio/wav');
      await AvatarVideo.updateOne({ _id: row._id }, { $set: { audioKey: key } });
      audioUrl = await deps.link(key);
    }
    const { providerVideoId } = await provider.renderVideo({ avatarId: row.avatar.id, name: row.title, ...(audioUrl ? { audioUrl } : { script: row.script }) });
    await AvatarVideo.updateOne({ _id: row._id }, { $set: { providerVideoId, beatAt: new Date(), progress: 0.05 } });
    return 'again';
  } catch (e) {
    logger.warn('Avatar video could not start', { videoId: String(row._id), error: (e as Error).message });
    return fail(row._id, 'The avatar provider did not take the video. Try again in a minute.');
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
}

/** The finished video, stored once as a take. */
async function finish(row: IAvatarVideo, downloadUrl: string, deps: RenderDeps, provider: AvatarProvider): Promise<'again' | 'done'> {
  const stale = new Date(Date.now() - STORE_STALE_MS);
  const claimed = await AvatarVideo.findOneAndUpdate(
    { _id: row._id, status: 'rendering', recordingId: { $exists: false }, $or: [{ storingAt: { $exists: false } }, { storingAt: { $lt: stale } }] },
    { $set: { storingAt: new Date(), progress: 0.95 } }, { new: true },
  );
  if (!claimed) return 'done';
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'cue-avatar-'));
  try {
    const raw = path.join(work, 'provider.mp4');
    const labelled = path.join(work, 'labelled.mp4');
    await provider.downloadVideo(downloadUrl, raw);
    await deps.stamp(raw, labelled, outputMetadata(row.provider, row.avatar.kind));
    const key = `${keyBase(row)}/videos/${String(row._id)}.mp4`;
    const size = await deps.store(key, labelled, 'video/mp4');
    const take = await deps.addTake(row, key, labelled, size);
    const minutes = Math.max(0.1, Math.ceil((take.durationSec / 60) * 10) / 10);
    await AvatarVideo.updateOne({ _id: row._id }, { $set: { status: 'ready', progress: 1, recordingId: take.recordingId, durationSec: take.durationSec, minutes }, $unset: { storingAt: 1 } });
    // Billed at its real length, also when that is longer than what was reserved.
    await settleVideo(row._id, minutes);
  } catch (e) {
    logger.warn('Avatar video could not be stored', { videoId: String(row._id), error: (e as Error).message });
    await fail(row._id, 'The video was made but could not be saved. Try again.');
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
  await cleanUpProviderSide(row, deps, provider);
  return 'done';
}

/** The provider's copy and the voice audio are not kept once the video is ours (or failed). */
export async function cleanUpProviderSide(row: Pick<IAvatarVideo, '_id' | 'providerVideoId' | 'audioKey'>, deps: Pick<RenderDeps, 'remove'>, provider: AvatarProvider | null): Promise<void> {
  const fresh = await AvatarVideo.findById(row._id).select('providerVideoId audioKey').lean<Pick<IAvatarVideo, 'providerVideoId' | 'audioKey'>>();
  const videoId = fresh?.providerVideoId ?? row.providerVideoId;
  const audioKey = fresh?.audioKey ?? row.audioKey;
  if (videoId && provider) await provider.deleteVideo(videoId).catch((e: Error) => logger.warn('Provider video not deleted', { error: e.message }));
  if (audioKey && (await deps.remove(audioKey))) await AvatarVideo.updateOne({ _id: row._id }, { $unset: { audioKey: 1 } });
}

export async function renderTurn(videoId: string, deps: RenderDeps = defaultRenderDeps): Promise<'again' | 'done'> {
  const row = await AvatarVideo.findById(videoId);
  if (!row || row.status === 'ready' || row.status === 'failed') return 'done';
  const provider = deps.provider();
  if (!provider) return fail(row._id, 'AI avatars were turned off on this server before the video was made.');
  if (row.status === 'queued') return start(row, deps, provider);
  if (!row.providerVideoId) {
    // A crash between asking the provider and saving its answer: we cannot know whether it is rendering.
    return Date.now() - row.beatAt.getTime() > START_STALE_MS ? fail(row._id, 'The video did not start. Try again.') : 'again';
  }
  // A provider that cannot be reached counts as a turn and is asked again later (MAX_TURNS still ends it).
  const state = await provider.videoStatus(row.providerVideoId).catch((e: Error): AvatarJobState => {
    logger.warn('Avatar video status could not be read', { videoId, error: e.message });
    return { state: 'pending' };
  });
  if (state.state === 'ready' && state.downloadUrl) return finish(row, state.downloadUrl, deps, provider);
  if (state.state === 'failed') {
    await fail(row._id, state.message);
    await cleanUpProviderSide(row, deps, provider);
    return 'done';
  }
  const turns = row.turns + 1;
  if (turns > MAX_TURNS) {
    await fail(row._id, 'The avatar provider took too long. Try again.');
    await cleanUpProviderSide(row, deps, provider);
    return 'done';
  }
  const progress = state.state === 'pending' && state.progress !== undefined ? Math.max(0.05, Math.min(0.94, state.progress)) : row.progress;
  await AvatarVideo.updateOne({ _id: row._id }, { $set: { turns, progress, beatAt: new Date() } });
  return 'again';
}
