import { Request, Response } from 'express';
import { trashedLinkMessage } from '../services/trash/showSessions';
import { afterBookingSaved, bookingBefore, slotKey } from '../services/bookingChanges';
import mongoose from 'mongoose';
import Session, { ISession } from '../models/Session';
import User from '../models/User';
import UserSessionScript from '../models/UserSessionScript';
import { logger } from '../utils/logger';
import { isGuestAccount, policyFor } from '../services/meetingPolicy';
import { noticeLines } from '../utils/meetingPolicy';
import { actionFor, canInProject } from '../services/workspaceAccess';
import { roleInSession } from '../services/sessionAccess';
import { trashSession } from '../services/trash/softMoves';
import { recordActivity } from '../services/activity';
import { ensureSlug, findByIdOrSlug } from '../services/sessionSlug';
import { hiddenSessionFields, isProducerLink, seesCrewEmails } from '../utils/sessionVisibility';
import { resolveJoinToken } from '../services/series/seriesLink';
import { holdOf } from '../services/trust/holds';
import { notesOnAtStart, readNotesChoice } from '../utils/meetingRules';
import Meeting from '../models/Meeting';
import { bookedSetup } from '../services/bookingSetup';
import { startingRoom } from '../utils/meetingRoom';
import { env } from '../config/env';

export const createSession = async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      name, date, startTime, endTime, timezone, description,
      invitees, preRecordedContent, audienceRegistration, liveStreamDestinations,
      preRecordedMediaIds, streamDestinations, kind, waitingRoom, meetingNotes, setupId,
    } = req.body;

    if (!name || !date || !startTime || !endTime) {
      res.status(400).json({ success: false, message: 'Please provide all required fields (name, date, startTime, endTime)' });
      return;
    }

    const sessionDate = new Date(date);
    if (isNaN(sessionDate.getTime())) {
      res.status(400).json({ success: false, message: 'Invalid date format' });
      return;
    }

    if (invitees && Array.isArray(invitees)) {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      const validRoles = ['guest', 'audience', 'producer'];
      for (const invitee of invitees) {
        if (!invitee.email || !invitee.role) {
          res.status(400).json({ success: false, message: 'Each invitee must have an email and role' });
          return;
        }
        if (!emailRegex.test(invitee.email)) {
          res.status(400).json({ success: false, message: `Invalid email address: ${invitee.email}` });
          return;
        }
        if (!validRoles.includes(invitee.role)) {
          res.status(400).json({ success: false, message: `Invalid role: ${invitee.role}` });
          return;
        }
      }
    }

    // Where the show streams, from the host's own setups (services/bookingSetup.ts); preselected at Go live.
    const setup = await bookedSetup(String(req.user?.userId), setupId, kind);
    if (!setup.ok) { res.status(setup.status).json({ success: false, message: setup.message }); return; }

    const session = await Session.create({
      userId: req.user?.userId,
      name,
      ...(setup.change && setup.id ? { live: { setupId: setup.id } } : {}),
      // A team meeting: live transcript, nothing recorded (services/meetingLive.ts).
      kind: kind === 'meeting' ? 'meeting' : 'show',
      // The waiting room: a meeting only when asked; a studio unless asked not to (utils/meetingRoom.ts startingRoom).
      meetingRoom: startingRoom(kind, waitingRoom, env.STUDIO_WAITING_ROOM_DEFAULT, env.ASK_TO_JOIN_DEFAULT),
      // How the meeting starts (mtg-plain-call): a plain call unless 'on' was chosen; always written so the
      // unset value keeps meaning "a session from before the choice" (notes on).
      ...(kind === 'meeting' ? { meetingNotes: readNotesChoice(meetingNotes) } : {}),
      date: sessionDate,
      startTime,
      endTime,
      timezone: timezone || 'America/New_York',
      description,
      invitees: invitees || [],
      preRecordedContent: preRecordedContent || false,
      audienceRegistration: audienceRegistration || false,
      liveStreamDestinations: liveStreamDestinations || false,
      preRecordedMediaIds: Array.isArray(preRecordedMediaIds)
        ? preRecordedMediaIds.filter((id: string) => mongoose.Types.ObjectId.isValid(id))
        : [],
      streamDestinations: Array.isArray(streamDestinations)
        ? streamDestinations.filter((s: unknown) => typeof s === 'string')
        : [],
      status: 'scheduled',
    });

    await ensureSlug(session);
    res.status(201).json({ success: true, message: 'Session created successfully', session });
  } catch (error) {
    logger.error('Session creation error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to create session' });
  }
};

/**
 * PUBLIC — resolve a session by its share token (the Google-Meet-style join
 * link). No auth: anyone with the link can see the basic session info and the
 * room id to join. Returns only safe fields (no invitee emails, no internals).
 * When the browser is signed in, `viewer` says as whom and their seat here, so
 * the page never switches accounts silently (the host opening their own guest
 * link, or a guest account opening the producer link).
 */
async function linkViewer(session: ISession, userId: string | undefined): Promise<{ name: string; role: string | null; guestAccount: boolean } | null> {
  if (!userId) return null;
  const user = await User.findById(userId).select('name provider');
  if (!user) return null;
  return { name: user.name, role: roleInSession(session, userId), guestAccount: user.provider === 'guest' };
}

export const joinByToken = async (req: Request, res: Response): Promise<void> => {
  try {
    const token = req.params.token ? await resolveJoinToken(req.params.token) : '';
    if (!token) {
      res.status(400).json({ success: false, message: 'Missing join token' });
      return;
    }
    const session = await Session.findOne({ $or: [{ shareToken: token }, { producerToken: token }] }).select(
      // `kind` must be selected: unselected, it reads undefined and a meeting's join page said nothing about the transcript.
      'name date startTime endTime timezone status projectId audioOnly producerToken userId crew kind meetingNotes'
    );
    if (!session) {
      // In the Trash (or paused with its show): the link says it was removed, not that it is wrong.
      const removed = await trashedLinkMessage(token);
      if (removed) { res.status(410).json({ success: false, code: 'removed', message: removed }); return; }
      res.status(404).json({ success: false, message: 'This join link is invalid or has expired' });
      return;
    }
    // The host suspended: the join page says so and shows nothing of the session (services/trust/holds.ts).
    const hold = await holdOf({ ownerId: session.userId });
    if (hold) { res.status(hold.status).json({ success: false, code: 'removed', message: hold.message }); return; }
    res.status(200).json({
      success: true,
      session: {
        id: String(session._id),
        name: session.name,
        date: session.date,
        startTime: session.startTime,
        endTime: session.endTime,
        timezone: session.timezone,
        status: session.status,
        // So an invited guest knows before joining that their camera is not recorded.
        audioOnly: Boolean(session.audioOnly),
        // A meeting: the join page says it is transcribed and nothing is recorded.
        kind: session.kind === 'meeting' ? 'meeting' : 'show',
        // The producer link: the page tells them they run the show off camera.
        asProducer: isProducerLink(session.producerToken, token),
        // A meeting: what its workspace's rules mean for someone joining by link (utils/meetingPolicy.ts).
        ...(session.kind === 'meeting' ? await joinNotice(session, req.user?.userId) : {}),
      },
      viewer: await linkViewer(session, req.user?.userId),
    });
  } catch (error) {
    logger.error('Join-by-token error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to resolve join link' });
  }
};

/** The lines a meeting's join page lists, before anyone is in the room; the room's own card is exact for each person. */
/**
 * What the join page says about the meeting's transcript. A plain call (mtg-plain-call) whose notes nobody
 * turned on says nothing about AI: `meetingNotes: false`, no notice lines.
 */
async function joinNotice(session: { _id: unknown; meetingNotes?: string | null }, userId: string | undefined): Promise<{ meetingTranscribed: boolean; meetingNotice: string[]; meetingNotes: boolean }> {
  const sessionId = session._id;
  const live = await Meeting.findOne({ sessionId, status: 'live' }).select('notesOn').lean<{ notesOn?: boolean } | null>();
  const notes = live ? live.notesOn !== false : notesOnAtStart(session);
  if (!notes) return { meetingTranscribed: false, meetingNotice: [], meetingNotes: false };
  const { policy: p } = await policyFor({ sessionId });
  const guest = !userId || (await isGuestAccount(userId));
  const transcribed = p.transcribe !== 'off' && !(guest && p.guests === 'skip');
  return { meetingTranscribed: transcribed, meetingNotice: noticeLines(p, { transcribed, assistantOn: p.assistant !== 'off', guest }), meetingNotes: true };
}

export const getSessions = async (req: Request, res: Response): Promise<void> => {
  try {
    const { status, startDate, endDate, limit = 50, page = 1 } = req.query;
    const query: {
      userId?: string;
      status?: string;
      date?: { $gte?: Date; $lte?: Date };
    } = { userId: req.user?.userId };

    if (status && typeof status === 'string') {
      const validStatuses = ['scheduled', 'live', 'completed', 'cancelled'];
      if (validStatuses.includes(status)) query.status = status;
    }

    if (startDate || endDate) {
      query.date = {};
      if (startDate) query.date.$gte = new Date(startDate as string);
      if (endDate) query.date.$lte = new Date(endDate as string);
    }

    const limitNum = Math.min(Math.max(parseInt(limit as string) || 50, 1), 200);
    const pageNum = Math.max(parseInt(page as string) || 1, 1);
    const skip = (pageNum - 1) * limitNum;

    // Newest first: the first page must hold upcoming and recent sessions (oldest-first hid new bookings past 50 sessions).
    const sessions = await Session.find(query).sort({ date: -1, createdAt: -1 }).limit(limitNum).skip(skip);
    const total = await Session.countDocuments(query);

    res.status(200).json({
      success: true,
      sessions,
      pagination: { total, page: pageNum, limit: limitNum, pages: Math.ceil(total / limitNum) },
    });
  } catch (error) {
    logger.error('Sessions fetch error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to fetch sessions' });
  }
};

export const getSession = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;

    // The studio address is /studio/<slug>; the id keeps working.
    const session = await findByIdOrSlug(id);
    if (!session) {
      res.status(404).json({ success: false, message: 'Session not found' });
      return;
    }

    const role = roleInSession(session, req.user?.userId);
    if (role) await ensureSlug(session);
    if (!role) {
      res.status(403).json({ success: false, message: 'Not authorized to access this session' });
      return;
    }

    if (role === 'host') {
      res.status(200).json({ success: true, session, role });
      return;
    }
    // Crew see the room; producers also the invite list they manage (utils/sessionVisibility.ts).
    // Join links are credentials (the producer link promotes whoever opens
    // it); producers get them from /invite-links, guests never.
    const visible = session.toObject() as unknown as Record<string, unknown>;
    for (const field of hiddenSessionFields(role)) delete visible[field];
    if (Array.isArray(visible.crew) && !seesCrewEmails(role)) {
      visible.crew = (visible.crew as Array<Record<string, unknown>>).map(({ email: _email, ...rest }) => rest);
    }
    res.status(200).json({ success: true, session: visible, role });
  } catch (error) {
    logger.error('Session fetch error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to fetch session' });
  }
};

export const updateSession = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const {
      name, date, startTime, endTime, timezone, description,
      invitees, preRecordedContent, audienceRegistration, liveStreamDestinations, status,
      projectId, preRecordedMediaIds, streamDestinations, setupId,
    } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      res.status(400).json({ success: false, message: 'Invalid session ID' });
      return;
    }

    const session = await Session.findById(id);
    if (!session) {
      res.status(404).json({ success: false, message: 'Session not found' });
      return;
    }

    if (session.userId.toString() !== req.user?.userId.toString()) {
      res.status(403).json({ success: false, message: 'Not authorized to update this session' });
      return;
    }
    const before = bookingBefore(session);

    // The booked setup changes only before the show: once it is live the studio's scene switches own it.
    const setup = await bookedSetup(String(req.user?.userId), setupId, session.kind);
    if (!setup.ok) { res.status(setup.status).json({ success: false, message: setup.message }); return; }
    if (setup.change && session.status !== 'scheduled') {
      res.status(409).json({ success: false, message: 'Change where it streams in the studio once the show has started.' });
      return;
    }
    if (setup.change) session.set('live.setupId', setup.id ?? undefined);

    if (date) {
      const sessionDate = new Date(date);
      if (isNaN(sessionDate.getTime())) {
        res.status(400).json({ success: false, message: 'Invalid date format' });
        return;
      }
      session.date = sessionDate;
    }

    if (invitees && Array.isArray(invitees)) {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      const validRoles = ['guest', 'audience', 'producer'];
      for (const invitee of invitees) {
        if (!invitee.email || !invitee.role) {
          res.status(400).json({ success: false, message: 'Each invitee must have an email and role' });
          return;
        }
        if (!emailRegex.test(invitee.email)) {
          res.status(400).json({ success: false, message: `Invalid email address: ${invitee.email}` });
          return;
        }
        if (!validRoles.includes(invitee.role)) {
          res.status(400).json({ success: false, message: `Invalid role: ${invitee.role}` });
          return;
        }
      }
      // Keep when each person was last emailed (the form only sends email and role).
      session.invitees = invitees.map((i: { email: string; role: 'guest' | 'audience' | 'producer' }) => {
        const was = session.invitees.find((x) => x.email.toLowerCase() === String(i.email).toLowerCase());
        return { email: i.email, role: i.role, ...(was?.invitedAt ? { invitedAt: was.invitedAt } : {}) };
      });
    }

    if (status) {
      const validStatuses = ['scheduled', 'live', 'completed', 'cancelled'];
      if (!validStatuses.includes(status)) {
        res.status(400).json({ success: false, message: 'Invalid status' });
        return;
      }
      session.status = status;
    }

    // Link the session to a studio (Project). This is how the new-studio /
    // detail Schedule flows attach a session — without it the session was
    // orphaned and never appeared in the studio's Sessions tab.
    // Only one of the host's own shows: uploads trust session.projectId.
    // Moving it out of a show needs edit rights there too: the creator of a workspace session must not
    // take it into a show of their own after losing access (or without having it).
    if (projectId && mongoose.Types.ObjectId.isValid(projectId)) {
      const leaving = session.projectId && String(session.projectId) !== String(projectId) ? session.projectId : null;
      if (leaving && !(await canInProject(String(req.user?.userId), leaving, 'edit'))) {
        res.status(403).json({ success: false, message: 'You cannot move this session out of its show' });
        return;
      }
      if (!(await canInProject(String(req.user?.userId), projectId, actionFor(req)))) {
        res.status(404).json({ success: false, message: 'Show not found' });
        return;
      }
      session.projectId = new mongoose.Types.ObjectId(projectId);
    }
    if (name) session.name = name;
    if (startTime) session.startTime = startTime;
    if (endTime) session.endTime = endTime;
    if (timezone) session.timezone = timezone;
    if (description !== undefined) session.description = description;
    if (preRecordedContent !== undefined) session.preRecordedContent = preRecordedContent;
    if (audienceRegistration !== undefined) session.audienceRegistration = audienceRegistration;
    if (liveStreamDestinations !== undefined) session.liveStreamDestinations = liveStreamDestinations;
    if (Array.isArray(preRecordedMediaIds)) {
      session.preRecordedMediaIds = preRecordedMediaIds
        .filter((mid: string) => mongoose.Types.ObjectId.isValid(mid))
        .map((mid: string) => new mongoose.Types.ObjectId(mid));
    }
    if (Array.isArray(streamDestinations)) {
      session.streamDestinations = streamDestinations.filter((s: unknown) => typeof s === 'string');
    }

    const moved = slotKey(session) !== before.slot;
    if (moved) session.remindersSent = {};
    // "This one" on a date of a repeating booking: it now differs from the series (an override in the calendar).
    if (session.seriesId && (moved || session.isModified('name'))) session.seriesDetached = true;
    await session.save();
    // Riverside and Calendly do the same: a new time updates everyone's calendar event, a cancellation or removal takes it out.
    afterBookingSaved(session, before);
    res.status(200).json({ success: true, message: 'Session updated successfully', session });
  } catch (error) {
    logger.error('Session update error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to update session' });
  }
};

export const deleteSession = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      res.status(400).json({ success: false, message: 'Invalid session ID' });
      return;
    }

    const session = await Session.findById(id);
    if (!session) {
      res.status(404).json({ success: false, message: 'Session not found' });
      return;
    }

    if (session.userId.toString() !== req.user?.userId.toString()) {
      res.status(403).json({ success: false, message: 'Not authorized to delete this session' });
      return;
    }

    // To the Trash for 30 days (agent-soft-delete): its reminders pause; guests get the cancellation only on delete forever (services/trash/softPurge.ts).
    const moved = await trashSession(id, String(req.user?.userId));
    if (moved !== true) { res.status(moved.status).json({ success: false, message: moved.message }); return; }
    if (session.projectId) void recordActivity({ actorId: String(req.user?.userId), action: 'session.deleted', target: { kind: 'session', id, name: session.name }, where: { projectId: session.projectId } });
    res.status(200).json({ success: true, trashed: { kind: 'session', id }, message: 'Moved to the Trash' });
  } catch (error) {
    logger.error('Session deletion error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to delete session' });
  }
};

export const getSessionScript = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const userId = req.user?.userId;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      res.status(400).json({ success: false, message: 'Invalid session ID' });
      return;
    }

    const session = await Session.findById(id);
    // Only people on the session keep a script for it.
    if (!session || !roleInSession(session, userId)) {
      res.status(404).json({ success: false, message: 'Session not found' });
      return;
    }

    const userScript = await UserSessionScript.findOne({ userId, sessionId: id });
    res.status(200).json({ success: true, script: userScript?.script || '' });
  } catch (error) {
    logger.error('Get session script error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to fetch script' });
  }
};

export const updateSessionScript = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const { content } = req.body as { content?: unknown };
    if (content !== undefined && (typeof content !== 'string' || content.length > 200_000)) {
      res.status(400).json({ success: false, message: 'Script is too long' });
      return;
    }
    const userId = req.user?.userId;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      res.status(400).json({ success: false, message: 'Invalid session ID' });
      return;
    }

    const session = await Session.findById(id);
    // Only people on the session keep a script for it.
    if (!session || !roleInSession(session, userId)) {
      res.status(404).json({ success: false, message: 'Session not found' });
      return;
    }

    const userScript = await UserSessionScript.findOneAndUpdate(
      { userId, sessionId: id },
      { script: content || '' },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    res.status(200).json({ success: true, script: userScript.script });
  } catch (error) {
    logger.error('Update session script error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to save script' });
  }
};
