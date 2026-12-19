import mongoose from 'mongoose';
import type { Server } from 'socket.io';
import ChatMessage from '../models/ChatMessage';
import Session from '../models/Session';
import User from '../models/User';
import { logger } from '../utils/logger';
import { SYSTEM_USER_ID, recordingChatLine } from '../utils/recordingAnnounce';
import { roomOf as audienceRoomOf } from './audience/push';
import { getIOSafe } from './socketService';

/**
 * Recording started or stopped, said to everyone by the server (Teams
 * pattern): a system line in the studio chat ("Sam started recording"), saved
 * so late joiners read it in the chat's history, and `audience:recording` to
 * every watch page of the session so the view-only audience is told too. The
 * studio's own banner follows the recording-started / recording-state-sync /
 * recording-stopped events and the meeting room's `recording`; this adds the
 * written record. Never throws: a take never depends on it.
 */

type Lean = { userId?: unknown; crew?: Array<{ userId?: unknown; name?: string }> } | null;

/** The name of whoever pressed Record or Stop: their crew name, or the host's account name. */
export async function nameOf(sessionId: string, userId: string | null | undefined): Promise<string | null> {
  if (!userId) return null;
  const s = await Session.findById(sessionId).select('userId crew').lean<Lean>();
  const crew = s?.crew?.find((c) => String(c.userId) === userId)?.name;
  if (crew?.trim()) return crew;
  if (!mongoose.Types.ObjectId.isValid(userId)) return null;
  const u = await User.findById(userId).select('name').lean<{ name?: string } | null>();
  return u?.name?.trim() || null;
}

export interface RecordingChange { on: boolean; byUserId?: string | null }

export async function announceRecording(sessionId: string, change: RecordingChange, io: Server | null = getIOSafe()): Promise<void> {
  try {
    if (!mongoose.Types.ObjectId.isValid(sessionId)) return;
    await postSystemLine(sessionId, recordingChatLine(await nameOf(sessionId, change.byUserId), change.on), io);
    io?.to(audienceRoomOf(sessionId)).emit('audience:recording', { on: change.on });
  } catch (error) {
    logger.warn('Recording announcement not sent', { sessionId, error: (error as Error).message });
  }
}

/** A saved system line in the studio chat ("Sam turned on notes"), sent to everyone in the room. Throws; callers catch. */
export async function postSystemLine(sessionId: string, message: string, io: Server | null = getIOSafe()): Promise<void> {
  const at = new Date();
  const row = await ChatMessage.create({
    sessionId: new mongoose.Types.ObjectId(sessionId), userId: SYSTEM_USER_ID, userName: 'Cue', message, type: 'system', timestamp: at, isEdited: false, isDeleted: false,
  });
  io?.to(`studio:${sessionId}`).emit('chat-message-received', {
    id: String(row._id), sessionId, userId: SYSTEM_USER_ID, userName: 'Cue', message, type: 'system', timestamp: at.getTime(),
  });
}
