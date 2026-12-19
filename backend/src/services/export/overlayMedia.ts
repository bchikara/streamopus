import fs from 'fs';
import path from 'path';
import { CancelledError, probeMedia, runFfmpeg } from './ffmpegRun';
import { fetchOutside } from './inputs';
import type { PlannedSound } from './planAudio';
import { clockAt, VIDEO_END_SEC, videoSoundCuts, videoTime, type OverlayTrack } from './planOverlays';
import { FPS, SAMPLE_RATE, type Canvas } from './planTimeline';
import { slicePerson } from './renderAudio';
import { downloadTo } from './storage';
import { keyFilters } from './backgroundFilter';
import type { ChromaKey } from '../../utils/background';

/**
 * Video overlays (a media file added on top): their files, the still frames
 * the layer page draws, and their sound. The picture and the sound both run
 * on the overlay clock with the preview's rules (useOverlayClock.ts): a file
 * that loops starts again, one that does not holds its last frame and goes
 * quiet. Frames are decoded by ffmpeg straight from the file, never by the
 * browser, so every frame is the one planned.
 */

export interface VideoInput { path: string; length: number; loop: boolean; width: number; height: number; audio?: { channels: number; leadSec: number } }
export interface MediaContext { workDir: string; signal: AbortSignal }

const FRAME_BATCH = 150;
const OWN_ASSET = /^\/api\/setups\/assets\/([\w.-]+)$/;

/** A video overlay's file in the work folder, checked; null when it cannot be read (the export says so). */
async function prepareVideo(src: string, index: number, ctx: MediaContext, loop: boolean): Promise<VideoInput | null> {
  const file = path.join(ctx.workDir, `media_${index}`);
  try {
    if (!fs.existsSync(file)) {
      const own = OWN_ASSET.exec(src);
      if (own) await downloadTo(`uploads/setup-assets/${own[1]}`, `${file}.part`, ctx.signal);
      else if (/^https:\/\//.test(src)) await fetchOutside(src, `${file}.part`, ctx.signal);
      else return null;
      fs.renameSync(`${file}.part`, file);
    }
    const probe = await probeMedia(file);
    if (!probe.video || !(probe.durationSec > 0)) return null;
    return {
      path: file, length: probe.durationSec, loop, width: probe.video.width, height: probe.video.height,
      ...(probe.audio ? { audio: { channels: Math.min(2, Math.max(1, probe.audio.channels)), leadSec: probe.audio.leadSec } } : {}),
    };
  } catch {
    fs.rmSync(`${file}.part`, { force: true });
    if (ctx.signal.aborted) throw new CancelledError();
    return null;
  }
}

/** Every video overlay that is on screen, by overlay id. `logo`: the brand's logo, for a source of '@logo'. Unreadable ones are left out and reported. */
export async function prepareVideos(tracks: OverlayTrack[], logo: string, ctx: MediaContext): Promise<{ videos: Map<string, VideoInput>; failed: boolean }> {
  const videos = new Map<string, VideoInput>();
  let failed = false;
  for (const t of tracks) {
    if (t.overlay.layer.type !== 'video') continue;
    const raw = String(t.overlay.layer.props.src ?? '');
    const src = raw === '@logo' ? logo : raw;
    const input = src ? await prepareVideo(src, t.index, ctx, Boolean(t.overlay.layer.props.loop)) : null;
    if (input) videos.set(t.overlay.id, input);
    else if (src) failed = true;
  }
  return { videos, failed };
}

const EXACT = 'accurate_rnd+full_chroma_int';

/**
 * The scale to the decoded size, keyed first when the overlay has a key. The frames are first read the way an
 * unkeyed overlay's are (the file's own colour matrix) and re-expressed in BT.709, the space the key colour and
 * the preview's shader work in (overlays/keyer.ts computes BT.709 chroma from the browser's RGB); then ffmpeg
 * chromakey and despill with the camera's maths (backgroundFilter.ts keyFilters), the picture and its opacity
 * merged, and back to RGBA from BT.709.
 */
export function keyedScale(key: ChromaKey | undefined, size: { w: number; h: number }): string {
  if (!key) return `scale=${size.w}:${size.h}:flags=lanczos`;
  const k = keyFilters({ mode: 'canvas', method: 'key', key });
  const picture = k.despill.length ? k.despill.join(',') : 'null';
  return `scale=out_color_matrix=bt709:out_range=tv:flags=${EXACT},format=yuv444p,split[ka][kb];[kb]${k.key}[km];[ka]${picture}[kp];`
    + `[kp][km]alphamerge,scale=${size.w}:${size.h}:flags=lanczos+${EXACT}:in_color_matrix=bt709:in_range=tv,format=rgba`;
}

/** The size frames are decoded at: what the layer's box needs at most, never more than the file has. */
function frameSize(t: OverlayTrack, v: VideoInput, canvas: Canvas): { w: number; h: number } {
  const l = t.overlay.layer;
  const boxW = ((l.w / 100) * canvas.w) / Math.max(0.01, (100 - l.crop.l - l.crop.r) / 100);
  const boxH = ((l.h / 100) * canvas.h) / Math.max(0.01, (100 - l.crop.t - l.crop.b) / 100);
  const fit = String(l.props.fit) === 'contain' ? Math.min(boxW / v.width, boxH / v.height) : Math.max(boxW / v.width, boxH / v.height);
  const k = Math.min(1, fit);
  return { w: Math.max(2, Math.round((v.width * k) / 2) * 2), h: Math.max(2, Math.round((v.height * k) / 2) * 2) };
}

/**
 * Hands out the still frame of a video overlay for any frame of a chunk,
 * decoding a batch of consecutive frames at a time and removing a batch once
 * the next one is needed, so the work folder holds at most one batch per
 * video overlay.
 */
export class VideoFrames {
  private batch: { from: number; files: string[] } | null = null;

  constructor(private readonly t: OverlayTrack, private readonly v: VideoInput, private readonly canvas: Canvas, private readonly tag: string, private readonly ctx: MediaContext) {}

  /** The last frame of the run of visible frames that `frame` is in, inside [chunkStart, chunkEnd). */
  private runEnd(frame: number, chunkEnd: number): number {
    const r = this.t.runs.find((x) => frame >= x.from && frame < x.to);
    return Math.min(chunkEnd, r ? r.to : frame + 1);
  }

  /** The file name (in the work folder) of the frame shown on edit frame `frame`. */
  async frameAt(frame: number, chunkEnd: number): Promise<string> {
    if (this.batch && frame >= this.batch.from && frame < this.batch.from + this.batch.files.length) return this.batch.files[frame - this.batch.from];
    this.drop();
    const fps = this.t.fps ?? FPS;
    const clock = clockAt(this.t.pieces, frame / fps);
    const at = videoTime(clock, this.v.length, this.v.loop);
    // A batch never runs across the point where a looping file starts again: ffmpeg's -stream_loop seeks
    // every pass to -ss, so a wrap is a new batch starting near zero instead.
    const toWrap = this.v.loop ? Math.max(1, Math.ceil((this.v.length - at) * fps - 1e-6)) : Infinity;
    const count = Math.min(FRAME_BATCH, this.runEnd(frame, chunkEnd) - frame, toWrap);
    const size = frameSize(this.t, this.v, this.canvas);
    const stem = `vf_${this.tag}_${frame}`;
    const held = !this.v.loop && clock >= this.v.length - VIDEO_END_SEC;
    // A keyed video (EditOverlay.key) is keyed at the file's own size, then scaled, as see-through PNGs.
    const ext = this.t.overlay.key ? 'png' : 'jpg';
    const args = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
      ...(held ? ['-sseof', '-0.5'] : ['-ss', at.toFixed(6)]), '-i', this.v.path, '-an',
      '-vf', `fps=${fps}:start_time=0,${keyedScale(this.t.overlay.key, size)}${held ? '' : ',tpad=stop_mode=clone:stop=-1'}`,
      ...(held ? ['-update', '1'] : ['-frames:v', String(count)]), ...(ext === 'jpg' ? ['-q:v', '2'] : ['-compression_level', '1']),
      path.join(this.ctx.workDir, held ? `${stem}_last.${ext}` : `${stem}_%05d.${ext}`)];
    await runFfmpeg(args, { ...this.ctx, stallMs: 60_000 });
    const files = held
      ? Array.from({ length: count }, () => `${stem}_last.${ext}`)
      : Array.from({ length: count }, (_, i) => `${stem}_${String(i + 1).padStart(5, '0')}.${ext}`);
    for (let i = 1; i < files.length; i++) if (!fs.existsSync(path.join(this.ctx.workDir, files[i]))) files[i] = files[i - 1];
    this.batch = { from: frame, files };
    return files[0];
  }

  drop(): void {
    for (const f of new Set(this.batch?.files ?? [])) fs.rmSync(path.join(this.ctx.workDir, f), { force: true });
    this.batch = null;
  }
}

/**
 * The heard video overlays as added sounds for the mix (planAudio.ts
 * PlannedSound): each one's sound placed on the edit as one WAV as long as
 * the edit, at the layer's volume. Muted ones, and files with no sound, are
 * left out. `firstInput`: the mix input number the first one takes.
 */
export async function overlaySounds(tracks: OverlayTrack[], videos: Map<string, VideoInput>, totalSamples: number, firstInput: number, ctx: MediaContext): Promise<Array<PlannedSound & { path: string }>> {
  const out: Array<PlannedSound & { path: string }> = [];
  for (const t of tracks) {
    const v = videos.get(t.overlay.id);
    const l = t.overlay.layer;
    const volume = Math.min(1, Math.max(0, l.volume ?? 1));
    if (!v?.audio || l.muted || l.props.muted || volume <= 0) continue;
    const cuts = videoSoundCuts(t, v.length, v.loop);
    if (cuts.length === 0) continue;
    const wav = path.join(ctx.workDir, `overlay_sound_${t.index}.wav`);
    if (!fs.existsSync(wav)) {
      const pcm = path.join(ctx.workDir, `overlay_sound_${t.index}.pcm`);
      await slicePerson(v.path, v.audio.channels, cuts, totalSamples, pcm, ctx, undefined, v.audio.leadSec);
      await runFfmpeg(['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', '-f', 's16le', '-ar', String(SAMPLE_RATE), '-ac', String(v.audio.channels), '-i', pcm, '-c:a', 'pcm_s16le', '-rf64', 'auto', '-f', 'wav', `${wav}.part`], ctx);
      fs.renameSync(`${wav}.part`, wav);
      fs.rmSync(pcm, { force: true });
    }
    out.push({ input: firstInput + out.length, path: wav, start: 0, end: totalSamples / SAMPLE_RATE, at: 0, volume, fadeIn: 0, fadeOut: 0, duck: false });
  }
  return out;
}
