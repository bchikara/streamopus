import type { Transcript, TranscriptWord } from '../../types/services';
import { ProviderError, type Fetcher } from './types';

/** Helpers every adapter shares: reading answers, cutting long text, and building the editor's transcript shape. */

export const realFetch: Fetcher = (url, init) => fetch(url, init);
export const realSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The error text a provider gave, trimmed; never echoes request headers. */
async function errorText(res: Response): Promise<string> {
  const raw = await res.text().catch(() => '');
  try {
    const body = JSON.parse(raw) as { error?: unknown; message?: unknown; err_msg?: unknown; detail?: unknown };
    const e = body.error;
    const msg = typeof e === 'string' ? e : typeof (e as { message?: unknown })?.message === 'string' ? (e as { message: string }).message
      : typeof body.message === 'string' ? body.message : typeof body.err_msg === 'string' ? body.err_msg : typeof body.detail === 'string' ? body.detail : '';
    if (msg) return msg.slice(0, 300);
  } catch { /* not JSON */ }
  return raw.slice(0, 300) || `status ${res.status}`;
}

/** Throws ProviderError for any non-2xx answer. */
export async function ensureOk(provider: string, res: Response): Promise<Response> {
  if (res.ok) return res;
  throw new ProviderError(provider, res.status, await errorText(res));
}

export async function readJson(provider: string, res: Response): Promise<unknown> {
  await ensureOk(provider, res);
  try { return await res.json(); } catch { throw new ProviderError(provider, res.status, 'answer was not JSON'); }
}

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
export const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/**
 * Hosted speaker labels (0, 1 / "A", "B") as the editor's labels, "Speaker 1",
 * "Speaker 2", numbered by who speaks first (utils/speakerNames.ts names them later).
 */
export function speakerLabeler(): (raw: unknown) => string | undefined {
  const seen = new Map<string, string>();
  return (raw) => {
    if (raw === undefined || raw === null || raw === '') return undefined;
    const key = String(raw);
    let label = seen.get(key);
    if (!label) { label = `Speaker ${seen.size + 1}`; seen.set(key, label); }
    return label;
  };
}

export interface RawWord { start: number; end: number; text: string; confidence?: number; speaker?: string }

/** The shape the editor and the local service share (transcription-service/engines.py build_transcript). */
export function buildTranscript(language: string, words: RawWord[], duration?: number): Transcript {
  const out: TranscriptWord[] = [];
  for (const w of words) {
    const text = w.text.trim();
    if (!text) continue;
    out.push({
      start: round2(w.start),
      end: round2(Math.max(w.end, w.start)),
      text,
      confidence: round2(w.confidence ?? 1),
      ...(w.speaker ? { speaker: w.speaker } : {}),
    });
  }
  const last = out.length ? out[out.length - 1].end : 0;
  return { language: language || 'en', words: out, fullText: out.map((w) => w.text).join(' '), duration: round2(duration ?? last) };
}

const LANGUAGE_NAMES: Record<string, string> = {
  english: 'en', spanish: 'es', french: 'fr', german: 'de', italian: 'it', portuguese: 'pt', dutch: 'nl', russian: 'ru',
  chinese: 'zh', japanese: 'ja', korean: 'ko', arabic: 'ar', hindi: 'hi', turkish: 'tr', polish: 'pl', swedish: 'sv',
  ukrainian: 'uk', indonesian: 'id', vietnamese: 'vi', greek: 'el', czech: 'cs', danish: 'da', finnish: 'fi', norwegian: 'no',
  hebrew: 'he', thai: 'th', romanian: 'ro', hungarian: 'hu', tamil: 'ta', bengali: 'bn', urdu: 'ur', malay: 'ms',
};

/** "english" or "en-US" -> "en". Unknown names are kept as given. */
export function languageCode(raw: string | undefined, fallback = 'en'): string {
  if (!raw) return fallback;
  const v = raw.trim().toLowerCase();
  if (LANGUAGE_NAMES[v]) return LANGUAGE_NAMES[v];
  const base = v.split(/[-_]/)[0];
  return /^[a-z]{2,3}$/.test(base) ? base : v;
}

/**
 * Text cut into pieces of at most `max` characters, at sentence ends where
 * possible, then at spaces; nothing is lost and order is kept.
 */
export function chunkText(text: string, max: number): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= max) return [clean];
  const sentences = clean.match(/[^.!?。！？]+[.!?。！？]*\s*/g) ?? [clean];
  const out: string[] = [];
  let cur = '';
  const push = () => { if (cur.trim()) out.push(cur.trim()); cur = ''; };
  for (const s of sentences) {
    if (cur.length + s.length <= max) { cur += s; continue; }
    push();
    if (s.length <= max) { cur = s; continue; }
    for (const word of s.split(/(\s+)/)) {
      if (cur.length + word.length > max) push();
      cur += word.length > max ? '' : word;
      if (word.length > max) for (let i = 0; i < word.length; i += max) out.push(word.slice(i, i + max));
    }
  }
  push();
  return out;
}

/** Headers for a call to one of Cue's local Python services: JSON, plus the shared secret when one is set. */
export function serviceHeaders(secret: string | undefined): Record<string, string> {
  return { 'content-type': 'application/json', ...(secret ? { 'x-cue-service-secret': secret } : {}) };
}
