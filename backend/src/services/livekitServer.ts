import { env } from '../config/env';
import { mirrorStageToRoom, readStageState } from './stageState';

/** LiveKit connection details shared by the token, stream and recording code. */
export function livekitConfig() {
  return {
    apiKey: env.LIVEKIT_API_KEY,
    apiSecret: env.LIVEKIT_API_SECRET,
    wsUrl: env.LIVEKIT_WS_URL,
    // The server SDK needs an http(s) address; a bare host:port made every egress call fail with "Invalid URL".
    host: env.LIVEKIT_WS_URL.replace(/^ws(s?):\/\//, 'http$1://'),
  };
}

export async function egressClient() {
  const { EgressClient } = await import('livekit-server-sdk');
  const { apiKey, apiSecret, host } = livekitConfig();
  return new EgressClient(host, apiKey, apiSecret);
}

/**
 * The egress page learns the stage, scene and brand only from the room's
 * metadata. That is mirrored on every stage change and on join, but the join
 * mirror often runs before the LiveKit room exists and is silently skipped, so
 * a recording or stream started before any stage change drew an empty
 * background. Mirror again right before any egress starts.
 */
export async function syncStageToRoom(sessionId: string): Promise<void> {
  const state = await readStageState(sessionId);
  if (state) await mirrorStageToRoom(state, { force: true });
}
