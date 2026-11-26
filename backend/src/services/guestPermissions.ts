import mongoose from 'mongoose';
import { RoomServiceClient, TrackSource } from 'livekit-server-sdk';
import Session from '../models/Session';
import { guestCanOf, type GuestCan } from './stageState';
import { livekitConfig } from './livekitServer';
import { logger } from '../utils/logger';

/**
 * What guests may do in one session, set by the host or a producer (Zoom's
 * "Allow participants to" and Meet's host controls): share a screen, send
 * chat, unmute themselves. The host and producers are never limited.
 *
 * Where each rule is applied:
 * - Chat: the chat socket handler refuses a guest's message.
 * - Screen: the guest's LiveKit grant leaves out the screen sources, so the
 *   media server itself refuses the track. Changed live for guests already in
 *   the room, and set in the token for guests who join later.
 * - Unmute: the guest's studio keeps the mic off once it is muted, until the
 *   host asks them to unmute (`mayUnmute`). A browser cannot be stopped from
 *   sending a mic it already publishes without dropping the person's audio
 *   track for everyone, so this one is held by the guest's own studio.
 */

export const GUEST_KEYS = ['screen', 'chat', 'unmute'] as const;
export type GuestKey = (typeof GUEST_KEYS)[number];

/** Sources a guest may publish. An empty list means every source (LiveKit's own rule). A presenter may always share. */
export function guestSources(can: GuestCan, presenter = false): TrackSource[] {
  return can.screen || presenter ? [] : [TrackSource.CAMERA, TrackSource.MICROPHONE];
}

export async function guestCanIn(sessionId: string): Promise<GuestCan> {
  const s = mongoose.Types.ObjectId.isValid(sessionId) ? await Session.findById(sessionId).select('guestCan').lean() : null;
  return guestCanOf(s ?? {});
}

/** Applies the screen rule to these guests if they are in the LiveKit room (presenters keep their screen). */
export async function applyToRoom(sessionId: string, guestIds: string[], can: GuestCan, presenters: readonly string[] = []): Promise<void> {
  if (guestIds.length === 0) return;
  const { apiKey, apiSecret, host } = livekitConfig();
  const rooms = new RoomServiceClient(host, apiKey, apiSecret);
  const permissionOf = (id: string) => ({ canPublish: true, canSubscribe: true, canPublishData: true, canPublishSources: guestSources(can, presenters.includes(id)) });
  await Promise.all(guestIds.map((id) => rooms.updateParticipant(sessionId, id, { permission: permissionOf(id) }).catch((error: Error) => {
    // Not in the video room right now; their token carries the rule when they join.
    logger.debug('Guest permission not applied in the room', { sessionId, userId: id, error: error.message });
  })));
}

/** Saves the changed rules. Returns the rules now in force, or null when nothing valid was sent. */
export async function setGuestCan(sessionId: string, change: Partial<Record<GuestKey, unknown>>): Promise<GuestCan | null> {
  const set: Record<string, boolean> = {};
  for (const key of GUEST_KEYS) if (typeof change[key] === 'boolean') set[`guestCan.${key}`] = change[key] as boolean;
  if (Object.keys(set).length === 0) return null;
  // Guests may unmute themselves again: nobody needs a personal go-ahead any more.
  const update = set['guestCan.unmute'] === true ? { $set: { ...set, mayUnmute: [] } } : { $set: set };
  const s = await Session.findByIdAndUpdate(sessionId, update, { new: true }).select('guestCan crew presenters');
  if (!s) return null;
  const can = guestCanOf(s);
  if ('guestCan.screen' in set) await applyToRoom(sessionId, (s.crew ?? []).filter((c) => c.role === 'guest').map((c) => String(c.userId)), can, (s.presenters ?? []).map(String));
  return can;
}

/** The host asked this guest to unmute (true), or muted them again (false). */
export async function setMayUnmute(sessionId: string, userId: string, allowed: boolean): Promise<void> {
  const id = new mongoose.Types.ObjectId(userId);
  await Session.updateOne({ _id: sessionId }, allowed ? { $addToSet: { mayUnmute: id } } : { $pull: { mayUnmute: id } });
}
