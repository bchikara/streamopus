import type { Server } from 'socket.io';
import { logger } from '../../utils/logger';
import type { InteractState } from '../../utils/interactState';
import { audienceInteract } from '../../utils/audienceView';

/**
 * Socket rooms of the view-only audience, and the pushes to them and to the
 * crew. Attendees: `audience:<session>` (everyone on a watch page of that
 * session), `audience:<session>:watching` (admitted to the player; its size is
 * the capacity count), `audience-reg:<registrant>` (one person's tabs). The
 * host and producers hear audience changes in `studio:<session>:control`.
 */

export const roomOf = (sessionId: string): string => `audience:${sessionId}`;
export const watchingRoomOf = (sessionId: string): string => `audience:${sessionId}:watching`;
export const personRoomOf = (registrantId: string): string => `audience-reg:${registrantId}`;
const crewRoomOf = (sessionId: string): string => `studio:${sessionId}:control`;

/** `badge`: a member's tier name, shown beside the name (services/money/memberAccess.ts memberBadge). */
export interface ChatLine { id: string; name: string; text: string; at: number; badge?: string }
export interface CrewChatLine extends ChatLine { registrantId: string; hidden: boolean }

export function pushChat(io: Server, sessionId: string, line: CrewChatLine): void {
  const open: ChatLine = { id: line.id, name: line.name, text: line.text, at: line.at, ...(line.badge ? { badge: line.badge } : {}) };
  io.to(roomOf(sessionId)).emit('audience:chat', open);
  io.to(crewRoomOf(sessionId)).emit('audience:crew-chat', { sessionId, line });
}

export function pushHidden(io: Server, sessionId: string, id: string, hidden: boolean): void {
  // Attendees drop a hidden line; bringing one back reaches only those who reload (the host's panel shows it at once).
  if (hidden) io.to(roomOf(sessionId)).emit('audience:chat-hidden', { id });
  io.to(crewRoomOf(sessionId)).emit('audience:crew-hidden', { sessionId, id, hidden });
}

/** Hands, mutes and invites changed: the crew panel reloads its list. */
export function pushCrewPeople(io: Server, sessionId: string): void {
  io.to(crewRoomOf(sessionId)).emit('audience:crew-people', { sessionId });
}

export interface AttendeeMe { muted: boolean; hand: boolean; invite: 'none' | 'open' | 'used' | 'expired' }

export function pushMe(io: Server, registrantId: string, me: AttendeeMe): void {
  io.to(personRoomOf(registrantId)).emit('audience:me', me);
}

/** The stream started or stopped: every watch page of the session reads its state again now. */
export function pushRefresh(io: Server | null, sessionId: string): void {
  io?.to(roomOf(sessionId)).emit('audience:refresh', {});
}

/** Polls and Q&A changed in the studio (socket/handlers/interactHandlers.ts): one copy for the whole audience. */
export function pushAudienceInteract(io: Server, sessionId: string, state: InteractState): void {
  try {
    io.to(roomOf(sessionId)).emit('audience:interact', audienceInteract(state));
  } catch (error) {
    logger.warn('Audience polls and Q&A not pushed', { sessionId, error: (error as Error).message });
  }
}

/** Distinct registrants admitted to the player right now, across every server instance. */
export async function watchingNow(io: Server, sessionId: string): Promise<Set<string>> {
  const sockets = await io.in(watchingRoomOf(sessionId)).fetchSockets();
  const ids = new Set<string>();
  for (const s of sockets) {
    const id = (s.data as { audience?: { registrantId?: string } }).audience?.registrantId;
    if (id) ids.add(id);
  }
  return ids;
}
