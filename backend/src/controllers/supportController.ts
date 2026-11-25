import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';
import User from '../models/User';
import { deliverTeamReply, notifyTeam } from '../services/support/supportDelivery';
import { parseBody, parseCreate, realEmail, replyAddress, shouldNotifyTeam } from '../services/support/supportRules';
import {
  addTeamReply, appendPersonMessage, createThread, findThreadForTeam, getOwnThread, listOwnThreads, markTeamNotified, threadView,
} from '../services/support/supportThreads';

/**
 * Support chat from the green room and the studio (frontend
 * components/support). The person's routes sit behind protect (guests have
 * accounts made on the fly); the team's reply routes sit behind a shared key
 * (SUPPORT_REPLY_KEY) because there is no admin page yet.
 */

interface Account { email?: string; provider?: string; name?: string }

async function account(userId: string): Promise<Account | null> {
  return User.findById(userId).select('email provider name').lean<Account>();
}

const who = (a: Account | null): string => (a?.name?.trim() || 'Someone').slice(0, 80);

async function emailTeam(threadId: string, isNew: boolean, a: Account | null, teamNotifiedAt?: Date | null): Promise<void> {
  const now = new Date();
  if (!shouldNotifyTeam({ isNew, teamNotifiedAt, now })) return;
  const thread = await findThreadForTeam(threadId);
  if (thread && (await notifyTeam(thread, isNew, who(a)))) await markTeamNotified(threadId, now);
}

/** GET /api/support/threads: their latest threads, and whether Cue can email them a reply. */
export const listThreads = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const [threads, a] = await Promise.all([listOwnThreads(userId), account(userId)]);
    res.json({ success: true, threads: threads.map(threadView), accountEmail: replyAddress(a) ?? null });
  } catch (error) { next(error); }
};

/** POST /api/support/threads { body, context?, replyEmail? } */
export const createSupportThread = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const parsed = parseCreate(req.body);
    if (!parsed.value) { res.status(400).json({ success: false, message: parsed.error }); return; }
    const userId = req.user!.userId;
    const a = await account(userId);
    const replyEmail = replyAddress(a, parsed.value.replyEmail);
    const thread = await createThread(userId, { ...parsed.value, replyEmail });
    await emailTeam(String(thread._id), true, a);
    res.status(201).json({ success: true, thread: threadView(thread) });
  } catch (error) { next(error); }
};

/** POST /api/support/threads/:id/messages { body, replyEmail? } */
export const addSupportMessage = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const body = parseBody(b.body);
    if (!body.value) { res.status(400).json({ success: false, message: body.error }); return; }
    const userId = req.user!.userId;
    const before = await getOwnThread(userId, req.params.id);
    if (!before) { res.status(404).json({ success: false, message: 'Conversation not found' }); return; }
    const a = await account(userId);
    const typed = before.replyEmail ? undefined : realEmail(b.replyEmail);
    const result = await appendPersonMessage(userId, req.params.id, body.value, typed ? replyAddress(a, typed) : undefined);
    if ('refused' in result) {
      const tooMany = result.refused === 'too-many';
      res.status(tooMany ? 409 : 404).json({ success: false, message: tooMany ? 'This conversation is full. Start a new one.' : 'Conversation not found' });
      return;
    }
    await emailTeam(req.params.id, before.status === 'closed', a, before.teamNotifiedAt);
    res.json({ success: true, thread: threadView(result.thread) });
  } catch (error) { next(error); }
};

/** GET /api/support/threads/:id (their own only; anyone else's is "not found"). */
export const getSupportThread = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const thread = await getOwnThread(req.user!.userId, req.params.id);
    if (!thread) { res.status(404).json({ success: false, message: 'Conversation not found' }); return; }
    res.json({ success: true, thread: threadView(thread) });
  } catch (error) { next(error); }
};

function keyMatches(given: unknown): boolean {
  if (!env.SUPPORT_REPLY_KEY || typeof given !== 'string') return false;
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(env.SUPPORT_REPLY_KEY).digest();
  return crypto.timingSafeEqual(a, b);
}

/** The team's routes: off (404) without SUPPORT_REPLY_KEY, refused without the right X-Support-Key. */
export const requireSupportKey = (req: Request, res: Response, next: NextFunction): void => {
  if (!env.SUPPORT_REPLY_KEY) { res.status(404).json({ success: false, message: 'Not found' }); return; }
  if (!keyMatches(req.get('x-support-key'))) { res.status(403).json({ success: false, message: 'Forbidden' }); return; }
  next();
};

/** GET /api/support/internal/threads/:id: the whole thread for the team. */
export const teamGetThread = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const thread = await findThreadForTeam(req.params.id);
    if (!thread) { res.status(404).json({ success: false, message: 'Conversation not found' }); return; }
    res.json({ success: true, thread: { ...threadView(thread), userId: String(thread.userId), role: thread.role } });
  } catch (error) { next(error); }
};

/** POST /api/support/internal/threads/:id/replies { body, close? }: stored, then live to their tabs and emailed. */
export const teamReply = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const body = parseBody(b.body);
    if (!body.value) { res.status(400).json({ success: false, message: body.error }); return; }
    const thread = await addTeamReply(req.params.id, body.value, b.close === true);
    if (!thread) { res.status(404).json({ success: false, message: 'Conversation not found' }); return; }
    await deliverTeamReply(thread);
    res.json({ success: true, thread: threadView(thread) });
  } catch (error) { next(error); }
};
