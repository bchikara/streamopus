import type { NextFunction, Request, Response } from 'express';
import { env } from '../../config/env';
import { isStaffId, replyAddressFor, staffIds } from './staffRules';

/**
 * Who may use the staff inbox: the user ids in SUPPORT_STAFF_IDS, plus
 * ADMIN_USER_ID. Checked on every request (env is read once at boot, so a
 * change needs a restart). With nobody listed the staff routes answer 404,
 * as if they did not exist.
 */

let cached: Set<string> | null = null;
export function staffSet(): Set<string> {
  if (!cached) cached = staffIds(env.SUPPORT_STAFF_IDS, env.ADMIN_USER_ID);
  return cached;
}

export const staffInboxOn = (): boolean => staffSet().size > 0;
export const isStaff = (userId: string | undefined): boolean => isStaffId(staffSet(), userId);

/** After protect: 404 when the inbox is off, 403 for anyone not on the list. */
export function requireSupportStaff(req: Request, res: Response, next: NextFunction): void {
  if (!staffInboxOn()) { res.status(404).json({ success: false, message: 'Not found' }); return; }
  if (!isStaff(req.user?.userId)) { res.status(403).json({ success: false, message: 'Only the Cue support team can open this' }); return; }
  next();
}

/** Where the person's emailed reply should go for this thread, when inbound mail is set up. */
export const inboundReplyTo = (threadId: string): string | undefined =>
  replyAddressFor(threadId, env.SUPPORT_INBOUND_ADDRESS, env.SUPPORT_INBOUND_SECRET);
