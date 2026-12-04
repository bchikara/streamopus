import Session from '../../models/Session';
import Webinar from '../../models/Webinar';
import { audienceChatOpen, chatClosedMessage, waitingRoomOf } from '../../utils/waitingRoomRules';
import { slotOf } from '../webinarService';
import { isStreaming } from '../webinarWatch';
import { audienceSettingsOf } from './feed';

/**
 * Whether a registrant may chat now (utils/waitingRoomRules.ts): during the
 * stream when chat is on, and before it in the waiting room when the host
 * turned pre-show chat on. Read fresh on every line, so a host turning chat
 * off or the show ending takes effect at once.
 */
export async function chatGate(who: { webinarId: string; sessionId: string }, now = Date.now()): Promise<{ open: true } | { open: false; message: string }> {
  const [w, session, streaming] = await Promise.all([
    Webinar.findById(who.webinarId).select('audience waitingRoom'),
    Session.findById(who.sessionId).select('date startTime endTime timezone status'),
    isStreaming(who.sessionId),
  ]);
  if (!w || !session) return { open: false, message: 'This watch link no longer works.' };
  const slot = slotOf(session);
  const settings = waitingRoomOf(w.waitingRoom);
  const chatOn = audienceSettingsOf(w).chat;
  const open = audienceChatOpen({ chatOn, preShow: settings.chat, streaming, cancelled: session.status === 'cancelled', now, start: slot.start, slotEnd: slot.end, settings });
  return open ? { open: true } : { open: false, message: chatClosedMessage({ chatOn, preShow: settings.chat, now, start: slot.start, settings }) };
}
