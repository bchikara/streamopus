import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { findSessionRole, type SessionRole } from '../services/sessionAccess';
import { admit, deny, lobbyView, roomStateOf, setMeetingRoom, statusOf } from '../services/meetingLobby';
import { startMeetingRecording, stopMeetingRecording } from '../services/meetingRecording';
import { announceRecording } from '../services/recordingAnnounce';
import { readMeetingRoomPatch } from '../utils/meetingRoom';
import { presentUserIds } from '../services/stageState';
import { getIOSafe } from '../services/socketService';
import { logger } from '../utils/logger';
import { recordingNow } from '../utils/recordingAnnounce';
import Session from '../models/Session';
import type { ISession } from '../models/Session';

/**
 * A large meeting's room controls (live-large-meetings): the lock, the
 * waiting room, admit and deny, and the meeting recording. Every route reads
 * the caller's role from that session's own access list, never from the
 * request. Someone not on the session gets 404, exactly as for a session that
 * does not exist; a guest gets 403 on the host's controls.
 *
 * Studios share the room routes for their waiting room, Ask to join and the
 * Let in / Deny prompt (studio-ask-to-join); the lock and the meeting
 * recording stay a meeting's.
 */

const runs = (role: SessionRole) => role === 'host' || role === 'producer';

async function meetingOf(req: Request, res: Response, anyKind = false): Promise<{ session: ISession; role: SessionRole } | null> {
  const found = await findSessionRole(String(req.params.id), req.user?.userId);
  if (!found || (!anyKind && found.session.kind !== 'meeting')) {
    res.status(404).json({ success: false, message: 'Meeting not found' });
    return null;
  }
  return found;
}

async function hostOf(req: Request, res: Response, anyKind = false): Promise<ISession | null> {
  const found = await meetingOf(req, res, anyKind);
  if (!found) return null;
  if (!runs(found.role)) {
    res.status(403).json({ success: false, message: 'Only the host or a co-host can do that' });
    return null;
  }
  return found.session;
}

function fail(res: Response, what: string, error: unknown): void {
  logger.error(`Meeting room: ${what} failed`, { error: (error as Error).message });
  res.status(500).json({ success: false, message: 'Something went wrong. Try again.' });
}

/** The room's state and how many are in it, for anyone seated; the waiting list only for the host and co-hosts. */
export const getMeetingRoom = async (req: Request, res: Response): Promise<void> => {
  try {
    const found = await meetingOf(req, res, true);
    if (!found) return;
    // How many are in the room now: a big meeting's green room starts with the mic and camera off (frontend lib/meeting/large/joinDefaults.ts).
    const io = getIOSafe();
    const present = io ? (await presentUserIds(io, String(found.session._id))).size : 0;
    res.json({ success: true, room: roomStateOf(found.session), present, ...(runs(found.role) ? { waiting: lobbyView(found.session) } : {}) });
  } catch (error) { fail(res, 'read', error); }
};

export const patchMeetingRoom = async (req: Request, res: Response): Promise<void> => {
  try {
    const patch = readMeetingRoomPatch(req.body);
    if (typeof patch === 'string') { res.status(400).json({ success: false, message: patch }); return; }
    const session = await hostOf(req, res, true);
    if (!session) return;
    if (session.kind !== 'meeting' && typeof patch.locked === 'boolean') { res.status(400).json({ success: false, message: 'Only a meeting can be locked' }); return; }
    const room = await setMeetingRoom(String(session._id), patch);
    if (!room) { res.status(404).json({ success: false, message: 'Meeting not found' }); return; }
    logger.info('Meeting room set', { sessionId: String(session._id), by: req.user?.userId, ...patch });
    res.json({ success: true, room });
  } catch (error) { fail(res, 'change', error); }
};

export const postAdmit = async (req: Request, res: Response): Promise<void> => {
  try {
    const session = await hostOf(req, res, true);
    if (!session) return;
    const admitted = await admit(String(session._id), { all: req.body?.all, userIds: req.body?.userIds });
    res.json({ success: true, admitted });
  } catch (error) { fail(res, 'admit', error); }
};

/** Turn one knock away (`{userId}`), or clear the whole waiting room (`{all: true}`, Deny all). */
export const postDeny = async (req: Request, res: Response): Promise<void> => {
  try {
    const all = req.body?.all === true;
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    if (!all && !mongoose.Types.ObjectId.isValid(userId)) { res.status(400).json({ success: false, message: 'Say who to turn away' }); return; }
    const session = await hostOf(req, res, true);
    if (!session) return;
    const count = await deny(String(session._id), all ? { all: true } : { userId });
    if (all) { res.json({ success: true, denied: count }); return; }
    res.status(count ? 200 : 404).json({ success: count > 0, ...(count ? {} : { message: 'They are no longer waiting' }) });
  } catch (error) { fail(res, 'deny', error); }
};

export const postRecord = async (req: Request, res: Response): Promise<void> => {
  try {
    if (typeof req.body?.on !== 'boolean') { res.status(400).json({ success: false, message: 'on must be true or false' }); return; }
    const session = await hostOf(req, res);
    if (!session) return;
    const sessionId = String(session._id);
    const byUserId = req.user?.userId ? String(req.user.userId) : null;
    if (!req.body.on) {
      // Stop with nothing running is fine and says nothing; two Stops at once announce once.
      if (await stopMeetingRecording(sessionId)) await announceRecording(sessionId, { on: false, byUserId });
      res.json({ success: true, recording: false });
      return;
    }
    const started = await startMeetingRecording(sessionId);
    if (!started.ok) { res.status(started.status).json({ success: false, message: started.message }); return; }
    // The room's chip and banner follow the meeting room state; the chat line is the written record (services/recordingAnnounce.ts).
    if (started.started) await announceRecording(sessionId, { on: true, byUserId });
    logger.info('Meeting recording asked', { sessionId, by: req.user?.userId });
    res.json({ success: true, recording: true });
  } catch (error) { fail(res, 'record', error); }
};

/**
 * The knocker's own status: admitted, waiting, denied, locked or none. Says
 * nothing about anyone else, and nothing about a session that is not a meeting.
 */
export const getKnock = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const userId = req.user?.userId;
    if (!userId || !mongoose.Types.ObjectId.isValid(id)) { res.status(404).json({ success: false, message: 'Meeting not found' }); return; }
    const status = await statusOf(id, userId);
    // Someone waiting is told before they come in that the meeting records (Teams tells the lobby too).
    const recording = status === 'waiting' ? recordingNow(await Session.findById(id).select('kind recordingActive programRecording').lean()) : undefined;
    res.json({ success: true, status, ...(recording === undefined ? {} : { recording }) });
  } catch (error) { fail(res, 'knock status', error); }
};
