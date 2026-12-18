/**
 * A meeting's stage state as numbered copies and small changes, client side
 * (server: backend utils/stagePatch.ts and services/stagePatches.ts). The
 * server sends one whole numbered copy (`stage-state` with `rev` and `copy`),
 * then `stage-patch` messages that each name the copy they apply to. A patch
 * whose number does not match what this tab holds is never applied: the tab
 * asks for the whole state again, so a missed or reordered message can never
 * leave a wrong copy. A state without a number (a show) is taken as it is.
 *
 * Pure, no imports: __checks__/stage-patch.check.mjs.
 */

export type StageCopy = 'crew' | 'guest';
export interface StagePatch { set: Record<string, unknown>; gone: string[] }
export interface StagePatchMessage { sessionId: string; base: string; rev: string; copy: StageCopy; patch: StagePatch }

/** What this tab holds: the state, and its number when the server numbered it. */
export interface Held<S> { state: S; rev: string | null; copy: StageCopy | null }

export function applyStagePatch<S extends object>(prev: S, patch: StagePatch): S {
  const out: Record<string, unknown> = { ...(prev as Record<string, unknown>), ...patch.set };
  for (const k of patch.gone) delete out[k];
  return out as S;
}

/** A whole state arrived: hold it with its number (and without the numbering fields). */
export function receiveState<S extends { sessionId: string }>(raw: S & { rev?: unknown; copy?: unknown }): Held<S> {
  const { rev, copy, ...state } = raw;
  const numbered = typeof rev === 'string' && (copy === 'crew' || copy === 'guest');
  return { state: state as unknown as S, rev: numbered ? rev : null, copy: numbered ? copy : null };
}

/** A patch arrived: the next held copy, or `refetch` when it does not apply to what is held. */
export function receivePatch<S extends { sessionId: string }>(held: Held<S> | null, msg: StagePatchMessage): { held: Held<S> } | { refetch: true } {
  if (!held || held.state.sessionId !== msg.sessionId || held.rev !== msg.base || held.copy !== msg.copy) return { refetch: true };
  return { held: { state: applyStagePatch(held.state, msg.patch), rev: msg.rev, copy: msg.copy } };
}
