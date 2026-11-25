import axios from 'axios';
import { env } from '../config/env';

/**
 * Whether the speech services (TTS on :5001, translation on :5003) answer,
 * so screens can show a calm "not set up" line instead of a failure after
 * the person waited. Each answer is kept for 30 s: the Library asks on every
 * transcript open, and the health routes are cheap but not free.
 */

const KEEP_MS = 30_000;
const cache = new Map<string, { at: number; ok: boolean }>();

async function answers(url: string): Promise<boolean> {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.ok;
  let ok = false;
  try { ok = (await axios.get(url, { timeout: 2000 })).status < 500; } catch { ok = false; }
  cache.set(url, { at: Date.now(), ok });
  return ok;
}

export const ttsAvailable = (): Promise<boolean> => answers(`${env.TTS_SERVICE_URL.replace(/\/$/, '')}/health`);
export const translationAvailable = (): Promise<boolean> => answers(env.TRANSLATION_HEALTH_URL);

/** The code a route answers (with 503) when a speech service is not running; screens show their calm "not set up" line for it. */
export const SPEECH_UNAVAILABLE = 'ai-unavailable';
