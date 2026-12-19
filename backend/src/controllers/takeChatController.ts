import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { Project, Recording } from '../models/Project';
import { Workspace } from '../models/Workspace';
import { logger } from '../utils/logger';
import { actionFor, canInProject } from '../services/workspaceAccess';
import { workspaceIdOfDoc } from '../services/activity';
import { memberContext, WorkspaceError } from '../services/workspaceMembers';
import { chatCsv, chatJson, deleteTakeChat, takeChat } from '../services/streamChat/persist';
import { chatWordsOf, forgetChatWords, maskerFor, readChatWords, readWordsPatch } from '../services/streamChat/blockedWords';
import { DEFAULT_BLOCKED_WORDS } from '../services/streamChat/sanitize';
import type { OwnedDoc } from '../utils/workspaceRoles';
import { peaksOfTake } from '../services/chatPeaks';

/**
 * The stream chat saved with a take (services/streamChat/persist.ts), for the
 * Library session page and the editor's Chat panel, and the workspace's
 * blocked words.
 * - GET /api/recordings/:id/stream-chat: the messages in take order, each with
 *   the text as the crew saw it masked (the workspace's blocked words).
 * - GET /api/recordings/:id/stream-chat/export?format=csv|json: a download.
 * - DELETE /api/recordings/:id/stream-chat: deletes the take's chat (editors).
 * - GET|PUT /api/workspaces/:id/chat-words: members read, owners and admins change.
 */

type Id = mongoose.Types.ObjectId;
interface TakeRef { _id: Id; projectId: Id; sessionId?: Id; tempRecordingId?: string; name?: string }

async function takeFor(req: Request): Promise<TakeRef | null> {
  const id = req.params.id;
  if (!mongoose.Types.ObjectId.isValid(id)) return null;
  const rec = await Recording.findById(id).select('projectId sessionId tempRecordingId name').lean<TakeRef>();
  if (!rec || !(await canInProject(String(req.user?.userId), rec.projectId, actionFor(req)))) return null;
  return rec;
}

const notFound = (res: Response): void => { res.status(404).json({ success: false, message: 'Not found' }); };

async function maskOf(projectId: Id): Promise<(text: string) => string> {
  const project = await Project.findById(projectId).select('userId workspaceId').lean<OwnedDoc>();
  const ws = await workspaceIdOfDoc(project);
  return maskerFor(ws ? await chatWordsOf(String(ws)) : readChatWords(null));
}

async function rowsOf(take: TakeRef) {
  return take.sessionId && take.tempRecordingId ? takeChat(take.sessionId, take.tempRecordingId) : [];
}

export const getTakeChat = async (req: Request, res: Response): Promise<void> => {
  try {
    const take = await takeFor(req);
    if (!take) return notFound(res);
    const [rows, mask] = await Promise.all([rowsOf(take), maskOf(take.projectId)]);
    res.json({ success: true, messages: chatJson(rows).map((m) => ({ ...m, masked: mask(m.text) })) });
  } catch (error) {
    logger.error('getTakeChat failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load the stream chat' });
  }
};

/**
 * GET /api/recordings/:id/chat-peaks: where the take's stream chat ran far
 * above the session's usual rate (services/chatPeaks.ts), for the editor's
 * timeline. Same access as the chat itself.
 */
export const getTakeChatPeaks = async (req: Request, res: Response): Promise<void> => {
  try {
    const take = await takeFor(req);
    if (!take) return notFound(res);
    const rec = await Recording.findById(take._id).select('duration').lean<{ duration?: number }>();
    const r = take.sessionId && take.tempRecordingId ? await peaksOfTake(take.sessionId, take.tempRecordingId, (rec?.duration ?? 0) * 1000) : { peaks: [], messages: 0, baseline: 0 };
    res.json({ success: true, messages: r.messages, baseline: r.baseline, peaks: r.peaks.map((p) => ({ at: p.atMs / 1000, end: p.endMs / 1000, count: p.count, ratio: p.ratio })) });
  } catch (error) {
    logger.error('getTakeChatPeaks failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not read the chat peaks' });
  }
};

const fileName = (name: string | undefined, ext: string): string => `${(name || 'take').replace(/[^\w .-]+/g, '').trim().slice(0, 60) || 'take'} chat.${ext}`;

export const exportTakeChat = async (req: Request, res: Response): Promise<void> => {
  try {
    const take = await takeFor(req);
    if (!take) return notFound(res);
    const format = req.query.format === 'json' ? 'json' : 'csv';
    const rows = await rowsOf(take);
    res.setHeader('Content-Disposition', `attachment; filename="${fileName(take.name, format)}"`);
    res.setHeader('Cache-Control', 'no-store');
    if (format === 'json') { res.type('application/json').send(JSON.stringify({ take: String(take._id), messages: chatJson(rows) }, null, 2)); return; }
    res.type('text/csv; charset=utf-8').send(`﻿${chatCsv(rows)}`);
  } catch (error) {
    logger.error('exportTakeChat failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not export the stream chat' });
  }
};

export const deleteTakeChatRoute = async (req: Request, res: Response): Promise<void> => {
  try {
    const take = await takeFor(req);
    if (!take) return notFound(res);
    const deleted = take.sessionId && take.tempRecordingId ? await deleteTakeChat(take.sessionId, take.tempRecordingId) : 0;
    res.json({ success: true, deleted });
  } catch (error) {
    logger.error('deleteTakeChat failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not delete the stream chat' });
  }
};

function workspaceFailure(res: Response, error: unknown, what: string): void {
  if (error instanceof WorkspaceError) { res.status(error.status).json({ success: false, message: error.message }); return; }
  logger.error(`Chat words: ${what} failed`, error as Error);
  res.status(500).json({ success: false, message: `Could not ${what}` });
}

export const getChatWords = async (req: Request, res: Response): Promise<void> => {
  try {
    const { ws, role } = await memberContext(req.params.id, String(req.user?.userId));
    res.json({ success: true, ...readChatWords(ws.settings?.chatWords), defaults: DEFAULT_BLOCKED_WORDS, canChange: role === 'owner' || role === 'admin' });
  } catch (error) { workspaceFailure(res, error, 'load the blocked words'); }
};

export const putChatWords = async (req: Request, res: Response): Promise<void> => {
  try {
    const { ws, role } = await memberContext(req.params.id, String(req.user?.userId));
    if (role !== 'owner' && role !== 'admin') { res.status(403).json({ success: false, message: 'Only the owner and admins can change blocked words.' }); return; }
    const patch = readWordsPatch(req.body, readChatWords(ws.settings?.chatWords));
    if (!patch.ok) { res.status(400).json({ success: false, message: patch.message }); return; }
    await Workspace.updateOne({ _id: ws._id }, { $set: { 'settings.chatWords': patch.value } });
    forgetChatWords(String(ws._id));
    res.json({ success: true, ...patch.value, defaults: DEFAULT_BLOCKED_WORDS, canChange: true });
  } catch (error) { workspaceFailure(res, error, 'save the blocked words'); }
};
