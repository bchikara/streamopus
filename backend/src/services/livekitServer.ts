import { env } from '../config/env';
import type { EgressClient } from 'livekit-server-sdk';
import { mirrorStageToRoom, readStageState } from './stageState';
import { egressStubOn, fakeEgress } from './egressStub';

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

/** LiveKit's egress API; with EGRESS_STUB (tests, never production) the stand-in in services/egressStub.ts. */
export async function egressClient(): Promise<EgressClient> {
  const { EgressClient: Client } = await import('livekit-server-sdk');
  if (egressStubOn()) return fakeEgress() as unknown as EgressClient;
  const { apiKey, apiSecret, host } = livekitConfig();
  return new Client(host, apiKey, apiSecret);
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
