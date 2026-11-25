import { randomUUID } from 'node:crypto';
import { Server, Socket } from 'socket.io';
import { logger } from '../../utils/logger';
import { readJson, updateJson } from '../../services/studioStore';
import { allowCue, cueRecipients, maySee, normalizeCueTarget, normalizeCueText, type PresentPerson } from '../../utils/cueCards';
import { runsSession, socketUserId } from './access';

/**
 * Cue cards (utils/cueCards.ts): host or producer to one person or to every
 * guest. Delivered to the recipients' own studio sockets only, never to the
 * room and never into LiveKit metadata, so the stream renderer and recordings
 * never see one. The card is kept briefly in the studio store so "Seen" can be
 * routed back to the sender and checked against who it went to.
 */

const CARD_TTL_SECONDS = 10 * 60;

interface StoredCard { sessionId: string; by: string; to: string[] }

const keyOf = (id: string) => `studio:cue:${id}`;

async function presentPeople(io: Server, sessionId: string) {
  const control = `studio:${sessionId}:control`;
  const sockets = await io.in(`studio:${sessionId}`).fetchSockets();
  const people: PresentPerson[] = [];
  for (const s of sockets) {
    const userId = String((s.data as { userId?: string }).userId ?? '');
    if (userId) people.push({ userId, crew: s.rooms.has(control) });
  }
  return { sockets, people };
}

function sendAllowed(socket: Socket): boolean {
  const data = socket.data as { cueStamps?: number[] };
  const next = allowCue(data.cueStamps ?? [], Date.now());
  if (!next) return false;
  data.cueStamps = next;
  return true;
}

interface SendPayload { sessionId: string; to: unknown; text: unknown; clientId?: unknown }

async function onSend(io: Server, socket: Socket, p: SendPayload): Promise<void> {
  const { sessionId } = p;
  const clientId = typeof p.clientId === 'string' ? p.clientId.slice(0, 64) : '';
  const refuse = (message: string) => socket.emit('cue:sent', { sessionId, clientId, ok: false, message });
  const by = socketUserId(socket);
  if (!by || !(await runsSession(socket, sessionId))) return;
  const text = normalizeCueText(p.text);
  if (!text) { refuse('Write a short cue first.'); return; }
  const { sockets, people } = await presentPeople(io, sessionId);
  const target = normalizeCueTarget(p.to, by, people);
  if (!target) { refuse('That person is not in the studio.'); return; }
  const to = cueRecipients(target, by, people);
  if (to.length === 0) { refuse('No guests are in the studio.'); return; }
  if (!sendAllowed(socket)) { refuse('Too many cues at once. Try again in a few seconds.'); return; }
  const id = randomUUID();
  await updateJson<StoredCard | null, void>(keyOf(id), CARD_TTL_SECONDS, null, () => ({ next: { sessionId, by, to }, result: undefined }));
  const card = { sessionId, id, from: by, text, at: Date.now() };
  for (const s of sockets) {
    if (to.includes(String((s.data as { userId?: string }).userId ?? ''))) s.emit('cue:card', card);
  }
  socket.emit('cue:sent', { sessionId, clientId, ok: true, id, to, text });
}

async function onSeen(io: Server, socket: Socket, p: { sessionId: string; id: unknown }): Promise<void> {
  const me = socketUserId(socket);
  if (!me || typeof p.id !== 'string' || !/^[0-9a-f-]{36}$/.test(p.id)) return;
  const card = await readJson<StoredCard | null>(keyOf(p.id), null);
  if (!card || card.sessionId !== p.sessionId || !maySee(card, me)) return;
  const sockets = await io.in(`studio:${card.sessionId}`).fetchSockets();
  for (const s of sockets) {
    if ((s.data as { userId?: string }).userId === card.by) s.emit('cue:seen', { sessionId: card.sessionId, id: p.id, by: me });
  }
}

export function registerCueHandlers(io: Server, socket: Socket): void {
  socket.on('cue:send', (p: SendPayload) => {
    if (!p || typeof p.sessionId !== 'string') return;
    onSend(io, socket, p).catch((error: Error) => logger.error('cue:send failed', { sessionId: p.sessionId, error: error.message }));
  });
  socket.on('cue:seen', (p: { sessionId: string; id: unknown }) => {
    if (!p || typeof p.sessionId !== 'string') return;
    onSeen(io, socket, p).catch((error: Error) => logger.error('cue:seen failed', { sessionId: p.sessionId, error: error.message }));
  });
}
