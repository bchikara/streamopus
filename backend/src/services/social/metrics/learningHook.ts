import { logger } from '../../../utils/logger';
import type { WorkedSignal } from './performanceMath';

/**
 * The clean hook for clip score learning (tracker ana-content-performance).
 * Every time a workspace's content performance is computed, its "what worked"
 * signals (length, hook, topic, posting time, each with its lift over the
 * platform's usual views and the number of posts) are handed to whoever
 * registered here. Nothing is registered in this build: the AI quality
 * branch that tunes the clip score had not merged when this was written, so
 * this is a no-op until it calls `onWorkedSignals` at start-up. The rows the
 * scoring side already reads (`outcomes.ts outcomesForScoring`) are unchanged.
 * A listener must never throw into the request; errors are logged here.
 */

export type WorkedListener = (workspaceId: string, signals: WorkedSignal[]) => void | Promise<void>;

const listeners: WorkedListener[] = [];

export function onWorkedSignals(fn: WorkedListener): () => void {
  listeners.push(fn);
  return () => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); };
}

export function publishWorkedSignals(workspaceId: string, signals: WorkedSignal[]): void {
  for (const fn of listeners) {
    Promise.resolve().then(() => fn(workspaceId, signals)).catch((e: unknown) => logger.warn('A score-learning listener failed', { error: (e as Error).message }));
  }
}
