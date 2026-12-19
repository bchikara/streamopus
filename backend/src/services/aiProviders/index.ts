import { env } from '../../config/env';
import { viewingAs } from '../../startup/readOnlyGuard';
import { logger } from '../../utils/logger';
import { buildRegistry, requireProvider, type AiRegistry } from './registry';
import { isRecord, str } from './shared';
import type { AvatarProvider, Enhancer, ProviderInfo, ProviderKind, Transcriber, Translator, TtsProvider } from './types';

/**
 * The server's AI providers, built once from env. Callers ask for a provider
 * and get NotSetUpError when there is none, which routes answer as 503
 * 'ai-unavailable' and screens show as the calm "not set up" line.
 */

export { NotSetUpError, ProviderError } from './types';
export type { ProviderInfo } from './types';

let registry: AiRegistry | null = null;

export function aiRegistry(): AiRegistry {
  if (!registry) registry = buildRegistry(env);
  return registry;
}

/** Start-up lines: which provider runs each feature, and every reason one cannot. No keys are logged. */
export function logAiProviders(): void {
  const r = aiRegistry();
  for (const w of r.choices.warnings) logger.warn(`AI providers: ${w}`);
  const line = r.info().map((p) => `${p.kind}=${p.id}${p.ready ? '' : ` (not set up: ${p.reason})`}`).join(', ');
  logger.info(`AI providers: ${line}`);
}

export const transcriber = (): Transcriber => requireProvider(aiRegistry(), 'transcribe', aiRegistry().transcriber);
export const translator = (): Translator => requireProvider(aiRegistry(), 'translate', aiRegistry().translator);
export const ttsProvider = (): TtsProvider => requireProvider(aiRegistry(), 'tts', aiRegistry().tts);
export const enhancer = (): Enhancer => requireProvider(aiRegistry(), 'enhance', aiRegistry().enhancer);
export const avatarProvider = (): AvatarProvider => requireProvider(aiRegistry(), 'avatar', aiRegistry().avatar);

/** Configured (key present, licence allowed). Local services may still be down; see `providerStatus`. */
export const configured = (kind: ProviderKind): boolean => aiRegistry().choices[kind].ready;

const KEEP_MS = 30_000;
const cache = new Map<string, { at: number; ok: boolean; body: unknown }>();

/** Whether a local service's health route answers (kept 30 s), and what it said. */
async function probe(url: string): Promise<{ ok: boolean; body: unknown }> {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit;
  // Inside a staff "view as" read no request goes out, and nothing is cached that real users would then see.
  if (viewingAs()) return hit ?? { ok: false, body: null };
  let ok = false;
  let body: unknown = null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
    ok = res.status < 500;
    body = await res.json().catch(() => null);
  } catch { ok = false; }
  const entry = { at: Date.now(), ok, body };
  cache.set(url, entry);
  return entry;
}

/** What a local service says about itself at `path` (kept 30 s), or null when it does not answer. */
export async function localServiceSays(kind: 'transcribe' | 'tts', path: string): Promise<unknown> {
  const base = kind === 'transcribe' ? env.TRANSCRIPTION_API_URL : env.TTS_SERVICE_URL;
  const { ok, body } = await probe(`${base.replace(/\/$/, '')}${path}`);
  return ok ? body : null;
}

/** Local services' health routes. Local audio enhance runs inside this server (ffmpeg), so it has none. */
const HEALTH: Partial<Record<ProviderKind, () => string>> = {
  transcribe: () => `${env.TRANSCRIPTION_API_URL.replace(/\/$/, '')}/health`,
  translate: () => env.TRANSLATION_HEALTH_URL,
  tts: () => `${env.TTS_SERVICE_URL.replace(/\/$/, '')}/health`,
};

/** Ready to use now: configured, and for a local service also answering. */
export async function usable(kind: ProviderKind): Promise<boolean> {
  if (!configured(kind)) return false;
  const info = aiRegistry().info().find((p) => p.kind === kind);
  const health = HEALTH[kind];
  return info?.hosted || !health ? true : (await probe(health())).ok;
}

/** What the health line and Settings show: provider, ready or why not, and the local model size. */
export async function providerStatus(): Promise<ProviderInfo[]> {
  return Promise.all(aiRegistry().info().map(async (p): Promise<ProviderInfo> => {
    const health = HEALTH[p.kind];
    if (!p.ready || p.hosted || !health) return p;
    const { ok, body } = await probe(health());
    const model = p.kind === 'transcribe' && isRecord(body) ? str(body.model) : undefined;
    return { ...p, ready: ok, ...(ok ? {} : { reason: 'unreachable' as const }), ...(model ? { note: `model ${model}` } : {}) };
  }));
}
