import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { findSessionRole } from '../services/sessionAccess';
import { canInProject } from '../services/workspaceAccess';
import Session, { type ISession } from '../models/Session';
import { engagementSessions, sessionEngagement } from '../services/engagement/report';
import { logger } from '../utils/logger';

/**
 * The per-session engagement report (services/engagement/report.ts), REST
 * under /api/engagement:
 * - GET /sessions: the caller's hosted sessions that went on air (Publish > Live shows).
 * - GET /sessions/:id: the report. The host and producers of the session, and
 *   anyone who may view its show (the session page's audience). Anyone else,
 *   guests included, gets 404. Meetings have no report.
 */

const caller = (req: Request): string | undefined => (req.user?.userId ? String(req.user.userId) : undefined);

async function readable(id: string, userId: string | undefined): Promise<ISession | null> {
  if (!userId || !mongoose.Types.ObjectId.isValid(id)) return null;
  const access = await findSessionRole(id, userId);
  if (access && (access.role === 'host' || access.role === 'producer')) return access.session;
  const session = access?.session ?? await Session.findById(id);
  if (!session?.projectId) return null;
  return (await canInProject(userId, session.projectId, 'view')) ? session : null;
}

export const getSessionEngagement = async (req: Request, res: Response): Promise<void> => {
  try {
    const session = await readable(String(req.params.id), caller(req));
    if (!session || session.kind === 'meeting') { res.status(404).json({ success: false, message: 'Session not found' }); return; }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, report: await sessionEngagement(session) });
  } catch (error) {
    logger.error('Engagement report failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load the engagement report' });
  }
};

export const listEngagementSessions = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = caller(req);
    if (!userId) { res.status(401).json({ success: false, message: 'Sign in' }); return; }
    res.json({ success: true, sessions: await engagementSessions(userId) });
  } catch (error) {
    logger.error('Engagement list failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load your live shows' });
  }
};
