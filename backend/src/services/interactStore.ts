import mongoose from 'mongoose';
import Interaction from '../models/Interaction';
import { logger } from '../utils/logger';
import { airGraphic, emptyInteract, type InteractAir, type InteractState } from '../utils/interactState';
import { readJson, studioStore, updateJson } from './studioStore';

/**
 * Where a session's polls and Q&A live while the show runs: one JSON value in
 * the studio store (Redis, services/studioStore.ts, the same home as private
 * talks and cue cards), so every server instance and a restart agree. Saved
 * to Mongo (models/Interaction.ts) a few seconds after changes and when the
 * session ends; if the Redis copy has expired the Mongo copy is loaded back.
 */

const TTL_SECONDS = 2 * 24 * 60 * 60;
const SAVE_DELAY_MS = 5_000;

const keyOf = (sessionId: string) => `studio:interact:${sessionId}`;

function readState(raw: unknown): InteractState {
  const empty = emptyInteract();
  if (!raw || typeof raw !== 'object') return empty;
  const s = raw as Partial<InteractState>;
  return {
    polls: Array.isArray(s.polls) ? s.polls : [],
    questions: Array.isArray(s.questions) ? s.questions : [],
    qa: s.qa && typeof s.qa === 'object' ? { ...empty.qa, ...s.qa } : empty.qa,
    pinned: typeof s.pinned === 'string' ? s.pinned : null,
    air: s.air && typeof s.air === 'object' ? s.air : null,
    names: s.names && typeof s.names === 'object' ? s.names : {},
    rev: typeof s.rev === 'number' ? s.rev : 0,
  };
}

/** Put the saved copy back into the studio store when the live one has expired. */
async function ensureLoaded(sessionId: string): Promise<void> {
  if (await studioStore().get(keyOf(sessionId))) return;
  if (!mongoose.Types.ObjectId.isValid(sessionId)) return;
  const saved = await Interaction.findOne({ sessionId }).select('state').lean();
  if (saved?.state) await studioStore().set(keyOf(sessionId), JSON.stringify(readState(saved.state)), TTL_SECONDS);
}

export async function loadInteract(sessionId: string): Promise<InteractState> {
  await ensureLoaded(sessionId);
  return readState(await readJson<unknown>(keyOf(sessionId), null));
}

/** Read, change and write with no other change from this process in between. */
export async function changeInteract<R>(sessionId: string, change: (cur: InteractState) => { next: InteractState | null; result: R }): Promise<R> {
  await ensureLoaded(sessionId);
  const result = await updateJson<unknown, R>(keyOf(sessionId), TTL_SECONDS, null, (raw) => change(readState(raw)));
  scheduleSave(sessionId);
  return result;
}

/** The poll or question on the stream now, for the stage state (services/stageState.ts). */
export async function interactAirOf(sessionId: string): Promise<InteractAir | null> {
  try {
    const raw = await readJson<unknown>(keyOf(sessionId), null);
    return raw ? airGraphic(readState(raw)) : null;
  } catch (error) {
    logger.warn('Interaction graphic not read', { sessionId, error: (error as Error).message });
    return null;
  }
}

/** Copy the live state to Mongo now (session end, export). Nothing is written for a session with no polls or questions. */
export async function persistInteract(sessionId: string): Promise<InteractState | null> {
  try {
    if (!mongoose.Types.ObjectId.isValid(sessionId)) return null;
    const raw = await readJson<unknown>(keyOf(sessionId), null);
    if (!raw) return null;
    const state = readState(raw);
    if (!state.polls.length && !state.questions.length) return state;
    await Interaction.updateOne({ sessionId }, { $set: { state, savedAt: new Date() } }, { upsert: true });
    return state;
  } catch (error) {
    logger.error('Saving polls and questions failed', { sessionId, error: (error as Error).message });
    return null;
  }
}

const pendingSaves = new Map<string, NodeJS.Timeout>();

function scheduleSave(sessionId: string): void {
  const old = pendingSaves.get(sessionId);
  if (old) clearTimeout(old);
  const timer = setTimeout(() => { pendingSaves.delete(sessionId); void persistInteract(sessionId); }, SAVE_DELAY_MS);
  timer.unref?.();
  pendingSaves.set(sessionId, timer);
}

/** The latest state for an export: the live copy, else the saved one. */
export async function interactForExport(sessionId: string): Promise<InteractState> {
  const live = await persistInteract(sessionId);
  if (live) return live;
  const saved = mongoose.Types.ObjectId.isValid(sessionId) ? await Interaction.findOne({ sessionId }).select('state').lean() : null;
  return readState(saved?.state);
}

/** With the session (or the account): the saved copy and the live one. */
export async function deleteInteract(sessionIds: string[]): Promise<void> {
  const ids = sessionIds.filter((id) => mongoose.Types.ObjectId.isValid(id));
  if (!ids.length) return;
  await Interaction.deleteMany({ sessionId: { $in: ids } });
  await Promise.all(ids.map((id) => studioStore().del(keyOf(id))));
}
