import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { TranscriptionService } from './transcriptionService';
import type { Transcript, TranscriptWord } from '../types/services';
import { logger } from '../utils/logger';
import { ffArgs } from '../utils/ffmpegInput';

/**
 * Transcribes a file of any length. Whisper is asked about one piece of about
 * five minutes at a time (Descript and Riverside also transcribe long audio in
 * pieces): a one-hour podcast is twelve short requests, each far inside the
 * request's time limit, with progress after every piece. Pieces are cut in the
 * middle of a pause near each five-minute mark, so no word is cut in two, and
 * every piece after the first is asked in the language found in the first, so a
 * piece of laughter or music cannot switch the language halfway through.
 */

const run = promisify(execFile);
/** Length of one piece. */
export const PIECE_SEC = 300;
/** How far before or after each mark a pause may be to cut there. */
export const WINDOW_SEC = 30;
/** Files up to this long go to Whisper whole, as before. */
export const WHOLE_MAX_SEC = 420;
const FFMPEG_MS = 20 * 60 * 1000;

export interface Quiet { start: number; end: number }

/** Pauses from ffmpeg's silencedetect output. A pause still open at the end of the file ends at `duration`. */
export function parseSilences(stderr: string, duration: number): Quiet[] {
  const out: Quiet[] = [];
  let open: number | null = null;
  for (const line of stderr.split('\n')) {
    const s = /silence_start: (-?[\d.]+)/.exec(line);
    if (s) { open = Math.max(0, Number(s[1])); continue; }
    const e = /silence_end: ([\d.]+)/.exec(line);
    if (e && open !== null) { out.push({ start: open, end: Number(e[1]) }); open = null; }
  }
  if (open !== null) out.push({ start: open, end: duration });
  return out;
}

/**
 * Where to cut, in seconds: near every PIECE_SEC, in the middle of the longest pause within WINDOW_SEC of the
 * mark (only its part inside the window counts), else exactly at the mark. The last piece is never shorter than
 * WINDOW_SEC: a file a little over a mark is not cut there.
 */
export function cutPoints(duration: number, quiet: Quiet[], piece = PIECE_SEC, window = WINDOW_SEC): number[] {
  const cuts: number[] = [];
  let from = 0;
  while (duration - from > piece + window) {
    const mark = from + piece;
    let best: { at: number; len: number } | null = null;
    for (const q of quiet) {
      const a = Math.max(q.start, mark - window);
      const b = Math.min(q.end, mark + window);
      if (b - a > 0 && (!best || b - a > best.len)) best = { at: (a + b) / 2, len: b - a };
    }
    const at = best ? best.at : mark;
    cuts.push(at);
    from = at;
  }
  return cuts;
}

/** Words of one piece moved onto the whole file's clock. */
export function shiftWords(words: TranscriptWord[], by: number): TranscriptWord[] {
  return words.map((w) => ({ ...w, start: w.start + by, end: w.end + by }));
}

async function seconds(file: string): Promise<number> {
  try {
    const { stdout } = await run('ffprobe', ffArgs('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file]), { timeout: 60_000 });
    const d = Number(stdout.trim());
    return Number.isFinite(d) ? d : 0;
  } catch {
    return 0;
  }
}

async function ffmpeg(args: string[]): Promise<string> {
  const { stderr } = await run('ffmpeg', ffArgs('ffmpeg', ['-hide_banner', '-nostdin', '-y', ...args]), { timeout: FFMPEG_MS, maxBuffer: 64 * 1024 * 1024 });
  return stderr;
}

/**
 * Hosted providers that take a whole file (Deepgram, AssemblyAI) get one small
 * 16 kHz mono FLAC of the whole take: one request, and speaker labels that
 * stay the same from start to end (pieces would number speakers afresh).
 */
async function transcribeWhole(audioPath: string, language: string | undefined, onProgress?: (share: number) => void): Promise<Transcript> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-transcribe-'));
  try {
    const flac = path.join(dir, 'all.flac');
    await ffmpeg(['-i', audioPath, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'flac', flac]);
    const t = await TranscriptionService.transcribeAudio(flac, language);
    onProgress?.(1);
    return t;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** `onProgress`: share of the file done, 0 to 1, after each piece. */
export async function transcribeFile(audioPath: string, language: string | undefined, recordingId: string, onProgress?: (share: number) => void): Promise<Transcript> {
  if (TranscriptionService.mode() === 'whole') return transcribeWhole(audioPath, language, onProgress);
  const length = await seconds(audioPath);
  // A provider with an upload limit (OpenAI, 25 MB) gets the small WAV copy below instead of a large original.
  const fits = fs.statSync(audioPath).size <= TranscriptionService.maxUploadBytes();
  if (length > 0 && length <= WHOLE_MAX_SEC && fits) {
    const t = await TranscriptionService.transcribeAudio(audioPath, language, recordingId);
    onProgress?.(1);
    return t;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-transcribe-'));
  try {
    // One small, exactly timed copy (16 kHz mono, what Whisper uses): browser recordings often carry no length.
    const wav = path.join(dir, 'all.wav');
    await ffmpeg(['-i', audioPath, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav]);
    const total = await seconds(wav);
    if (total <= WHOLE_MAX_SEC) {
      const t = await TranscriptionService.transcribeAudio(wav, language, recordingId);
      onProgress?.(1);
      return t;
    }
    const quiet = parseSilences(await ffmpeg(['-i', wav, '-af', 'silencedetect=noise=-35dB:d=0.3', '-f', 'null', '-']), total);
    const edges = [0, ...cutPoints(total, quiet), total];
    const words: TranscriptWord[] = [];
    let lang = language;
    for (let i = 0; i < edges.length - 1; i++) {
      const [from, to] = [edges[i], edges[i + 1]];
      const piece = path.join(dir, `piece-${i}.wav`);
      await ffmpeg(['-i', wav, '-ss', from.toFixed(3), '-to', to.toFixed(3), '-c:a', 'pcm_s16le', piece]);
      // No recording id: Whisper's own 0-100 per request would jump back at every piece; progress is ours here.
      const t = await TranscriptionService.transcribeAudio(piece, lang);
      if (!lang && t.words.length > 0) lang = t.language;
      words.push(...shiftWords(t.words, from));
      fs.rmSync(piece, { force: true });
      onProgress?.(to / total);
      logger.debug('Transcribed one piece', { recordingId, piece: i + 1, of: edges.length - 1, words: t.words.length });
    }
    return { language: lang ?? 'en', words, fullText: words.map((w) => w.text.trim()).filter(Boolean).join(' '), duration: total };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
