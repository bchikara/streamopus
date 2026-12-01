import { DataPacket_Kind, RoomServiceClient } from 'livekit-server-sdk';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { applyOps, afterSlideChange, resetOps, slideChangeOps, EMPTY_ANNOT, type AnnotOp, type AnnotState } from '../utils/annotation';

/**
 * Marks drawn on the program right now, per session, and their way to the
 * stream. The studio and presenter windows get each batch over socket.io
 * (socket/handlers/presenterHandlers.ts); the stream renderer has no Cue
 * account, so batches reach it as LiveKit data messages on topic `annotate`,
 * coalesced to at most one message per RELAY_MS per session.
 *
 * Kept in memory only, never in Redis: marks are momentary (a slide or scene
 * change clears them) and a backend restart losing them is acceptable, so
 * nothing can come back after a restart either. Lifetime (utils/annotation.ts):
 * slide or scene change clears strokes unless Keep; the presentation stopping
 * (presentationStopped) or the session ending (endAnnotations, from
 * SessionStateService) drops everything, Keep included. With several API
 * servers this moves to the Redis studio store like talks
 * (services/talkStore.ts), which must then delete the key at the same points.
 */

export const ANNOTATE_TOPIC = 'annotate';
export const RELAY_MS = 80;

const states = new Map<string, AnnotState>();
const pending = new Map<string, AnnotOp[]>();
const timers = new Map<string, NodeJS.Timeout>();
let client: RoomServiceClient | null = null;

const rooms = (): RoomServiceClient => {
  client ??= new RoomServiceClient(env.LIVEKIT_WS_URL.replace(/^ws(s?):\/\//, 'http$1://'), env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET);
  return client;
};

export const annotOf = (sessionId: string): AnnotState => states.get(sessionId) ?? EMPTY_ANNOT;

async function flush(sessionId: string): Promise<void> {
  timers.delete(sessionId);
  const ops = pending.get(sessionId);
  pending.delete(sessionId);
  if (!ops?.length) return;
  try {
    await rooms().sendData(sessionId, new TextEncoder().encode(JSON.stringify({ ops })), DataPacket_Kind.RELIABLE, { topic: ANNOTATE_TOPIC });
  } catch (error) {
    // No video room yet: nobody is streaming, so nothing is lost.
    logger.debug('Annotation not relayed to the stream', { sessionId, error: (error as Error).message });
  }
}

function relay(sessionId: string, ops: AnnotOp[]): void {
  if (!ops.length) return;
  pending.set(sessionId, [...(pending.get(sessionId) ?? []), ...ops]);
  if (!timers.has(sessionId)) timers.set(sessionId, setTimeout(() => { void flush(sessionId); }, RELAY_MS));
}

/** A drawing batch: kept (strokes, spotlight) and sent on to the stream. */
export function recordOps(sessionId: string, ops: AnnotOp[]): void {
  const next = applyOps(annotOf(sessionId), ops);
  if (next.strokes.length || next.spot || next.keep) states.set(sessionId, next);
  else states.delete(sessionId);
  relay(sessionId, ops);
}

/** The slide changed: the ops everyone must apply (none when strokes are kept or there are none). */
export function slideChanged(sessionId: string): AnnotOp[] {
  const before = annotOf(sessionId);
  const ops = slideChangeOps(before);
  if (!ops.length) return [];
  states.set(sessionId, afterSlideChange(before).state);
  relay(sessionId, ops);
  return ops;
}

/** The on-air scene switched to one without a deck: the presentation stopped, so marks and Keep reset for everyone. */
export function presentationStopped(sessionId: string): AnnotOp[] {
  const ops = resetOps(annotOf(sessionId));
  states.delete(sessionId);
  relay(sessionId, ops);
  return ops;
}

/** The session ended: forget its marks, Keep and any batch not yet relayed, so the next show starts clean. */
export function endAnnotations(sessionId: string): void {
  states.delete(sessionId);
  pending.delete(sessionId);
  const timer = timers.get(sessionId);
  if (timer) clearTimeout(timer);
  timers.delete(sessionId);
}
