import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Meeting from '../models/Meeting';
import type { IMeeting } from '../models/Meeting';
import type { ISession } from '../models/Session';
import { findSessionRole } from '../services/sessionAccess';
import { addChunk, liveMeetingOf, meetingState, optOutOfMeeting, pauseMeeting, setUnremembered, turnOnNotes } from '../services/meetingLive';
import { hostIsAdmin, insideWorkspace, isGuestAccount, policyFor, speakerVerdict } from '../services/meetingPolicy';
import { deleteMeetingData } from '../services/meetingPolicyAdmin';
import { settingsOf } from '../services/meetingAssistant';
import { clampAssistant, noticeLines, POLICY_MESSAGES } from '../utils/meetingPolicy';
import { TranscriberBusy, TranscriberDown } from '../services/meetingTranscribe';
import { llmAvailable } from '../services/llm';
import { chunkWindow } from '../utils/meetingRules';
import { logger } from '../utils/logger';
import { isMeetingCrew, meetingReader } from '../services/meetingReaders';
import { meetingVideoOf } from '../services/meetingRecording';
import { linesFor } from '../utils/meetingRoomLines';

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

/**
 * What the workspace's meeting rules mean in this room for the caller
 * (utils/meetingPolicy.ts): whether the meeting and they are transcribed,
 * the assistant as it stands, memory, AI writing, retention, and the notice
 * lines everyone is shown.
 */
/** Whether the workspace lets this host's meetings be transcribed at all (utils/meetingPolicy.ts). */
async function transcribable(ctx: Awaited<ReturnType<typeof policyFor>>, host: string): Promise<boolean> {
  const p = ctx.policy;
  return p.transcribe === 'everyone' || (p.transcribe === 'admins' && (await hostIsAdmin(ctx, host)));
}

async function livePolicy(m: IMeeting, session: ISession, userId: string) {
  const ctx = await policyFor(m);
  const host = String(session.userId);
  const verdict = await speakerVerdict(ctx, host, userId);
  // A plain call (mtg-plain-call) has no assistant until notes are on.
  const assistantOn = m.notesOn !== false && clampAssistant(ctx.policy, settingsOf(m)).enabled;
  const accountGuest = await isGuestAccount(userId);
  const p = ctx.policy;
  return {
    transcribe: await transcribable(ctx, host),
    guestsSkipped: p.guests === 'skip',
    you: { transcribed: verdict === 'ok', reason: verdict === 'ok' ? null : POLICY_MESSAGES[verdict], outside: !(await insideWorkspace(ctx, host, userId)), guest: accountGuest },
    assistant: p.assistant, assistantOn, memory: p.memory, aiWriting: p.aiWriting, retentionDays: p.retentionDays,
    notice: noticeLines(p, { transcribed: verdict === 'ok', assistantOn, guest: accountGuest }),
  };
}

export const getLiveMeeting = async (req: Request, res: Response): Promise<void> => {
  try {
    const access = await meetingSession(req, res);
    if (!access) return;
    const m = await liveMeetingOf(access.session);
    const policy = await livePolicy(m, access.session, String(caller(req)));
    res.json({ success: true, role: access.role, serverNow: Date.now(), meeting: { ...meetingState(m), lines: linesFor(m.lines, String(caller(req)), access.role !== 'guest') }, policy });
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

/**
 * POST /api/meetings/session/:sessionId/notes {on: true}: turns notes on in a plain call (mtg-plain-call).
 * Host or producer only (the people who pause); the workspace policy still wins. Never turns them off:
 * that is Pause. Everyone in the room is told (state push, join card, chat line).
 */
export const postNotes = async (req: Request, res: Response): Promise<void> => {
  try {
    if ((req.body as { on?: unknown })?.on !== true) { res.status(400).json({ success: false, message: 'Send on: true. To stop the transcript, pause it.' }); return; }
    const access = await meetingSession(req, res);
    if (!access) return;
    if (access.role !== 'host' && access.role !== 'producer') { res.status(403).json({ success: false, message: 'Only the host can turn on notes' }); return; }
    const m = await liveMeetingOf(access.session);
    if (m.status !== 'live') { res.status(410).json({ success: false, code: 'ended', message: 'This meeting has ended' }); return; }
    if (!(await transcribable(await policyFor(m), String(access.session.userId)))) {
      res.status(403).json({ success: false, code: 'policy', message: 'Notes are off for meetings in this workspace' });
      return;
    }
    const next = (await turnOnNotes(m, String(caller(req)))) ?? m;
    res.json({ success: true, meeting: meetingState(next) });
  } catch (error) {
    logger.error('Turn on meeting notes failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not turn on notes' });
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

/** "Don't remember what I say" ({remember: false}), or remember again. Anyone in the meeting, for themselves only. */
export const postRememberMe = async (req: Request, res: Response): Promise<void> => {
  try {
    const remember = (req.body as { remember?: unknown })?.remember;
    if (typeof remember !== 'boolean') { res.status(400).json({ success: false, message: 'remember must be true or false' }); return; }
    const access = await meetingSession(req, res);
    if (!access) return;
    const m = await setUnremembered(await liveMeetingOf(access.session), String(caller(req)), !remember);
    res.json({ success: true, meeting: meetingState(m) });
  } catch (error) {
    logger.error('Meeting remember-me failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not save your choice' });
  }
};

const VERDICT_STATUS = { ended: 410, paused: 409, 'opted-out': 409, 'notes-off': 409 } as const;

/** One window of the caller's own mic (raw audio body). Answers 202 once transcribed and added. */
export const postChunk = async (req: Request, res: Response): Promise<void> => {
  try {
    const audio = req.body;
    if (!Buffer.isBuffer(audio) || audio.length < 200) { res.status(400).json({ success: false, message: 'No audio' }); return; }
    const access = await meetingSession(req, res);
    if (!access) return;
    const meeting = await liveMeetingOf(access.session);
    // The workspace's meeting rules first, before any audio is read (utils/meetingPolicy.ts).
    const allowed = await speakerVerdict(await policyFor(meeting), String(access.session.userId), String(caller(req)));
    if (allowed !== 'ok') { res.status(403).json({ success: false, code: allowed, message: POLICY_MESSAGES[allowed] }); return; }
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
    // A plain call whose notes were never turned on (mtg-plain-call) kept nothing, so it is not listed.
    const rows = await Meeting.find({ $or: [{ userId: me }, { sharedWith: me }], notesOn: { $ne: false } }).sort({ startedAt: -1 }).limit(200)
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
  // The crew (host, co-hosts) read every breakout room's lines; everyone else only the rooms they were in (utils/meetingRoomLines.ts).
  const crew = reader.owner || await isMeetingCrew(m, caller(req));
  return { m, owner: reader.owner, crew };
}

export const getMeeting = async (req: Request, res: Response): Promise<void> => {
  try {
    const found = await readable(req, res);
    if (!found) return;
    const { m, owner } = found;
    const { policy } = await policyFor(m);
    // Whether the host recorded it (services/meetingRecording.ts); the Library link only for those who may open the show.
    const video = await meetingVideoOf(m.sessionId, caller(req));
    res.json({
      success: true, owner, video, aiAvailable: llmAvailable() && policy.aiWriting, aiOff: !policy.aiWriting, shareByLink: policy.shareByLink, memoryAllowed: policy.memory,
      meeting: { id: String(m._id), name: m.name, status: m.status, startedAt: m.startedAt, endedAt: m.endedAt, language: m.language, pauses: m.pauses, people: m.people, lines: linesFor(m.lines, String(caller(req)), found.crew) },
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
    // Everyone's memory of it, the questions, agent actions and their log lines go too; what was made in Linear or Slack stays there.
    await deleteMeetingData([found.m._id as mongoose.Types.ObjectId]);
    res.json({ success: true });
  } catch (error) {
    logger.error('Delete meeting failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not delete the meeting' });
  }
};
