import mongoose from 'mongoose';
import { Redis } from 'ioredis';
import { env } from '../config/env';
import { storageReachable } from './r2Service';
import { livekitConfig } from './livekitServer';
import { lastBackupCheckOk } from './backup';
import { providerStatus, type ProviderInfo } from './aiProviders';

/**
 * What the app depends on, checked in parallel with short time limits.
 * Core (database, Redis, storage) decides whether this instance is healthy:
 * without them nothing works. Calls, streaming and the AI services are
 * reported but never mark the app down, so a transcription outage does not
 * pull every server out of the load balancer.
 */

type State = 'ok' | 'error';
const within = <T>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error('timeout')), ms))]);

async function redisOk(): Promise<boolean> {
  const r = new Redis({ host: env.REDIS_HOST, port: env.REDIS_PORT, connectTimeout: 1500, lazyConnect: true, maxRetriesPerRequest: 0 });
  try { await r.connect(); await r.ping(); return true; } catch { return false; } finally { r.disconnect(); }
}

/** The weekly restore check passed within the last 8 days (reported only when backups are on). */
async function backupsOk(): Promise<boolean> {
  const r = new Redis({ host: env.REDIS_HOST, port: env.REDIS_PORT, connectTimeout: 1500, lazyConnect: true, maxRetriesPerRequest: 0 });
  try { await r.connect(); return await lastBackupCheckOk(r); } catch { return false; } finally { r.disconnect(); }
}

async function livekitOk(): Promise<boolean> {
  const { RoomServiceClient } = await import('livekit-server-sdk');
  const { host, apiKey, apiSecret } = livekitConfig();
  await new RoomServiceClient(host, apiKey, apiSecret).listRooms();
  return true;
}

/** One health line per AI feature: which provider, ready or why not (never a key). */
export type ProviderLine = Pick<ProviderInfo, 'id' | 'label' | 'hosted' | 'ready' | 'reason' | 'note'>;

export async function healthReport(): Promise<{ ok: boolean; core: Record<string, State>; services: Record<string, State>; providers: Record<string, ProviderLine> }> {
  const run = async (fn: () => Promise<boolean>): Promise<State> => {
    try { return (await within(fn(), 2500)) ? 'ok' : 'error'; } catch { return 'error'; }
  };
  const [mongodb, redis, storage, livekit, ai] = await Promise.all([
    run(async () => mongoose.connection.readyState === 1),
    run(redisOk),
    run(storageReachable),
    run(livekitOk),
    within(providerStatus(), 2500).catch((): ProviderInfo[] => []),
  ]);
  // A feature is 'ok' when its provider is set up (and, for a local service, answering).
  const state = (kind: ProviderInfo['kind']): State => (ai.find((p) => p.kind === kind)?.ready ? 'ok' : 'error');
  const [transcription, translation, tts] = [state('transcribe'), state('translate'), state('tts')];
  const providers: Record<string, ProviderLine> = {};
  for (const p of ai) providers[p.kind] = { id: p.id, label: p.label, hosted: p.hosted, ready: p.ready, reason: p.reason, note: p.note };
  const core = { mongodb, redis, storage };
  const backups: Record<string, State> = env.BACKUP_ENABLED ? { backups: await run(backupsOk) } : {};
  return { ok: Object.values(core).every((v) => v === 'ok'), core, services: { livekit, transcription, translation, tts, ...backups }, providers };
}
