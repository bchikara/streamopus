import type { Request, Response } from 'express';
import { auditInCurrent } from '../services/audit/auditLog';
import mongoose from 'mongoose';
import { logger } from '../utils/logger';
import { getLlm } from '../services/llm';
import { fetchHttp } from '../services/social/accounts';
import { socialConfig } from '../services/social/config';
import { platformStatuses } from '../services/engage/platforms';
import { accountViews, commentFor, inboxScope, InboxError, listComments, listLog, updateSettings, viewsOf } from '../services/engage/inbox';
import { escalateComment, hideComment, redraft, reopenComment, resolveComment, saveDraft, unhideComment } from '../services/engage/actions';
import { sendReply } from '../services/engage/send';
import { readGroup, sendMany } from '../services/engage/sendMany';
import { checkNow, engageBudget } from '../services/engage/engine';
import { utcDay } from '../services/engage/autopilot';
import { SocialAccount } from '../models/SocialAccount';

/**
 * The Engager over REST (services/engage/): the comment inbox, drafts,
 * sending (once only), hiding, flagging, per-account autopilot and the log
 * of what was sent. Editors and up of the current workspace.
 */

const userIdOf = (req: Request): string => String(req.user?.userId);
const sendDeps = () => ({ http: fetchHttp, budget: engageBudget() });

function fail(res: Response, error: unknown, what: string): void {
  if (error instanceof InboxError) { res.status(error.status).json({ success: false, code: error.code || undefined, message: error.message }); return; }
  logger.error(`Engager: ${what} failed`, error as Error);
  res.status(500).json({ success: false, message: `Could not ${what}. Try again.` });
}

/** GET /api/engage/status: which platforms work, the workspace's accounts and their settings, today's comment quota. */
export const getStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const { workspaceId } = await inboxScope(userIdOf(req));
    const [accounts, quota] = await Promise.all([accountViews(workspaceId, utcDay(Date.now())), engageBudget().view()]);
    res.json({ success: true, platforms: platformStatuses(socialConfig()), accounts, quota });
  } catch (error) { fail(res, error, 'load the inbox'); }
};

export const getComments = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, ...(await listComments(userIdOf(req), req.query)) });
  } catch (error) { fail(res, error, 'load comments'); }
};

export const getComment = async (req: Request, res: Response): Promise<void> => {
  try {
    const [view] = await viewsOf([await commentFor(userIdOf(req), req.params.id)]);
    res.json({ success: true, comment: view });
  } catch (error) { fail(res, error, 'load the comment'); }
};

export const patchDraft = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, comment: await saveDraft(userIdOf(req), req.params.id, (req.body as { text?: unknown } | undefined)?.text) });
  } catch (error) { fail(res, error, 'save the draft'); }
};

export const postRedraft = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, ...(await redraft(userIdOf(req), req.params.id, getLlm())) });
  } catch (error) { fail(res, error, 'write a draft'); }
};

/** POST /api/engage/comments/:id/send {text}: the person's approval; sends exactly once. */
export const postSend = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = userIdOf(req);
    const c = await commentFor(userId, req.params.id);
    const r = await sendReply(String(c._id), (req.body as { text?: unknown } | undefined)?.text, { mode: 'person', userId }, sendDeps());
    if (!r.ok) {
      const status = r.code === 'invalid' ? 400 : r.code === 'not-found' ? 404 : r.code === 'busy' ? 409 : r.code === 'quota' ? 429 : r.code === 'gone' ? 409 : 502;
      res.status(status).json({ success: false, code: r.code, message: r.message });
      return;
    }
    const [view] = await viewsOf([r.comment]);
    res.json({ success: true, already: r.already, comment: view });
  } catch (error) { fail(res, error, 'send the reply'); }
};

/** POST /api/engage/replies/send {replies: [{commentId, text}]}: a group the person approved (Ask Cue's approval card), each sent once, in order. */
export const postSendMany = async (req: Request, res: Response): Promise<void> => {
  try {
    const items = readGroup(req.body);
    if (typeof items === 'string') { res.status(400).json({ success: false, code: 'invalid', message: items }); return; }
    await inboxScope(userIdOf(req));
    const out = await sendMany(userIdOf(req), items, sendDeps());
    res.status(out.status).json({ success: out.status < 300, message: out.message, results: out.results });
  } catch (error) { fail(res, error, 'send the replies'); }
};

export const postHide = async (req: Request, res: Response): Promise<void> => {
  try {
    const onPlatform = (req.body as { onPlatform?: unknown } | undefined)?.onPlatform === true;
    res.json({ success: true, comment: await hideComment(userIdOf(req), req.params.id, onPlatform, sendDeps()) });
  } catch (error) { fail(res, error, 'hide the comment'); }
};

type Act = (userId: string, id: unknown) => Promise<unknown>;
const simple = (act: Act, what: string) => async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, comment: await act(userIdOf(req), req.params.id) });
  } catch (error) { fail(res, error, what); }
};

export const postUnhide = simple(unhideComment, 'bring the comment back');
export const postEscalate = simple(escalateComment, 'flag the comment');
export const postResolve = simple(resolveComment, 'mark it done');
export const postReopen = simple(reopenComment, 'reopen it');

export const patchAccountSettings = async (req: Request, res: Response): Promise<void> => {
  try {
    await updateSettings(userIdOf(req), req.params.id, req.body);
    const on = (req.body as { autopilot?: { on?: unknown } } | null)?.autopilot?.on;
    if (typeof on === 'boolean') auditInCurrent(userIdOf(req), on ? 'autopilot.on' : 'autopilot.off', { kind: 'publishing', id: req.params.id, name: 'Engager on an account' }, 'Engager autopilot');
    const { workspaceId } = await inboxScope(userIdOf(req));
    res.json({ success: true, accounts: await accountViews(workspaceId, utcDay(Date.now())) });
  } catch (error) { fail(res, error, 'save the settings'); }
};

/** POST /api/engage/accounts/:id/check: poll now (at most once a minute per account). */
export const postCheckNow = async (req: Request, res: Response): Promise<void> => {
  try {
    const { workspaceId } = await inboxScope(userIdOf(req));
    const id = typeof req.params.id === 'string' && mongoose.Types.ObjectId.isValid(req.params.id) ? new mongoose.Types.ObjectId(req.params.id) : null;
    const acc = id ? await SocialAccount.exists({ _id: id, workspaceId }) : null;
    if (!id || !acc) throw new InboxError(404, 'That account is not connected.');
    const r = await checkNow(id);
    res.json({ success: true, checked: r !== null, added: r?.added ?? 0, autoSent: r?.autoSent ?? 0 });
  } catch (error) { fail(res, error, 'check for comments'); }
};

export const getLog = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, log: await listLog(userIdOf(req)) });
  } catch (error) { fail(res, error, 'load the log'); }
};
