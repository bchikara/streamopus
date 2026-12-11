import { Request, Response } from 'express';
import Session from '../models/Session';
import { findSessionRole, type SessionRole } from '../services/sessionAccess';
import { addLiveChunk, emitLiveState, readLines } from '../services/liveTranscript/live';
import { highlightLine, highlightsOf, unhighlightLine } from '../services/liveTranscript/highlight';
import { TranscriberBusy, TranscriberDown } from '../services/meetingTranscribe';
import { liveVerdict, maySendAudio } from '../utils/liveTranscriptRules';
import { LIVE_TRANSCRIPT_READ_LINES } from '../config/liveInsightLimits';
import { logger } from '../utils/logger';

/**
 * The studio's live transcript (services/liveTranscript/), REST under
 * /api/sessions/:id/live-transcript. Everyone in the session may read whether
 * it is on (their browser needs to know whether to send its mic) and send
 * windows of their own mic; only the host and producers read lines, turn it
 * on or off and highlight lines. A guest's answer carries nothing more than
 * `on`, so guests see nothing new.
 */

const caller = (req: Request): string | undefined => (req.user?.userId ? String(req.user.userId) : undefined);
const crew = (role: SessionRole) => role === 'host' || role === 'producer';
const LINE_ID = /^[a-f0-9]{12}$/;

async function access(req: Request, res: Response) {
  const found = await findSessionRole(String(req.params.id), caller(req));
  if (!found) { res.status(404).json({ success: false, message: 'Session not found' }); return null; }
  return found;
}

export const getLiveTranscript = async (req: Request, res: Response): Promise<void> => {
  try {
    const a = await access(req, res);
    if (!a) return;
    const s = a.session;
    const on = Boolean(s.liveTranscript) && s.kind !== 'meeting';
    if (!crew(a.role)) { res.json({ success: true, on }); return; }
    const takeId = s.recordingActive && s.activeRecordingId ? String(s.activeRecordingId) : null;
    const [lines, highlights] = takeId
      ? await Promise.all([readLines(String(s._id), takeId, LIVE_TRANSCRIPT_READ_LINES), highlightsOf(String(s._id), takeId)])
      : [[], {}];
    res.json({ success: true, on, state: liveVerdict(s), takeId, lines, highlights });
  } catch (error) {
    logger.error('GET live transcript failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not open the live transcript' });
  }
};

export const putLiveTranscript = async (req: Request, res: Response): Promise<void> => {
  try {
    const on = (req.body as { on?: unknown })?.on;
    if (typeof on !== 'boolean') { res.status(400).json({ success: false, message: 'on must be true or false' }); return; }
    const a = await access(req, res);
    if (!a) return;
    if (!crew(a.role)) { res.status(403).json({ success: false, message: 'Only the host and producers can change the live transcript' }); return; }
    if (a.session.kind === 'meeting') { res.status(409).json({ success: false, message: 'Meetings have their own transcript' }); return; }
    await Session.updateOne({ _id: a.session._id }, { $set: { liveTranscript: on } });
    emitLiveState(String(a.session._id), on);
    res.json({ success: true, on });
  } catch (error) {
    logger.error('PUT live transcript failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not change the live transcript' });
  }
};

const VERDICT_STATUS = { off: 409, 'not-recording': 409, paused: 409, meeting: 409, 'bad-timing': 400, 'not-on-stage': 403 } as const;

/** One window of the caller's own mic (raw audio body). 202 once heard and added. */
export const postLiveChunk = async (req: Request, res: Response): Promise<void> => {
  try {
    const audio = req.body;
    if (!Buffer.isBuffer(audio) || audio.length < 200) { res.status(400).json({ success: false, message: 'No audio' }); return; }
    const a = await access(req, res);
    if (!a) return;
    // Only the host and people on stage are transcribed; refused before any audio is read.
    if (!maySendAudio(a.session, String(caller(req)))) { res.status(403).json({ success: false, code: 'not-on-stage', message: 'Only people on stage are transcribed' }); return; }
    const q = req.query as Record<string, string | undefined>;
    const verdict = await addLiveChunk({
      session: a.session, userId: String(caller(req)), audio, mime: String(req.headers['content-type'] ?? 'audio/webm'),
      query: { start: Number(q.start), dur: Number(q.dur), sent: Number(q.sent) }, final: q.final === '1',
    });
    if (verdict === 'ok') { res.status(202).json({ success: true }); return; }
    res.status(VERDICT_STATUS[verdict]).json({ success: false, code: verdict, message: `Not transcribed: ${verdict}` });
  } catch (error) {
    if (error instanceof TranscriberBusy || error instanceof TranscriberDown) {
      res.status(503).json({ success: false, code: error instanceof TranscriberBusy ? 'transcriber-busy' : 'transcriber-down', message: 'Live transcript is unavailable right now' });
      return;
    }
    logger.error('Live transcript chunk failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not transcribe that' });
  }
};

async function crewLine(req: Request, res: Response) {
  const lineId = String(req.params.lineId ?? '');
  if (!LINE_ID.test(lineId)) { res.status(400).json({ success: false, message: 'Unknown line' }); return null; }
  const a = await access(req, res);
  if (!a) return null;
  if (!crew(a.role)) { res.status(403).json({ success: false, message: 'Only the host and producers can highlight lines' }); return null; }
  return { sessionId: String(a.session._id), lineId };
}

export const postHighlight = async (req: Request, res: Response): Promise<void> => {
  try {
    const c = await crewLine(req, res);
    if (!c) return;
    const r = await highlightLine(c.sessionId, c.lineId, String(caller(req)));
    if (!r.ok) {
      res.status(r.code === 'no-line' ? 404 : 409).json({ success: false, code: r.code, message: r.code === 'full' ? 'This take has the most marks it can hold.' : 'That line is not in this session.' });
      return;
    }
    res.status(201).json({ success: true, markerId: r.markerId, atMs: r.atMs, takeId: r.takeId });
  } catch (error) {
    logger.error('Highlight line failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not highlight that line' });
  }
};

export const deleteHighlight = async (req: Request, res: Response): Promise<void> => {
  try {
    const c = await crewLine(req, res);
    if (!c) return;
    await unhighlightLine(c.sessionId, c.lineId);
    res.json({ success: true });
  } catch (error) {
    logger.error('Remove highlight failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not remove that highlight' });
  }
};
