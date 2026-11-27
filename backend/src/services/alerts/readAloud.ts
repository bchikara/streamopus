import crypto from 'crypto';
import axios from 'axios';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import { ttsProvider } from '../aiProviders';
import type { TtsRequest, TtsResult } from '../aiProviders/types';

/**
 * Read-aloud for alerts: the guarded line (utils/alertGuard.ts speechText)
 * spoken by the configured TTS provider (services/aiProviders; the local
 * XTTS service on :5001 in development). The audio is held in memory for a
 * couple of minutes under a random id and served at
 * /api/sessions/:id/alerts/speech/:clipId, because the stream renderer has no
 * Cue account. No voice set up, slow or failing: the alert plays silently.
 */

const KEEP_MS = 2 * 60_000;
const MAX_CLIPS = 40;
const MAX_BYTES = 4 * 1024 * 1024;
export const SPEECH_TIMEOUT_MS = 8000;

interface Clip { sessionId: string; audio: Buffer; type: string; expires: number }
const clips = new Map<string, Clip>();

export type Synth = (req: TtsRequest) => Promise<TtsResult>;

const typeOf = (ext: string): string => (ext.toLowerCase().includes('mp3') ? 'audio/mpeg' : 'audio/wav');

function sweep(now: number): void {
  for (const [id, c] of clips) if (c.expires <= now) clips.delete(id);
  while (clips.size >= MAX_CLIPS) {
    const oldest = clips.keys().next().value;
    if (oldest === undefined) break;
    clips.delete(oldest);
  }
}

/** The local service answers with a link: only its own address is fetched, never anywhere else. */
async function download(url: string): Promise<Buffer | null> {
  const own = new URL(env.TTS_SERVICE_URL);
  const asked = new URL(url, own);
  if (asked.origin !== own.origin) {
    logger.warn('Alert speech link refused: not the TTS service');
    return null;
  }
  const r = await axios.get<ArrayBuffer>(asked.toString(), { responseType: 'arraybuffer', timeout: SPEECH_TIMEOUT_MS, maxContentLength: MAX_BYTES });
  return Buffer.from(r.data);
}

async function audioOf(result: TtsResult): Promise<Buffer | null> {
  const audio = result.kind === 'bytes' ? result.audio : await download(result.url);
  return audio && audio.length > 0 && audio.length <= MAX_BYTES ? audio : null;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, () => { clearTimeout(t); resolve(null); });
  });
}

/** Speaks `text` and returns the clip's path, or null (no voice set up, too slow, refused). */
export async function speakAlert(sessionId: string, text: string, synth: Synth = (req) => ttsProvider().synthesize(req), now = Date.now()): Promise<string | null> {
  try {
    const result = await withTimeout(synth({ text, voiceId: 'jenny', gender: 'female', speed: 1, language: 'en' }), SPEECH_TIMEOUT_MS);
    if (!result) return null;
    const audio = await withTimeout(audioOf(result), SPEECH_TIMEOUT_MS);
    if (!audio) return null;
    sweep(now);
    const id = crypto.randomBytes(16).toString('hex');
    clips.set(id, { sessionId, audio, type: typeOf(result.ext), expires: now + KEEP_MS });
    return `/api/sessions/${sessionId}/alerts/speech/${id}`;
  } catch (error) {
    logger.warn('Alert not read aloud', { sessionId, error: (error as Error).message });
    return null;
  }
}

/** A held clip for the speech route, or null when unknown, expired or of another session. */
export function speechClip(sessionId: string, clipId: string, now = Date.now()): { audio: Buffer; type: string } | null {
  if (!/^[0-9a-f]{32}$/.test(clipId)) return null;
  const c = clips.get(clipId);
  if (!c || c.sessionId !== sessionId || c.expires <= now) return null;
  return { audio: c.audio, type: c.type };
}
