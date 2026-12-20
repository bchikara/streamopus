import { EventEmitter } from 'events';
import { getIOSafe } from '../socketService';

/**
 * Live progress of Ask Cue runs, two ways (agent-run-log): the socket event
 * `agent-run` to the person's room `user:<id>` (crosses instances through
 * the Socket.io Redis adapter), and an in-process bus that
 * `GET /api/agent/runs/:id/events` streams as server-sent events from the
 * instance running the loop. Events carry tool names, tiers, outcomes,
 * timings and the model's plain-text lines; never tool inputs, outputs or
 * transcript text, and never an approval's token.
 */

export type RunEvent =
  | { type: 'step'; step: { at: string; kind: 'tool' | 'text' | 'approval'; tool?: string; tier?: number; ok?: boolean; ms?: number; confirmationId?: string; text?: string } }
  | { type: 'tool_started'; tool: string }
  | { type: 'usage'; costUsd: number; turns: number }
  | { type: 'end'; status: string; finalText: string };

const bus = new EventEmitter();
bus.setMaxListeners(1000);

export function publish(userId: string, runId: string, event: RunEvent): void {
  bus.emit(runId, event);
  try { getIOSafe()?.to(`user:${userId}`).emit('agent-run', { runId, ...event }); } catch { /* no sockets here (a worker or a check) */ }
}

/** Listens to one run's events on this instance; returns the unsubscribe. */
export function subscribe(runId: string, fn: (e: RunEvent) => void): () => void {
  bus.on(runId, fn);
  return () => { bus.off(runId, fn); };
}
