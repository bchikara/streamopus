import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Meeting from '../models/Meeting';
import { getLlm, LlmError, LLM_UNAVAILABLE_MESSAGE } from '../services/llm';
import { writeNotesAi } from '../services/meetingNotesAi';
import { ensureShareToken, MAX_SHARED, mayTick, notesForReader, notesOf, setActionDone, shareViewOf, storeNotes, tokenMatches } from '../services/meetingNotesStore';
import { writeNotes } from '../utils/meetingNotes';
import { checkEditedNotes } from '../utils/meetingNotesText';
import { logger } from '../utils/logger';
import { readable } from './meetingController';
import { syncReminders } from '../services/meetingReminders';
import { forgetMeetingFor, rememberLater } from '../services/meetingMemory';
import { policyFor } from '../services/meetingPolicy';
import { POLICY_MESSAGES } from '../utils/meetingPolicy';

/**
 * A meeting's notes (summary, decisions, action items) and its share link.
 *
 * GET    /api/meetings/:id/notes                 any reader: {notes, saved, aiAvailable}
 * PUT    /api/meetings/:id/notes                 host: the edited notes
 * PATCH  /api/meetings/:id/notes/actions/:aid    any reader: {done}
 * POST   /api/meetings/:id/notes/write {with}    host: 'auto' (rules) or 'ai' (503 ai-unavailable without a key)
 * GET    /api/meetings/:id/share                 host: {link, people}
 * POST   /api/meetings/:id/share                 host: turns the link on
 * DELETE /api/meetings/:id/share                 host: turns the link off (people added keep access)
 * DELETE /api/meetings/:id/share/:userId         host: removes one teammate
 * POST   /api/meetings/:id/open-shared {token}   signed in: adds the caller as a reader
 */

const caller = (req: Request): string => String(req.user?.userId ?? '');

function fail(res: Response, what: string, error: unknown): void {
  logger.error(`${what} failed`, { error: (error as Error).message });
  res.status(500).json({ success: false, message: `Could not ${what.toLowerCase()}` });
}

async function hostOnly(req: Request, res: Response) {
  const found = await readable(req, res);
  if (!found) return null;
  if (!found.owner) { res.status(403).json({ success: false, message: 'Only the host can change this' }); return null; }
  return found.m;
}

export const getNotes = async (req: Request, res: Response): Promise<void> => {
  try {
    const found = await readable(req, res);
    if (!found) return;
    const { policy } = await policyFor(found.m);
    const view = notesOf(found.m);
    res.json({ success: true, ...view, notes: notesForReader(view.notes, found.m, caller(req), found.crew), canEdit: found.owner, canTick: mayTick(found.m, caller(req), found.crew), aiAvailable: getLlm().available && policy.aiWriting, aiOff: !policy.aiWriting });
  } catch (error) { fail(res, 'Load the notes', error); }
};

export const putNotes = async (req: Request, res: Response): Promise<void> => {
  try {
    const m = await hostOnly(req, res);
    if (!m) return;
    const edited = checkEditedNotes(req.body, m.people);
    if (typeof edited === 'string') { res.status(400).json({ success: false, message: edited }); return; }
    const notes = await storeNotes(m, edited, 'edited');
    await syncReminders(m._id);
    rememberLater(m._id);
    res.json({ success: true, notes, saved: true });
  } catch (error) { fail(res, 'Save the notes', error); }
};

export const patchAction = async (req: Request, res: Response): Promise<void> => {
  try {
    const done = (req.body as { done?: unknown } | undefined)?.done;
    if (typeof done !== 'boolean') { res.status(400).json({ success: false, message: 'done must be true or false' }); return; }
    const found = await readable(req, res);
    if (!found) return;
    if (!mayTick(found.m, caller(req), found.crew)) { res.status(403).json({ success: false, message: 'Only the host can tick items in a meeting with breakout rooms' }); return; }
    const notes = await setActionDone(found.m, String(req.params.actionId), done);
    if (!notes) { res.status(404).json({ success: false, message: 'That action item is gone' }); return; }
    await syncReminders(found.m._id);
    rememberLater(found.m._id);
    res.json({ success: true, notes: notesForReader(notes, found.m, caller(req), found.crew), saved: true });
  } catch (error) { fail(res, 'Save the tick', error); }
};

export const postWrite = async (req: Request, res: Response): Promise<void> => {
  try {
    const how = (req.body as { with?: unknown } | undefined)?.with;
    if (how !== 'auto' && how !== 'ai') { res.status(400).json({ success: false, message: "with must be 'auto' or 'ai'" }); return; }
    const m = await hostOnly(req, res);
    if (!m) return;
    // The workspace may keep meeting text away from the AI provider (utils/meetingPolicy.ts).
    if (how === 'ai' && !(await policyFor(m)).policy.aiWriting) { res.status(403).json({ success: false, code: 'policy', message: POLICY_MESSAGES.aiOff }); return; }
    const llm = getLlm();
    if (how === 'ai' && !llm.available) { res.status(503).json({ success: false, code: 'ai-unavailable', message: LLM_UNAVAILABLE_MESSAGE }); return; }
    const written = how === 'ai'
      ? await writeNotesAi(llm, caller(req), { lines: m.lines, people: m.people, startedAt: m.startedAt })
      : writeNotes(m.lines, m.people, m.startedAt);
    const notes = await storeNotes(m, written, how);
    await syncReminders(m._id);
    rememberLater(m._id);
    res.json({ success: true, notes, saved: true });
  } catch (error) {
    if (error instanceof LlmError) {
      if (error.code === 'unavailable') { res.status(503).json({ success: false, code: 'ai-unavailable', message: LLM_UNAVAILABLE_MESSAGE }); return; }
      if (error.code === 'limit') { res.status(402).json({ success: false, code: 'limit', message: error.message }); return; }
      logger.warn('Meeting notes AI failed', { code: error.code, error: error.message });
      res.status(502).json({ success: false, code: error.code, message: 'AI did not answer this time. The notes from the transcript still stand.' });
      return;
    }
    fail(res, 'Write the notes', error);
  }
};

export const getShare = async (req: Request, res: Response): Promise<void> => {
  try {
    const m = await hostOnly(req, res);
    if (!m) return;
    const allowed = (await policyFor(m)).policy.shareByLink;
    const share = await shareViewOf(m);
    // Off by policy: the link opens nothing, so it is not offered; people already added keep reading.
    res.json({ success: true, share: allowed ? share : { ...share, link: null }, allowed, ...(allowed ? {} : { message: POLICY_MESSAGES.shareOff }) });
  } catch (error) { fail(res, 'Load sharing', error); }
};

export const postShare = async (req: Request, res: Response): Promise<void> => {
  try {
    const m = await hostOnly(req, res);
    if (!m) return;
    if (!(await policyFor(m)).policy.shareByLink) { res.status(403).json({ success: false, code: 'policy', message: POLICY_MESSAGES.shareOff }); return; }
    m.shareToken = await ensureShareToken(m);
    res.json({ success: true, share: await shareViewOf(m) });
  } catch (error) { fail(res, 'Make the link', error); }
};

export const deleteShare = async (req: Request, res: Response): Promise<void> => {
  try {
    const m = await hostOnly(req, res);
    if (!m) return;
    await Meeting.updateOne({ _id: m._id }, { $unset: { shareToken: 1 } });
    m.shareToken = undefined;
    res.json({ success: true, share: await shareViewOf(m) });
  } catch (error) { fail(res, 'Turn the link off', error); }
};

export const deleteSharedPerson = async (req: Request, res: Response): Promise<void> => {
  try {
    const m = await hostOnly(req, res);
    if (!m) return;
    const who = String(req.params.userId);
    await Meeting.updateOne({ _id: m._id }, { $pull: { sharedWith: who } });
    await forgetMeetingFor(m._id, who);
    m.sharedWith = m.sharedWith.filter((id) => id !== who);
    res.json({ success: true, share: await shareViewOf(m) });
  } catch (error) { fail(res, 'Remove that person', error); }
};

/** Opening the host's link while signed in makes the caller a reader. Wrong or old token: 404, like a meeting that is not there. */
export const postOpenShared = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const token = (req.body as { token?: unknown } | undefined)?.token;
    const m = typeof token === 'string' && token.length <= 64 && mongoose.Types.ObjectId.isValid(id)
      ? await Meeting.findById(id).select('userId shareToken sharedWith workspaceId sessionId') : null;
    // A link the workspace no longer allows opens nothing, like an old link.
    if (!m || typeof token !== 'string' || !tokenMatches(m.shareToken, token) || !(await policyFor(m)).policy.shareByLink) {
      res.status(404).json({ success: false, message: 'This link no longer opens the meeting. Ask the host for a new one.' });
      return;
    }
    const me = caller(req);
    if (String(m.userId) !== me && !m.sharedWith.includes(me)) {
      if (m.sharedWith.length >= MAX_SHARED) { res.status(409).json({ success: false, message: 'This meeting is shared with too many people already' }); return; }
      await Meeting.updateOne({ _id: m._id }, { $addToSet: { sharedWith: me } });
    }
    res.json({ success: true, id });
  } catch (error) { fail(res, 'Open the shared meeting', error); }
};
