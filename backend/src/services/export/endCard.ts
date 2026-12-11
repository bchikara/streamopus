import fs from 'fs';
import path from 'path';
import { runFfmpeg } from './ffmpegRun';
import { ENCODER } from './planChunks';
import { audioEncodeArgs } from './planAudio';
import { containerArgs, containerOf, pixFmtOf, videoCodecArgs, type Encoder } from './codecs';
import type { Canvas } from './planTimeline';

/**
 * "Made with Cue" on Free exports (gap-growth-loops; Loom's "Made with Loom"
 * and Canva's free-plan mark): a short end card after the last frame, never a
 * mark over the content. It is one more chunk in the export's own codec and
 * container (planChunks.ts), so the join stays a copy; the sound is padded
 * with silence to the card's end (an AAC re-encode of the mix only). The card
 * is the light tape look: white, black words, a lime bar.
 *
 * Pure argument builders are checked by __checks__/end-card.check.ts.
 */

export const END_CARD_SEC = 2;

const FONT_CANDIDATES = [
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/truetype/inter/Inter-Bold.ttf',
  '/usr/share/fonts/opentype/inter/Inter-Bold.otf',
  '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
  '/System/Library/Fonts/Helvetica.ttc',
  '/Library/Fonts/Arial Bold.ttf',
];

let fontCache: string | null | undefined;
/** A bold font file the image or this machine has; null lets ffmpeg's fontconfig choose. */
export function endCardFont(): string | null {
  if (fontCache === undefined) fontCache = FONT_CANDIDATES.find((f) => fs.existsSync(f)) ?? null;
  return fontCache;
}

/** drawtext's own escaping for a value inside single quotes. */
export const drawtextEscape = (s: string): string => s.replace(/\\/g, '\\\\').replace(/'/g, "\u2019").replace(/:/g, '\\:').replace(/%/g, '\\%');

export const endCardFrames = (fps: number): number => Math.round(END_CARD_SEC * fps);

/** The ffmpeg command that writes the card as a picture-only chunk. */
export function endCardArgs(o: { canvas: Canvas; fps: number; encoder?: Encoder; outPath: string; site: string; font: string | null }): string[] {
  const { w, h } = o.canvas;
  const enc = o.encoder ?? ENCODER;
  const big = Math.max(18, Math.round(Math.min(w, h) * 0.075));
  const small = Math.max(12, Math.round(big * 0.42));
  const font = o.font ? `fontfile='${drawtextEscape(o.font)}':` : '';
  const barW = Math.round(big * 4.2);
  const barH = Math.max(4, Math.round(big * 0.16));
  const filters = [
    `drawtext=${font}text='${drawtextEscape('Made with Cue')}':fontsize=${big}:fontcolor=black:x=(w-text_w)/2:y=(h/2)-text_h`,
    `drawbox=x=(iw-${barW})/2:y=(ih/2)+${Math.round(big * 0.35)}:w=${barW}:h=${barH}:color=0xC7F000:t=fill`,
    `drawtext=${font}text='${drawtextEscape(o.site)}':fontsize=${small}:fontcolor=0x4A4E55:x=(w-text_w)/2:y=(h/2)+${Math.round(big * 0.35) + barH + Math.round(small * 0.9)}`,
    `format=${pixFmtOf(enc.codec, enc.quality)}`,
  ].join(',');
  return [
    '-hide_banner', '-nostdin', '-loglevel', 'error', '-nostats', '-progress', 'pipe:1', '-y',
    '-f', 'lavfi', '-i', `color=c=white:s=${w}x${h}:r=${o.fps}`,
    '-vf', filters, '-an', ...videoCodecArgs(enc, o.fps),
    '-r', String(o.fps), '-fps_mode', 'cfr', '-frames:v', String(endCardFrames(o.fps)), ...containerArgs(containerOf(enc.codec)), o.outPath,
  ];
}

/** The mix padded with silence to `totalSec` (an AAC m4a, as the mix is). */
export function padAudioArgs(src: string, out: string, totalSec: number): string[] {
  return ['-hide_banner', '-nostdin', '-loglevel', 'error', '-nostats', '-progress', 'pipe:1', '-y', '-i', src, '-af', `apad=whole_dur=${totalSec.toFixed(6)}`, '-t', totalSec.toFixed(6), ...audioEncodeArgs('m4a'), out];
}

/** The host shown under the words: the web app's address without the scheme. */
export const siteOf = (frontend: string): string => frontend.replace(/^https?:\/\//, '').replace(/\/.*$/, '') || 'cue';

export interface EndCardContext { signal: AbortSignal; workDir: string }

/**
 * Renders the card next to the chunks and pads the sound. Returns the card as
 * one more join entry, the sound to join, and the frames it added.
 */
export async function addEndCard(o: { canvas: Canvas; fps: number; encoder?: Encoder; site: string; audioPath: string | null; pictureFrames: number }, ctx: EndCardContext) {
  const card = path.join(ctx.workDir, `endcard.${containerOf(o.encoder?.codec)}`);
  await runFfmpeg(endCardArgs({ canvas: o.canvas, fps: o.fps, encoder: o.encoder, outPath: card, site: o.site, font: endCardFont() }), ctx);
  const frames = endCardFrames(o.fps);
  let audioPath = o.audioPath;
  if (o.audioPath) {
    audioPath = path.join(ctx.workDir, 'mix-endcard.m4a');
    await runFfmpeg(padAudioArgs(o.audioPath, audioPath, (o.pictureFrames + frames) / o.fps), ctx);
  }
  return { part: { path: card, frames }, audioPath, frames };
}
