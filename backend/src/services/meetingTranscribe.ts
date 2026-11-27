import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { noteWorker, noteWorkerLoad } from './monitoring/jobs';
import { bump } from './monitoring/signals';
import { transcriber } from './aiProviders';

/**
 * One short chunk of a person's mic through the configured speech-to-text
 * provider (services/aiProviders/; locally the Whisper service, which reads a file path).
 * The audio exists only for the length of this call: written to a private
 * temp folder, transcribed, and deleted in `finally`, whatever happened.
 * Nothing about it is logged except its size.
 */

export interface ChunkWords { language?: string; words: Array<{ start: number; end: number; text: string }> }

/** Whisper is shared with batch transcripts: a few chunks at a time, the rest wait their turn. */
const MAX_AT_ONCE = 2;
/** Beyond this many waiting, a chunk is refused: live text that arrives a minute late is not live. */
const MAX_WAITING = 12;
let running = 0;
const waiting: Array<() => void> = [];

export class TranscriberBusy extends Error {}
export class TranscriberDown extends Error {}

async function slot(): Promise<() => void> {
  if (running >= MAX_AT_ONCE) {
    if (waiting.length >= MAX_WAITING) throw new TranscriberBusy('busy');
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  running++;
  noteWorkerLoad('meeting-transcription', { running, waiting: waiting.length });
  return () => { running--; waiting.shift()?.(); noteWorkerLoad('meeting-transcription', { running, waiting: waiting.length }); };
}

const EXT: Record<string, string> = { 'audio/webm': '.webm', 'audio/ogg': '.ogg', 'audio/mp4': '.m4a', 'audio/wav': '.wav' };

export function extensionFor(mime: string): string {
  return EXT[mime.split(';')[0].trim().toLowerCase()] ?? '.webm';
}

function asWords(body: unknown): ChunkWords {
  const t = (body as { transcript?: { language?: unknown; words?: unknown } })?.transcript;
  const raw = Array.isArray(t?.words) ? t.words : [];
  const words = raw
    .map((w: unknown) => w as { start?: unknown; end?: unknown; text?: unknown })
    .filter((w) => typeof w.start === 'number' && typeof w.end === 'number' && typeof w.text === 'string')
    .map((w) => ({ start: w.start as number, end: w.end as number, text: w.text as string }));
  return { language: typeof t?.language === 'string' ? t.language : undefined, words };
}

export async function transcribeChunk(audio: Buffer, mime: string, language?: string): Promise<ChunkWords> {
  const release = await slot();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cue-meeting-'));
  try {
    const file = path.join(dir, `chunk${extensionFor(mime)}`);
    await fs.writeFile(file, audio, { mode: 0o600 });
    const t = await transcriber().transcribe({ file, language, timeoutMs: 30_000 });
    noteWorker('meeting-transcription', true);
    return asWords({ transcript: t });
  } catch (error) {
    // Transcription down: /health/ready shows the worker in error and counts `transcription-down` for the alert.
    bump('transcription-down');
    noteWorker('meeting-transcription', false, error);
    if (error instanceof TranscriberBusy || error instanceof TranscriberDown) throw error;
    throw new TranscriberDown((error as Error).message);
  } finally {
    release();
    await fs.rm(dir, { recursive: true, force: true });
  }
}
