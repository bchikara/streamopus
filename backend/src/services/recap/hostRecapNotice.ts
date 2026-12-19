import mongoose from 'mongoose';
import Session from '../../models/Session';
import User from '../../models/User';
import { notify } from '../notify';
import { logger } from '../../utils/logger';

/**
 * A producer ended the show while the host was away (sessionHandlers
 * end-session, after the host's grace period): the host never saw End, so
 * they never landed on the recap. One inbox line with the recap link, once
 * per session (dedupe key), also shown on Today (frontend
 * components/tape/home/RecapNotice.tsx). Never throws.
 */

export const recapLink = (sessionId: string): string => `/dashboard/recap/${encodeURIComponent(sessionId)}`;

export async function noticeHostOfRecap(sessionId: string, producerUserId: string | null): Promise<void> {
  try {
    if (!mongoose.Types.ObjectId.isValid(sessionId)) return;
    const session = await Session.findById(sessionId).select('userId name').lean<{ userId?: mongoose.Types.ObjectId; name?: string } | null>();
    if (!session?.userId || String(session.userId) === producerUserId) return;
    const producer = producerUserId && mongoose.Types.ObjectId.isValid(producerUserId)
      ? await User.findById(producerUserId).select('name').lean<{ name?: string } | null>()
      : null;
    const who = producer?.name?.trim() || 'Your producer';
    const show = session.name?.trim() || 'your show';
    await notify(String(session.userId), 'show_recap', {
      title: `${who} ended ${show}. See the recap`,
      body: 'Uploads, clips coming and the stream, in one place.',
      link: recapLink(sessionId),
      dedupeKey: `show_recap:${sessionId}`,
    });
  } catch (error) {
    logger.warn('Recap notice for the host failed', { sessionId, error: (error as Error).message });
  }
}
