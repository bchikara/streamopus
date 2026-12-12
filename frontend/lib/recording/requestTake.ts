import type { Socket } from 'socket.io-client';

/**
 * Asks the server to start a take (rec-selective-mixminus, security review round 8). The server makes the take id,
 * stamps what is recorded and binds the take to this session (backend services/takeSelection.ts stampTakeStart),
 * then answers here before it tells the room. No browser names a take id: the host's recorder starts under the id
 * answered here, everyone else's from the recording-started broadcast (hooks/useGuestRecordingTrigger.ts).
 */

export interface StartTakeAck {
  ok: boolean;
  recordingId?: string;
  /** The take's start and the server's clock when it answered, to place this recorder on the take (takeOrigin.ts). */
  recordingStartTime?: number;
  serverNow?: number;
  message?: string;
  /** No answer came (not connected, or it timed out): nothing else will say so. */
  noAnswer?: boolean;
}

export interface StartTakePayload { sessionId: string; recommendedQuality: { videoQuality: string; audioQuality: string } }

const ANSWER_MS = 15_000;

const readAck = (raw: unknown): StartTakeAck => {
  if (!raw || typeof raw !== 'object') return { ok: false, noAnswer: true };
  const r = raw as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  return {
    ok: r.ok === true,
    recordingId: typeof r.recordingId === 'string' && r.recordingId ? r.recordingId : undefined,
    recordingStartTime: num(r.recordingStartTime),
    serverNow: num(r.serverNow),
    message: typeof r.message === 'string' ? r.message : undefined,
  };
};

export function requestTake(socket: Pick<Socket, 'timeout'> | null, payload: StartTakePayload, timeoutMs = ANSWER_MS): Promise<StartTakeAck> {
  if (!socket) return Promise.resolve({ ok: false, noAnswer: true });
  return new Promise((resolve) => {
    socket.timeout(timeoutMs).emit('start-recording', payload, (err: Error | null, raw?: unknown) => {
      resolve(err ? { ok: false, noAnswer: true } : readAck(raw));
    });
  });
}
