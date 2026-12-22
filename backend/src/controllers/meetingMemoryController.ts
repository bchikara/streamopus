import { Request, Response } from 'express';
import Meeting from '../models/Meeting';
import MeetingMemory from '../models/MeetingMemory';
import { llmAvailable } from '../services/llm';
import { memoryEnabled, remembers, setRemember } from '../services/meetingMemory';
import { addNote, briefFor, editItem, forgetAll, forgetItem, listMemory, setMemoryOn, type MemoryEdit } from '../services/meetingMemoryItems';
import { isSignedIn } from '../services/meetingAssistant';
import { readMemoryText } from '../utils/meetingMemory';
import { briefIsEmpty } from '../utils/meetingMemoryBrief';
import { logger } from '../utils/logger';
import { meetingSession, readable } from './meetingController';
import { policyFor } from '../services/meetingPolicy';
import { POLICY_MESSAGES } from '../utils/meetingPolicy';

/** Keeping a meeting is refused when its workspace turned meeting memory off; forgetting always works. */
async function memoryRefused(m: { workspaceId?: unknown; sessionId: unknown }, remember: boolean, res: Response): Promise<boolean> {
  if (!remember || (await policyFor(m)).policy.memory) return false;
  res.status(403).json({ success: false, code: 'policy', message: POLICY_MESSAGES.memoryOff });
  return true;
}

/**
 * Meeting memory (tracker mtg-memory, services/meetingMemory.ts). Everything
 * here is the caller's own memory; nothing reads or shows anyone else's.
 *
 * GET    /api/meetings/memory                       {enabled, items, aiAvailable}
 * PUT    /api/meetings/memory/settings {enabled}    memory on or off for new meetings
 * POST   /api/meetings/memory {text}                a note written by hand
 * POST   /api/meetings/memory/forget-all            every row goes; those meetings stay forgotten
 * PATCH  /api/meetings/memory/:itemId {text?, done?}
 * DELETE /api/meetings/memory/:itemId               forget one thing
 * GET    /api/meetings/:id/memory                   {enabled, remembered, count}  any reader
 * PUT    /api/meetings/:id/memory {remember}        "Remember this meeting" for the caller
 * GET    /api/meetings/session/:sessionId/memory    the caller's private "last time" brief, and whether this meeting is remembered
 * PUT    /api/meetings/session/:sessionId/memory {remember}
 */

const caller = (req: Request): string => String(req.user?.userId ?? '');

function fail(res: Response, what: string, error: unknown): void {
  logger.error(`${what} failed`, { error: (error as Error).message });
  res.status(500).json({ success: false, message: `Could not ${what.toLowerCase()}` });
}

async function signedIn(req: Request, res: Response): Promise<boolean> {
  if (await isSignedIn(caller(req))) return true;
  res.status(403).json({ success: false, code: 'not-signed-in', message: 'Sign in to Cue to keep a memory of your meetings' });
  return false;
}

export const getMemory = async (req: Request, res: Response): Promise<void> => {
  try {
    const me = caller(req);
    res.json({ success: true, enabled: await memoryEnabled(me), items: await listMemory(me), aiAvailable: llmAvailable() });
  } catch (error) { fail(res, 'Load your memory', error); }
};

export const putMemorySettings = async (req: Request, res: Response): Promise<void> => {
  try {
    const enabled = (req.body as { enabled?: unknown } | undefined)?.enabled;
    if (typeof enabled !== 'boolean') { res.status(400).json({ success: false, message: 'enabled must be true or false' }); return; }
    if (!(await signedIn(req, res))) return;
    await setMemoryOn(caller(req), enabled);
    res.json({ success: true, enabled });
  } catch (error) { fail(res, 'Change memory', error); }
};

export const postMemoryNote = async (req: Request, res: Response): Promise<void> => {
  try {
    const text = readMemoryText((req.body as { text?: unknown } | undefined)?.text);
    if (typeof text !== 'string') { res.status(400).json({ success: false, message: text.error }); return; }
    if (!(await signedIn(req, res))) return;
    res.status(201).json({ success: true, item: await addNote(caller(req), text) });
  } catch (error) { fail(res, 'Save the note', error); }
};

function readEdit(body: unknown): MemoryEdit | string {
  const b = (body ?? {}) as { text?: unknown; done?: unknown };
  const edit: MemoryEdit = {};
  if (b.text !== undefined) {
    const t = readMemoryText(b.text);
    if (typeof t !== 'string') return t.error;
    edit.text = t;
  }
  if (b.done !== undefined) {
    if (typeof b.done !== 'boolean') return 'done must be true or false';
    edit.done = b.done;
  }
  return edit.text === undefined && edit.done === undefined ? 'Nothing to change' : edit;
}

export const patchMemoryItem = async (req: Request, res: Response): Promise<void> => {
  try {
    const edit = readEdit(req.body);
    if (typeof edit === 'string') { res.status(400).json({ success: false, message: edit }); return; }
    const item = await editItem(caller(req), String(req.params.itemId), edit);
    if (!item) { res.status(404).json({ success: false, message: 'That is no longer in your memory' }); return; }
    res.json({ success: true, item });
  } catch (error) { fail(res, 'Save the change', error); }
};

export const deleteMemoryItem = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!(await forgetItem(caller(req), String(req.params.itemId)))) { res.status(404).json({ success: false, message: 'That is no longer in your memory' }); return; }
    res.json({ success: true, trashed: { kind: 'memory', id: String(req.params.itemId) } });
  } catch (error) { fail(res, 'Forget that', error); }
};

export const postForgetAll = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, forgotten: await forgetAll(caller(req)) });
  } catch (error) { fail(res, 'Forget everything', error); }
};

async function meetingMemoryState(meeting: { _id: unknown; userId: unknown; memoryOff: string[]; memoryOn: string[] }, me: string) {
  const enabled = await memoryEnabled(me);
  const count = await MeetingMemory.countDocuments({ userId: me, meetingId: meeting._id, forgotten: false });
  return { enabled, remembered: remembers(meeting, me), count };
}

export const getMeetingMemory = async (req: Request, res: Response): Promise<void> => {
  try {
    const found = await readable(req, res);
    if (!found) return;
    res.json({ success: true, signedIn: await isSignedIn(caller(req)), ...(await meetingMemoryState(found.m, caller(req))) });
  } catch (error) { fail(res, 'Load memory for this meeting', error); }
};

const readRemember = (body: unknown): boolean | null => {
  const v = (body as { remember?: unknown } | undefined)?.remember;
  return typeof v === 'boolean' ? v : null;
};

export const putMeetingMemory = async (req: Request, res: Response): Promise<void> => {
  try {
    const remember = readRemember(req.body);
    if (remember === null) { res.status(400).json({ success: false, message: 'remember must be true or false' }); return; }
    const found = await readable(req, res);
    if (!found || !(await signedIn(req, res))) return;
    if (await memoryRefused(found.m, remember, res)) return;
    if (!(await setRemember(found.m, caller(req), remember))) { res.status(404).json({ success: false, message: 'Meeting not found' }); return; }
    const fresh = await Meeting.findById(found.m._id).select('userId memoryOff memoryOn').lean<{ _id: unknown; userId: unknown; memoryOff: string[]; memoryOn: string[] }>();
    res.json({ success: true, ...(await meetingMemoryState(fresh ?? found.m, caller(req))) });
  } catch (error) { fail(res, 'Change memory for this meeting', error); }
};

export const getSessionMemory = async (req: Request, res: Response): Promise<void> => {
  try {
    const access = await meetingSession(req, res);
    if (!access) return;
    const me = caller(req);
    const signed = await isSignedIn(me);
    const live = await Meeting.findOne({ sessionId: access.session._id, status: 'live' }).select('userId people memoryOff memoryOn')
      .lean<{ _id: unknown; userId: unknown; people: Array<{ userId: string; name: string }>; memoryOff: string[]; memoryOn: string[] }>();
    const brief = signed ? await briefFor(me, access.session, live ?? undefined) : null;
    const remembered = live ? remembers(live, me) : String(access.session.userId) === me;
    res.json({ success: true, signedIn: signed, enabled: brief !== null, remembered, brief: brief && !briefIsEmpty(brief) ? brief : null });
  } catch (error) { fail(res, 'Load your memory for this meeting', error); }
};

export const putSessionMemory = async (req: Request, res: Response): Promise<void> => {
  try {
    const remember = readRemember(req.body);
    if (remember === null) { res.status(400).json({ success: false, message: 'remember must be true or false' }); return; }
    const access = await meetingSession(req, res);
    if (!access || !(await signedIn(req, res))) return;
    const live = await Meeting.findOne({ sessionId: access.session._id, status: 'live' });
    if (!live) { res.status(409).json({ success: false, message: 'The meeting has not started yet' }); return; }
    if (await memoryRefused(live, remember, res)) return;
    // Being on the session is not enough: only someone who may read this meeting keeps it (services/meetingReaders.ts).
    if (!(await setRemember(live, caller(req), remember))) {
      res.status(403).json({ success: false, code: 'not-in-meeting', message: 'Join the meeting to keep it in your memory' });
      return;
    }
    res.json({ success: true, remembered: remember });
  } catch (error) { fail(res, 'Change memory for this meeting', error); }
};
