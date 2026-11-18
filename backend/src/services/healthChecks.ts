import axios from 'axios';
import mongoose from 'mongoose';
import { Redis } from 'ioredis';
import { env } from '../config/env';
import { storageReachable } from './r2Service';
import { livekitConfig } from './livekitServer';
import { lastBackupCheckOk } from './backup';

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

const httpOk = async (url: string) => (await axios.get(url, { timeout: 2000 })).status < 500;

export async function healthReport(): Promise<{ ok: boolean; core: Record<string, State>; services: Record<string, State> }> {
  const run = async (fn: () => Promise<boolean>): Promise<State> => {
    try { return (await within(fn(), 2500)) ? 'ok' : 'error'; } catch { return 'error'; }
  };
  const [mongodb, redis, storage, livekit, transcription, translation, tts] = await Promise.all([
    run(async () => mongoose.connection.readyState === 1),
    run(redisOk),
    run(storageReachable),
    run(livekitOk),
    run(() => httpOk(`${env.TRANSCRIPTION_API_URL.replace(/\/$/, '')}/health`)),
    run(() => httpOk(env.TRANSLATION_HEALTH_URL)),
    run(() => httpOk(`${env.TTS_SERVICE_URL.replace(/\/$/, '')}/health`)),
  ]);
  const core = { mongodb, redis, storage };
  const backups: Record<string, State> = env.BACKUP_ENABLED ? { backups: await run(backupsOk) } : {};
  return { ok: Object.values(core).every((v) => v === 'ok'), core, services: { livekit, transcription, translation, tts, ...backups } };
}
