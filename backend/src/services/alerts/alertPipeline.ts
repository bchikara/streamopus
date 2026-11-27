import { DataPacket_Kind, RoomServiceClient } from 'livekit-server-sdk';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import { getIOSafe } from '../socketService';
import { readStageState } from '../stageState';
import { speechMs, speechText } from '../../utils/alertGuard';
import { alertTemplate, findAlertLayer, formatAlert } from '../../utils/alertLayer';
import type { AlertEvent } from '../../utils/alertEvent';
import { AlertQueue, type AlertPlay, type AlertsSnapshot, type Prepared } from './alertQueue';
import { speakAlert } from './readAloud';

/**
 * The session's alert pipeline, wired to the real world: templates and the
 * read-aloud switch come from the on-air scene's Alerts layer; an alert going
 * on screen is a LiveKit data message on topic `alerts` (the studio program
 * and the stream renderer both draw it; data messages are never replayed, so
 * a late joiner does not repeat an old alert); the queue's state goes to the
 * studio over socket.io as `alerts:state` for the Alerts card.
 */

export const ALERTS_TOPIC = 'alerts';
const ALERT_MS_CEILING = 20_000;

/** What renderers get: the event without its server bookkeeping. */
export function alertMessage(play: AlertPlay): Record<string, unknown> {
  const { kind, name, amount, currency, message, source } = play.event;
  return { kind: 'alert', id: play.id, event: { kind, name, amount, currency, message, source }, ms: play.ms, speech: play.speech };
}

async function sendToRoom(sessionId: string, body: Record<string, unknown>): Promise<void> {
  try {
    const rooms = new RoomServiceClient(env.LIVEKIT_WS_URL.replace(/^ws(s?):\/\//, 'http$1://'), env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET);
    await rooms.sendData(sessionId, new TextEncoder().encode(JSON.stringify(body)), DataPacket_Kind.RELIABLE, { topic: ALERTS_TOPIC });
  } catch (error) {
    // No LiveKit room yet (nobody joined): nobody is there to see it.
    logger.warn('Alert not sent to the room', { sessionId, error: (error as Error).message });
  }
}

async function onAirAlertLayer(sessionId: string) {
  try {
    const state = await readStageState(sessionId);
    return findAlertLayer(state?.scene?.active ?? null);
  } catch (error) {
    logger.warn('Alert template not read', { sessionId, error: (error as Error).message });
    return null;
  }
}

/** Template time, longer when the voice needs it; skipped when the kind is off. */
export async function prepareAlert(sessionId: string, event: AlertEvent): Promise<Prepared | null> {
  const layer = await onAirAlertLayer(sessionId);
  const tpl = alertTemplate(layer?.props ?? {}, event.kind);
  if (!tpl.on) return null;
  if (!layer || layer.props.readAloud !== true) return { ms: tpl.ms, speech: null };
  const line = speechText(formatAlert(tpl.text, event), tpl.text.includes('{message}') ? undefined : event.message);
  const speech = line ? await speakAlert(sessionId, line) : null;
  const ms = speech && line ? Math.min(ALERT_MS_CEILING, Math.max(tpl.ms, speechMs(line))) : tpl.ms;
  return { ms, speech };
}

function emitState(sessionId: string, snapshot: AlertsSnapshot): void {
  getIOSafe()?.to(`studio:${sessionId}`).emit('alerts:state', { sessionId, ...snapshot });
}

let queue: AlertQueue | null = null;

/** The one queue of this backend instance. */
export function alertQueue(): AlertQueue {
  if (!queue) {
    queue = new AlertQueue({
      now: () => Date.now(),
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => { if (h) clearTimeout(h as NodeJS.Timeout); },
      prepare: prepareAlert,
      play: (sessionId, play) => { void sendToRoom(sessionId, alertMessage(play)); },
      stop: (sessionId, id) => { void sendToRoom(sessionId, { kind: 'alert-stop', id }); },
      changed: emitState,
    });
  }
  return queue;
}
