import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';
import { asInboxView, replyPromise } from '../services/support/staffRules';
import { parseBody } from '../services/support/supportRules';
import { addTeamReply } from '../services/support/supportThreads';
import { deliverTeamReply } from '../services/support/supportDelivery';
import { addNote, assign, inboxStats, listInbox, setStatus, staffPeople, staffThread } from '../services/support/supportInbox';
import { audit, auditOf } from '../services/support/supportAudit';
import { isStaff, staffSet, staffInboxOn } from '../services/support/supportStaff';
import { helpdeskOn } from '../services/support/helpdesk';
import { activeNotice, postNotice, resolveNotice } from '../services/support/statusNotices';
import { parseNotice } from '../services/support/statusRules';
import { forgetStatusCache } from './statusController';

/**
 * The staff inbox (frontend app/support/inbox). Every route sits behind
 * protect + requireSupportStaff (services/support/supportStaff.ts): only user
 * ids in SUPPORT_STAFF_IDS (or ADMIN_USER_ID), 404 when nobody is listed.
 * Opening a thread and every change is written to the support audit log
 * before the answer goes out.
 */

const notFound = (res: Response): void => { res.status(404).json({ success: false, message: 'Conversation not found' }); };
const me = (req: Request): string => req.user!.userId;

/** GET /api/support/staff/me: is the caller staff (the app shows the Inbox link only then). Behind protect only. */
export const staffMe = (req: Request, res: Response): void => {
  res.json({ success: true, staff: staffInboxOn() && isStaff(req.user?.userId) });
};

/** GET /api/support/staff/threads?view=waiting|mine|unassigned|answered|closed|all */
export const staffList = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const view = asInboxView(req.query.view);
    const [{ rows, counts }, team, notice, summary] = await Promise.all([listInbox(view, me(req), env.SUPPORT_REPLY_HOURS), staffPeople(staffSet()), activeNotice(), inboxStats(env.SUPPORT_REPLY_HOURS)]);
    res.json({
      success: true, view, threads: rows, counts, team, me: me(req), notice, summary,
      replyHours: env.SUPPORT_REPLY_HOURS, replyPromise: replyPromise(env.SUPPORT_REPLY_HOURS),
      setup: { email: !!env.SUPPORT_EMAIL, inbound: !!(env.SUPPORT_INBOUND_ADDRESS && env.SUPPORT_INBOUND_SECRET), helpdesk: helpdeskOn() },
    });
  } catch (error) { next(error); }
};

/** GET /api/support/staff/threads/:id: the whole thread with notes, diagnostics and its audit lines. Audited as a view. */
export const staffGet = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const thread = await staffThread(req.params.id, env.SUPPORT_REPLY_HOURS);
    if (!thread) { notFound(res); return; }
    await audit(me(req), 'view', thread.id);
    res.json({ success: true, thread, audit: await auditOf(thread.id) });
  } catch (error) { next(error); }
};

/** POST /api/support/staff/threads/:id/replies { body, close? }: to the person (live + email). */
export const staffReply = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const body = parseBody(b.body);
    if (!body.value) { res.status(400).json({ success: false, message: body.error }); return; }
    const thread = await addTeamReply(req.params.id, body.value, b.close === true, me(req));
    if (!thread) { notFound(res); return; }
    await audit(me(req), 'reply', String(thread._id), b.close === true ? 'closed' : undefined);
    if (!thread.assigneeId) {
      await assign(String(thread._id), me(req));
      await audit(me(req), 'assign', String(thread._id), `assigned:${me(req)} (on reply)`);
    }
    await deliverTeamReply(thread);
    res.json({ success: true, thread: await staffThread(String(thread._id), env.SUPPORT_REPLY_HOURS) });
  } catch (error) { next(error); }
};

/** POST /api/support/staff/threads/:id/notes { body }: staff only, never sent or emailed. */
export const staffNote = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const body = parseBody((req.body as Record<string, unknown> | undefined)?.body);
    if (!body.value) { res.status(400).json({ success: false, message: body.error }); return; }
    if (!(await addNote(req.params.id, me(req), body.value))) { notFound(res); return; }
    await audit(me(req), 'note', req.params.id);
    res.json({ success: true, thread: await staffThread(req.params.id, env.SUPPORT_REPLY_HOURS) });
  } catch (error) { next(error); }
};

/** PATCH /api/support/staff/threads/:id { assigneeId?: string|null, status?: 'open'|'closed' } */
export const staffUpdate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const id = req.params.id;
    if ('assigneeId' in b) {
      const to = b.assigneeId;
      if (to !== null && (typeof to !== 'string' || !isStaff(to))) { res.status(400).json({ success: false, message: 'Pick someone on the support team' }); return; }
      if (!(await assign(id, to))) { notFound(res); return; }
      await audit(me(req), 'assign', id, to ? `assigned:${to}` : 'unassigned');
    }
    if ('status' in b) {
      if (b.status !== 'open' && b.status !== 'closed') { res.status(400).json({ success: false, message: 'Status is open or closed' }); return; }
      if (!(await setStatus(id, b.status))) { notFound(res); return; }
      await audit(me(req), 'status', id, b.status);
    }
    const thread = await staffThread(id, env.SUPPORT_REPLY_HOURS);
    if (!thread) { notFound(res); return; }
    res.json({ success: true, thread });
  } catch (error) { next(error); }
};

/** POST /api/support/staff/notice { level, body }: posts the status notice (resolves the one before). */
export const staffPostNotice = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const parsed = parseNotice(req.body);
    if (!parsed.level || !parsed.body) { res.status(400).json({ success: false, message: parsed.error }); return; }
    const notice = await postNotice(parsed.level, parsed.body, me(req));
    forgetStatusCache();
    await audit(me(req), 'notice', null, parsed.level);
    res.status(201).json({ success: true, notice });
  } catch (error) { next(error); }
};

/** DELETE /api/support/staff/notice: marks the active notice resolved (it stays in the history 90 days). */
export const staffResolveNotice = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const resolved = await resolveNotice();
    forgetStatusCache();
    if (resolved) await audit(me(req), 'notice', null, 'resolved');
    res.json({ success: true, resolved });
  } catch (error) { next(error); }
};
