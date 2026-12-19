import { randomUUID } from 'node:crypto';
import { Server, Socket } from 'socket.io';
import Registrant from '../../models/Registrant';
import Webinar from '../../models/Webinar';
import Session from '../../models/Session';
import { recordingNow } from '../../utils/recordingAnnounce';
import { logger } from '../../utils/logger';
import { applyInteract, parseInteractAction, type Applied } from '../../utils/interactState';
import { attendeeKey, mayAdmit } from '../../utils/audienceRules';
import { attendeeMay, audienceInteract } from '../../utils/audienceView';
import { changeInteract, loadInteract } from '../../services/interactStore';
import { takeSocketToken, type SocketLimitKind } from '../../services/socketRateLimit';
import { audiencePlayerFor, audienceSettingsOf } from '../../services/audience/feed';
import { chatHistory, meOf, postChat, setAudience } from '../../services/audience/attendees';
import { pushChat, pushCrewPeople, pushMe, watchingNow, watchingRoomOf } from '../../services/audience/push';
import { isStreaming } from '../../services/webinarWatch';
import { chatGate } from '../../services/audience/chatGate';
import { interactChanged } from './interactHandlers';
import { sendCueEvent, type Emit } from '../../services/streamChat/registry';
import type { AudienceIdentity } from '../audienceSocket';

const ioEmit = (io: Server): Emit => (room, event, payload) => { io.to(room).emit(event, payload); };

/**
 * The view-only audience's socket events (watch pages; socket/audienceSocket.ts
 * binds each socket to one registrant and session, so no event names a
 * session). Every event has a rule in socket/eventRules.ts and answers through
 * its acknowledgement. Chat, questions, votes and hands are rate limited per
 * registrant (services/socketRateLimit.ts). Questions and votes go into the
 * studio's own polls and Q&A as a guest would (utils/interactState.ts), so the
 * host's Q&A queue, "Now answering" and the on-stream card work unchanged.
 */

type Ack = (answer: Record<string, unknown>) => void;
const noop: Ack = () => undefined;
const ackOf = (args: unknown[]): Ack => {
  const last = args[args.length - 1];
  return typeof last === 'function' ? last as Ack : noop;
};
const bodyOf = (args: unknown[]): Record<string, unknown> => (args[0] && typeof args[0] === 'object' ? args[0] as Record<string, unknown> : {});

async function allowed(kind: SocketLimitKind, who: AudienceIdentity, ack: Ack): Promise<boolean> {
  const verdict = await takeSocketToken(kind, who.sessionId, attendeeKey(who.registrantId));
  if (!verdict.ok) ack({ ok: false, message: verdict.message, retryMs: verdict.retryMs });
  return verdict.ok;
}

/** What a watch page needs on (re)connect: chat, polls and Q&A, its own state, whether chat is on. */
async function onHello(who: AudienceIdentity, ack: Ack): Promise<void> {
  const [w, r, state, session] = await Promise.all([
    Webinar.findById(who.webinarId).select('audience'), Registrant.findById(who.registrantId).select('audience'), loadInteract(who.sessionId),
    Session.findById(who.sessionId).select('kind recordingActive programRecording').lean(),
  ]);
  if (!r) { ack({ ok: false, message: 'This watch link no longer works.' }); return; }
  const settings = audienceSettingsOf(w);
  // `recording`: arriving while the show records, the watch page says so at once (later changes come as audience:recording).
  ack({ ok: true, chatOn: settings.chat, chat: settings.chat ? await chatHistory(who.sessionId, false) : [], interact: audienceInteract(state), me: meOf(r), recording: recordingNow(session) });
}

/** Admission to the player: within the webinar's capacity, counted by distinct registrants watching. */
async function onWatch(io: Server, socket: Socket, who: AudienceIdentity, ack: Ack): Promise<void> {
  if (!(await isStreaming(who.sessionId))) { ack({ ok: false, waiting: 'not-live' }); return; }
  const w = await Webinar.findById(who.webinarId).select('audience');
  const settings = audienceSettingsOf(w);
  if (!settings.enabled) { ack({ ok: false, waiting: 'off' }); return; }
  const watching = await watchingNow(io, who.sessionId);
  if (!socket.rooms.has(watchingRoomOf(who.sessionId)) && !mayAdmit({ capacity: settings.capacity, watching, registrantId: who.registrantId })) {
    ack({ ok: false, waiting: 'full' });
    return;
  }
  const player = await audiencePlayerFor(who.webinarId);
  if (!player) { ack({ ok: false, waiting: 'off' }); return; }
  await socket.join(watchingRoomOf(who.sessionId));
  ack({ ok: true, player });
}

async function onChat(io: Server, who: AudienceIdentity, text: unknown, ack: Ack): Promise<void> {
  const gate = await chatGate(who);
  if (!gate.open) { ack({ ok: false, message: gate.message }); return; }
  if (!(await allowed('chat', who, ack))) return;
  const r = await Registrant.findById(who.registrantId).select('webinarId sessionId userId name memberId');
  if (!r) { ack({ ok: false, message: 'This watch link no longer works.' }); return; }
  const posted = await postChat(r, text);
  if (!posted.ok) { ack({ ok: false, message: posted.message }); return; }
  pushChat(io, who.sessionId, posted.line);
  ack({ ok: true, id: posted.line.id });
  // Into the crew's Stream chat with the Watch page badge (services/streamChat/registry.ts).
  sendCueEvent(ioEmit(io), who.sessionId, { type: 'line', line: posted.line })
    .catch((error: Error) => logger.warn('Watch page line not sent to Stream chat', { sessionId: who.sessionId, error: error.message }));
}

const limitOf = (type: string): SocketLimitKind => (type === 'qa:ask' ? 'question' : 'vote');

async function onInteract(io: Server, who: AudienceIdentity, raw: unknown, ack: Ack): Promise<void> {
  const action = parseInteractAction(raw);
  if (!action || !attendeeMay(action)) { ack({ ok: false, message: 'That request was not understood.' }); return; }
  if (!(await allowed(limitOf(action.type), who, ack))) return;
  const newId = randomUUID().slice(0, 12);
  const caller = { role: 'guest' as const, userId: attendeeKey(who.registrantId), name: who.name, now: Date.now(), newId: () => newId };
  const out = await changeInteract<Applied>(who.sessionId, (cur) => {
    const r = applyInteract(cur, action, caller);
    return { next: r.ok ? r.state : cur, result: r };
  });
  if (!out.ok) { ack({ ok: false, message: out.message }); return; }
  interactChanged(io, who.sessionId, out.air);
  const asked = action.type === 'qa:ask' ? out.state.questions.find((q) => q.id === newId) : undefined;
  ack({ ok: true, ...(asked ? { id: asked.id, pending: asked.status === 'pending' } : {}) });
}

async function onHand(io: Server, who: AudienceIdentity, up: unknown, ack: Ack): Promise<void> {
  if (typeof up !== 'boolean') { ack({ ok: false, message: 'That request was not understood.' }); return; }
  if (up && !(await allowed('hand', who, ack))) return;
  const r = await setAudience(who.sessionId, who.registrantId, { handAt: up ? new Date() : null }, up ? { 'audience.hands': 1 } : undefined);
  if (!r) { ack({ ok: false, message: 'This watch link no longer works.' }); return; }
  pushMe(io, who.registrantId, meOf(r));
  pushCrewPeople(io, who.sessionId);
  ack({ ok: true, me: meOf(r) });
}

/** Runs one event with its acknowledgement; a failure answers calmly and is logged. */
function run(event: string, args: unknown[], fn: (body: Record<string, unknown>, ack: Ack) => Promise<void>): void {
  const ack = ackOf(args);
  fn(bodyOf(args.filter((a) => typeof a !== 'function')), ack).catch((error: Error) => {
    logger.error('Audience event failed', { event, error: error.message });
    ack({ ok: false, message: 'That did not go through. Try again.' });
  });
}

export function registerAudienceHandlers(io: Server, socket: Socket, who: AudienceIdentity): void {
  socket.on('audience:hello', (...a: unknown[]) => run('hello', a, (_b, ack) => onHello(who, ack)));
  socket.on('audience:watch', (...a: unknown[]) => run('watch', a, (_b, ack) => onWatch(io, socket, who, ack)));
  socket.on('audience:unwatch', (...a: unknown[]) => run('unwatch', a, async (_b, ack) => { await socket.leave(watchingRoomOf(who.sessionId)); ack({ ok: true }); }));
  socket.on('audience:chat', (...a: unknown[]) => run('chat', a, (b, ack) => onChat(io, who, b.text, ack)));
  socket.on('audience:interact', (...a: unknown[]) => run('interact', a, (b, ack) => onInteract(io, who, b.action, ack)));
  socket.on('audience:hand', (...a: unknown[]) => run('hand', a, (b, ack) => onHand(io, who, b.up, ack)));
}
