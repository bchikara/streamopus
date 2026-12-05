import crypto from 'crypto';
import { DataPacket_Kind, RoomServiceClient } from 'livekit-server-sdk';
import Session from '../models/Session';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { getIOSafe } from './socketService';
import { broadcastStage, mirrorStageToRoom, readStageState } from './stageState';
import { emitOverlayMoment } from './overlayFeed';
import { afterPackSwitch, normalizeShow, reduceShow, type ShowAction, type ShowCue, type ShowResult, type ShowState } from '../utils/showState';

/**
 * Runs one Show panel action on a session (docs/research/STREAM_CONTROL_PANEL.md
 * step 1). Lasting values are saved on the Session and reach the stream through
 * the stage state (studio socket + LiveKit room metadata); a moment goes out as
 * a LiveKit data message on topic `show`, so a late joiner never replays it.
 */

const MAX_WRITE_TRIES = 4;
export const SHOW_TOPIC = 'show';

export type ShowOutcome = { ok: true; show: ShowState; serverNow: number } | { ok: false; status: number; message: string };

type Step = (prev: ShowState, now: number) => ShowResult;

/** One write that only lands if nobody else wrote in between (two producers pressing at once both count). */
async function writeShow(sessionId: string, step: Step): Promise<ShowOutcome & { cue?: ShowCue | null }> {
  for (let i = 0; i < MAX_WRITE_TRIES; i++) {
    const doc = await Session.findById(sessionId).select('show').lean();
    if (!doc) return { ok: false, status: 404, message: 'Session not found' };
    const prev = normalizeShow(doc.show);
    const now = Date.now();
    const result = step(prev, now);
    if (!result.ok) return { ok: false, status: 400, message: result.message };
    // `null` in $in also matches a session that has no show yet.
    const guard = prev.rev === 0 ? { 'show.rev': { $in: [0, null] } } : { 'show.rev': prev.rev };
    const written = await Session.updateOne({ _id: sessionId, ...guard }, { $set: { show: result.show } });
    if (written.matchedCount === 1) return { ok: true, show: result.show, serverNow: now, cue: result.cue };
  }
  return { ok: false, status: 409, message: 'Someone else changed the show at the same moment. Try again.' };
}

async function sendCue(sessionId: string, cue: ShowCue): Promise<void> {
  try {
    const rooms = new RoomServiceClient(env.LIVEKIT_WS_URL.replace(/^ws(s?):\/\//, 'http$1://'), env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET);
    await rooms.sendData(sessionId, new TextEncoder().encode(JSON.stringify(cue)), DataPacket_Kind.RELIABLE, { topic: SHOW_TOPIC });
  } catch (error) {
    // No LiveKit room yet (nobody joined): a moment fired then has no one to see it.
    logger.warn('Show cue not sent', { sessionId, error: (error as Error).message });
  }
}

/** A pack switch takes the old pack's ticker, lower third and moment off air (utils/showState.ts afterPackSwitch). The caller broadcasts. */
export async function clearPackShow(sessionId: string): Promise<boolean> {
  const out = await writeShow(sessionId, (prev, now) => ({ ok: true, show: afterPackSwitch(prev, now), cue: null }));
  return out.ok;
}

export async function runShowAction(sessionId: string, action: ShowAction): Promise<ShowOutcome> {
  const out = await writeShow(sessionId, (prev, now) => reduceShow(prev, action, now, crypto.randomBytes(6).toString('hex')));
  if (!out.ok) return out;
  const io = getIOSafe();
  if (io) await broadcastStage(io, sessionId);
  else {
    const state = await readStageState(sessionId);
    if (state) await mirrorStageToRoom(state);
  }
  if (out.cue) {
    await sendCue(sessionId, out.cue);
    if (io) emitOverlayMoment(io, sessionId, out.cue);
  }
  return { ok: true, show: out.show, serverNow: out.serverNow };
}
