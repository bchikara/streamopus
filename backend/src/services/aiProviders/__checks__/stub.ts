import type { AiProviderSettings } from '../config';
import type { Fetcher } from '../types';

/** Shared bits for the provider checks: a fake fetch that records calls, and settings with nothing set. */

export interface Call { url: string; method: string; headers: Record<string, string>; body: unknown }

export function stubFetch(replies: Array<Response | ((call: Call) => Response)>): { fetch: Fetcher; calls: Call[] } {
  const calls: Call[] = [];
  const fetch: Fetcher = async (url, init) => {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init?.headers ?? {}) as Record<string, string>)) headers[k.toLowerCase()] = v;
    const call: Call = { url, method: init?.method ?? 'GET', headers, body: init?.body };
    calls.push(call);
    const next = replies.shift();
    if (!next) throw new Error(`no stub reply for ${url}`);
    return typeof next === 'function' ? next(call) : next;
  };
  return { fetch, calls };
}

export const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
export const bytes = (b: Buffer, status = 200): Response => new Response(new Uint8Array(b), { status, headers: { 'content-type': 'audio/mpeg' } });

export function settings(over: Partial<AiProviderSettings> = {}): AiProviderSettings {
  return {
    NODE_ENV: 'development', TRANSCRIBE_PROVIDER: '', TRANSLATE_PROVIDER: '', TTS_PROVIDER: '',
    TRANSCRIPTION_API_URL: 'http://localhost:5002', TRANSLATION_SERVICE_URL: 'http://localhost:5003', TTS_SERVICE_URL: 'http://localhost:5001',
    DEEPGRAM_API_KEY: '', DEEPGRAM_MODEL: 'nova-3', ASSEMBLYAI_API_KEY: '', ASSEMBLYAI_SPEECH_MODEL: '', OPENAI_API_KEY: '', OPENAI_TRANSCRIBE_MODEL: 'whisper-1',
    DEEPL_API_KEY: '', GOOGLE_CLOUD_API_KEY: '', ELEVENLABS_API_KEY: '', ELEVENLABS_MODEL: 'eleven_multilingual_v2',
    AZURE_SPEECH_KEY: '', AZURE_SPEECH_REGION: '', TTS_VOICE_FEMALE: '', TTS_VOICE_MALE: '',
    ENHANCE_PROVIDER: '', AUPHONIC_API_KEY: '', AVATAR_PROVIDER: '', TAVUS_API_KEY: '',
    ...over,
  };
}

let pass = 0;
let fail = 0;
export function ok(name: string, cond: boolean, detail?: unknown): void {
  if (cond) { pass++; process.stdout.write(`  PASS ${name}\n`); } else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}
export function done(): void {
  process.stdout.write(`${pass} passed, ${fail} failed\n`);
  if (fail > 0) process.exit(1);
}

export async function rejects(p: Promise<unknown>): Promise<Error | null> {
  try { await p; return null; } catch (e) { return e as Error; }
}
