import { Request, Response } from 'express';
import mongoose from 'mongoose';
import MeetingAsk from '../models/MeetingAsk';
import { getLlm, llmAvailable, LLM_UNAVAILABLE_MESSAGE } from '../services/llm';
import { llmUnder, policyFor } from '../services/meetingPolicy';
import { assistantChangeAllowed, clampAssistant, POLICY_MESSAGES } from '../utils/meetingPolicy';
import { liveMeetingOf } from '../services/meetingLive';
import { askAssistant, asksOf, isSignedIn, setAssistant, settingsOf } from '../services/meetingAssistant';
import { TranscriberBusy, TranscriberDown, transcribeChunk } from '../services/meetingTranscribe';
import { ASK_LIMITS, mayAsk, readQuestion, readSettings } from '../utils/meetingAssistant';
import { logger } from '../utils/logger';
import { meetingSession } from './meetingController';

/**
 * The live meeting assistant (services/meetingAssistant.ts), for people in the
 * meeting's session:
 *
 * GET    /api/meetings/session/:sessionId/assistant          settings, whether the caller may ask, their own questions
 * PUT    /api/meetings/session/:sessionId/assistant          {enabled?, who?}  host or producer only
 * POST   /api/meetings/session/:sessionId/assistant/ask      {question}
 * POST   /api/meetings/session/:sessionId/assistant/voice    raw audio of a short spoken question (never stored)
 * DELETE /api/meetings/session/:sessionId/assistant/asks/:id the caller's own question
 *
 * Without ANTHROPIC_API_KEY the answer is read by rules and `ai` says
 * 'not-set-up' with the shared line in `aiMessage`.
 *
 * The workspace's meeting rules (utils/meetingPolicy.ts) are a ceiling: an
 * assistant the policy turns off is off whatever the host set, "Host only"
 * stays host only, and with AI writing off the answer is always read by rules
 * (`ai: 'off'`), nothing is sent to the AI provider.
 */

const caller = (req: Request): string => String(req.user?.userId ?? '');

async function gate(req: Request, res: Response) {
  const access = await meetingSession(req, res);
  if (!access) return null;
  const meeting = await liveMeetingOf(access.session);
  if (meeting.status !== 'live') { res.status(410).json({ success: false, code: 'ended', message: 'This meeting has ended' }); return null; }
  const signedIn = await isSignedIn(caller(req));
  const { policy } = await policyFor(meeting);
  const hostSet = settingsOf(meeting);
  // A plain call (mtg-plain-call): no assistant until notes are turned on, whatever the host set.
  const notesOff = meeting.notesOn === false;
  const clamped = clampAssistant(policy, hostSet);
  const settings = notesOff ? { ...clamped, enabled: false } : clamped;
  return { ...access, meeting, signedIn, policy, hostSet, settings, notesOff, canAsk: mayAsk(settings, access.role, signedIn) };
}

function refuse(res: Response, g: { settings: { enabled: boolean }; signedIn: boolean; policy: { assistant: string }; notesOff: boolean }): void {
  if (g.notesOff) { res.status(409).json({ success: false, code: 'notes-off', message: 'Notes are off in this call. The host can turn them on.' }); return; }
  if (g.policy.assistant === 'off') { res.status(403).json({ success: false, code: 'policy', message: 'An admin turned the assistant off for meetings in this workspace' }); return; }
  const message = !g.settings.enabled ? 'The host turned the assistant off for this meeting'
    : !g.signedIn ? 'Sign in to Cue to ask the assistant' : 'The host lets only the host ask the assistant';
  res.status(403).json({ success: false, code: !g.settings.enabled ? 'assistant-off' : 'not-allowed', message });
}

export const getAssistant = async (req: Request, res: Response): Promise<void> => {
  try {
    const g = await gate(req, res);
    if (!g) return;
    res.json({
      success: true, settings: g.settings, policy: g.policy.assistant, aiWriting: g.policy.aiWriting, canAsk: g.canAsk, signedIn: g.signedIn,
      aiAvailable: llmAvailable() && g.policy.aiWriting, asks: await asksOf(g.meeting._id, caller(req)),
    });
  } catch (error) {
    logger.error('GET meeting assistant failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not open the assistant' });
  }
};

export const putAssistant = async (req: Request, res: Response): Promise<void> => {
  try {
    const g = await gate(req, res);
    if (!g) return;
    if (g.role !== 'host' && g.role !== 'producer') { res.status(403).json({ success: false, message: 'Only the host can change the assistant' }); return; }
    if (g.notesOff) { refuse(res, g); return; }
    const next = readSettings(req.body, g.hostSet);
    if (!next) { res.status(400).json({ success: false, message: 'Send enabled (true or false) or who (host or everyone)' }); return; }
    const blocked = assistantChangeAllowed(g.policy, next);
    if (blocked) { res.status(403).json({ success: false, code: 'policy', message: blocked }); return; }
    res.json({ success: true, settings: clampAssistant(g.policy, await setAssistant(g.meeting, next)) });
  } catch (error) {
    logger.error('PUT meeting assistant failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not change the assistant' });
  }
};

async function answer(req: Request, res: Response, question: string, via: 'text' | 'voice', g: NonNullable<Awaited<ReturnType<typeof gate>>>): Promise<void> {
  const llm = llmUnder(g.policy, getLlm());
  const { ask, ai } = await askAssistant({ meeting: g.meeting, session: g.session, userId: caller(req), question, via, signedIn: g.signedIn, llm });
  if (!g.policy.aiWriting) { res.json({ success: true, ask, ai: 'off', aiMessage: POLICY_MESSAGES.aiOff }); return; }
  res.json({ success: true, ask, ai, ...(ai === 'not-set-up' ? { aiMessage: LLM_UNAVAILABLE_MESSAGE } : {}) });
}

export const postAsk = async (req: Request, res: Response): Promise<void> => {
  try {
    const question = readQuestion((req.body as { question?: unknown } | undefined)?.question);
    if (!question) { res.status(400).json({ success: false, message: `Ask in up to ${ASK_LIMITS.question} characters` }); return; }
    const g = await gate(req, res);
    if (!g) return;
    if (!g.canAsk) { refuse(res, g); return; }
    await answer(req, res, question, 'text', g);
  } catch (error) {
    logger.error('Meeting assistant ask failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not answer that' });
  }
};

/** A spoken question: transcribed by the same local service as the live transcript, then asked. The audio is not kept. */
export const postVoice = async (req: Request, res: Response): Promise<void> => {
  try {
    const audio = req.body;
    if (!Buffer.isBuffer(audio) || audio.length < 200) { res.status(400).json({ success: false, message: 'No audio' }); return; }
    const g = await gate(req, res);
    if (!g) return;
    if (!g.canAsk) { refuse(res, g); return; }
    const heard = await transcribeChunk(audio, String(req.headers['content-type'] ?? 'audio/webm'), g.meeting.language);
    const question = readQuestion(heard.words.map((w) => w.text).join(' ').slice(0, ASK_LIMITS.question));
    if (!question) { res.status(422).json({ success: false, code: 'no-words', message: 'Cue did not catch a question. Hold the button and try again.' }); return; }
    await answer(req, res, question, 'voice', g);
  } catch (error) {
    if (error instanceof TranscriberBusy || error instanceof TranscriberDown) {
      res.status(503).json({ success: false, code: 'transcriber-down', message: 'Voice questions are unavailable right now. Type it instead.' });
      return;
    }
    logger.error('Meeting assistant voice ask failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not answer that' });
  }
};

export const deleteAsk = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.askId);
    if (!mongoose.Types.ObjectId.isValid(id)) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    const access = await meetingSession(req, res);
    if (!access) return;
    const r = await MeetingAsk.deleteOne({ _id: id, sessionId: access.session._id, userId: caller(req) });
    if (!r.deletedCount) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    res.json({ success: true });
  } catch (error) {
    logger.error('Meeting assistant delete failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not delete that' });
  }
};
