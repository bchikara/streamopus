import { Request, Response } from 'express';
import { findSessionRole } from '../services/sessionAccess';
import { sendSessionInvites } from '../services/sessionInvites';
import { logger } from '../utils/logger';

/**
 * POST /api/sessions/:id/invites { emails: string[], role: 'guest' | 'producer' }
 * The host or a producer emails invites for their session. The server builds
 * the join link, the email and the calendar event; the old endpoint that
 * mailed any link a browser sent is gone.
 */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX = 10;

export const sendInvites = async (req: Request, res: Response): Promise<void> => {
  try {
    const access = await findSessionRole(req.params.id, req.user?.userId ? String(req.user.userId) : undefined);
    if (!access || (access.role !== 'host' && access.role !== 'producer')) { res.status(404).json({ success: false, message: 'Session not found' }); return; }
    const { emails, role } = req.body as { emails?: unknown; role?: unknown };
    const list = Array.isArray(emails) ? Array.from(new Set(emails.filter((e): e is string => typeof e === 'string').map((e) => e.trim().toLowerCase()).filter(Boolean))) : [];
    if (!list.length) { res.status(400).json({ success: false, message: 'Add at least one email address.' }); return; }
    if (list.length > MAX) { res.status(400).json({ success: false, message: `Invite up to ${MAX} people at a time.` }); return; }
    const bad = list.find((e) => !EMAIL.test(e) || e.length > 200);
    if (bad) { res.status(400).json({ success: false, message: `${bad} is not an email address.` }); return; }
    const who = role === 'producer' ? 'producer' : 'guest';
    const result = await sendSessionInvites(access.session, list.map((email) => ({ email, role: who })));
    res.status(result.sent.length ? 200 : 502).json({ success: result.sent.length > 0, ...result, ...(result.sent.length ? {} : { message: 'Could not send the email. Copy the link instead and try again later.' }) });
  } catch (error) {
    logger.error('Send invites failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not send the invites.' });
  }
};
