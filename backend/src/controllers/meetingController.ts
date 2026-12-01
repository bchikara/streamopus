import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Meeting from '../models/Meeting';
import MeetingAsk from '../models/MeetingAsk';
import { AgentAction, AgentActionLog } from '../models/AgentAction';
import MeetingMemory from '../models/MeetingMemory';
import { findSessionRole } from '../services/sessionAccess';
import { addChunk, liveMeetingOf, meetingState, optOutOfMeeting, pauseMeeting } from '../services/meetingLive';
import { TranscriberBusy, TranscriberDown } from '../services/meetingTranscribe';
import { llmAvailable } from '../services/llm';
import { chunkWindow } from '../utils/meetingRules';
import { logger } from '../utils/logger';
import { meetingReader } from '../services/meetingReaders';

/**
 * Meetings (sessions of kind 'meeting'): the live transcript while it runs
 * (/api/meetings/session/:sessionId/...) and the saved transcript afterwards
 * (/api/meetings/:id). Live routes are for anyone in the session; the saved
 * transcript is for the host, the people who were in it and workspace
 * owners/admins; only the host
 * lists and deletes.
 */

const caller = (req: Request): string | undefined => (req.user?.userId ? String(req.user.userId) : undefined);

export async function meetingSession(req: Request, res: Response) {
  const access = await findSessionRole(String(req.params.sessionId), caller(req));
  if (!access) { res.status(404).json({ success: false, message: 'Session not found' }); return null; }
  if (access.session.kind !== 'meeting') { res.status(409).json({ success: false, message: 'This session is not a meeting' }); return null; }
  return access;
}

export const getLiveMeeting = async (req: Request, res: Response): Promise<void> => {
  try {
    const access = await meetingSession(req, res);
    if (!access) return;
    const m = await liveMeetingOf(access.session);
    res.json({ success: true, role: access.role, serverNow: Date.now(), meeting: { ...meetingState(m), lines: m.lines } });
  } catch (error) {
    logger.error('GET live meeting failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not open the meeting transcript' });
  }
};

export const postPause = async (req: Request, res: Response): Promise<void> => {
  try {
    const paused = (req.body as { paused?: unknown })?.paused;
    if (typeof paused !== 'boolean') { res.status(400).json({ success: false, message: 'paused must be true or false' }); return; }
    const access = await meetingSession(req, res);
    if (!access) return;
    if (access.role !== 'host' && access.role !== 'producer') { res.status(403).json({ success: false, message: 'Only the host can pause the transcript' }); return; }
    const m = await pauseMeeting(await liveMeetingOf(access.session), paused);
    res.json({ success: true, meeting: meetingState(m) });
  } catch (error) {
    logger.error('Pause meeting failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not change the transcript' });
  }
};

export const postOptOut = async (req: Request, res: Response): Promise<void> => {
  try {
    const optOut = (req.body as { optOut?: unknown })?.optOut;
    if (typeof optOut !== 'boolean') { res.status(400).json({ success: false, message: 'optOut must be true or false' }); return; }
    const access = await meetingSession(req, res);
    if (!access) return;
    const m = await optOutOfMeeting(await liveMeetingOf(access.session), String(caller(req)), optOut);
    res.json({ success: true, meeting: meetingState(m) });
  } catch (error) {
    logger.error('Meeting opt-out failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not save your choice' });
  }
};

const VERDICT_STATUS = { ended: 410, paused: 409, 'opted-out': 409 } as const;

/** One window of the caller's own mic (raw audio body). Answers 202 once transcribed and added. */
export const postChunk = async (req: Request, res: Response): Promise<void> => {
  try {
    const audio = req.body;
    if (!Buffer.isBuffer(audio) || audio.length < 200) { res.status(400).json({ success: false, message: 'No audio' }); return; }
    const access = await meetingSession(req, res);
    if (!access) return;
    const meeting = await liveMeetingOf(access.session);
    const q = req.query as Record<string, string | undefined>;
    const win = chunkWindow({ start: Number(q.start), dur: Number(q.dur), sent: Number(q.sent) }, Date.now(), meeting.startedAt.getTime());
    if (!win) { res.status(400).json({ success: false, message: 'Bad chunk timing' }); return; }
    const verdict = await addChunk(meeting, {
      session: access.session, userId: String(caller(req)), audio, mime: String(req.headers['content-type'] ?? 'audio/webm'),
      startMs: win.startMs, durationMs: win.durationMs, final: q.final === '1',
    });
    if (verdict === 'ok') { res.status(202).json({ success: true }); return; }
    res.status(VERDICT_STATUS[verdict]).json({ success: false, code: verdict, message: `Not transcribed: ${verdict}` });
  } catch (error) {
    if (error instanceof TranscriberBusy || error instanceof TranscriberDown) {
      res.status(503).json({ success: false, code: error instanceof TranscriberBusy ? 'transcriber-busy' : 'transcriber-down', message: 'Live transcript is unavailable right now' });
      return;
    }
    logger.error('Meeting chunk failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not transcribe that' });
  }
};

export const listMeetings = async (req: Request, res: Response): Promise<void> => {
  try {
    const me = String(caller(req));
    // Hosted, and shared with the caller by link (meetingNotesController postOpenShared).
    const rows = await Meeting.find({ $or: [{ userId: me }, { sharedWith: me }] }).sort({ startedAt: -1 }).limit(200)
      .select('userId name status startedAt endedAt people lines.endMs').lean();
    const meetings = rows.map((m) => ({
      id: String(m._id), name: m.name, status: m.status, startedAt: m.startedAt, endedAt: m.endedAt, shared: String(m.userId) !== me,
      people: m.people.map((p) => p.name), lines: m.lines.length,
      durationSec: m.endedAt ? Math.round((new Date(m.endedAt).getTime() - new Date(m.startedAt).getTime()) / 1000) : 0,
    }));
    res.json({ success: true, meetings });
  } catch (error) {
    logger.error('List meetings failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not load your meetings' });
  }
};

export async function readable(req: Request, res: Response) {
  const id = String(req.params.id);
  const m = mongoose.Types.ObjectId.isValid(id) ? await Meeting.findById(id) : null;
  // The host, the people who were in it, and workspace owners/admins; not everyone on the session now (services/meetingReaders.ts).
  const reader = m ? await meetingReader(m, caller(req)) : null;
  if (!m || !reader) { res.status(404).json({ success: false, message: 'Meeting not found' }); return null; }
  return { m, owner: reader.owner };
}

export const getMeeting = async (req: Request, res: Response): Promise<void> => {
  try {
    const found = await readable(req, res);
    if (!found) return;
    const { m, owner } = found;
    res.json({
      success: true, owner, aiAvailable: llmAvailable(),
      meeting: { id: String(m._id), name: m.name, status: m.status, startedAt: m.startedAt, endedAt: m.endedAt, language: m.language, pauses: m.pauses, people: m.people, lines: m.lines },
    });
  } catch (error) {
    logger.error('Get meeting failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not load the meeting' });
  }
};

export const deleteMeeting = async (req: Request, res: Response): Promise<void> => {
  try {
    const found = await readable(req, res);
    if (!found) return;
    if (!found.owner) { res.status(403).json({ success: false, message: 'Only the host can delete this transcript' }); return; }
    // Everyone's memory of it goes too (models/MeetingMemory.ts).
    // Agent actions and their log lines go too (models/AgentAction.ts); what was made in Linear or Slack stays there.
    await Promise.all([
      Meeting.deleteOne({ _id: found.m._id }), MeetingAsk.deleteMany({ meetingId: found.m._id }), MeetingMemory.deleteMany({ meetingId: found.m._id }),
      AgentAction.deleteMany({ meetingId: found.m._id }), AgentActionLog.deleteMany({ meetingId: found.m._id }),
    ]);
    res.json({ success: true });
  } catch (error) {
    logger.error('Delete meeting failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not delete the meeting' });
  }
};
