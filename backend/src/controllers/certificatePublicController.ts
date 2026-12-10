import { Request, Response } from 'express';
import Session from '../models/Session';
import Webinar from '../models/Webinar';
import Certificate from '../models/Certificate';
import { openByToken } from '../services/webinarWatch';
import { dateText, pdfFileName, recordBeat, renderPdf } from '../services/certificateService';
import { normalCode } from '../utils/certificateRules';
import { logger } from '../utils/logger';
import { holdOf, webinarHold } from '../services/trust/holds';

/**
 * The public side of certificates, no sign-in: the watch page's heartbeat
 * (credited on the server only), the verification page's lookup by code
 * (name, event, date, issuer; never an email), and the PDF by code.
 */

const fail = (res: Response, what: string, e: unknown) => {
  logger.error(what, e as Error);
  res.status(500).json({ success: false, message: 'Something went wrong. Try again in a minute.' });
};

/** POST /api/webinars/watch/:token/heartbeat { kind: 'live' | 'replay' } */
export const postHeartbeat = async (req: Request, res: Response): Promise<void> => {
  try {
    const kind = (req.body as { kind?: unknown })?.kind;
    if (kind !== 'live' && kind !== 'replay') { res.status(400).json({ success: false, message: 'Unknown kind.' }); return; }
    const o = await openByToken(req.params.token);
    if (!o) { res.status(404).json({ success: false, message: 'This watch link does not work.' }); return; }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, ...(await recordBeat(o, kind)) });
  } catch (e) { fail(res, 'Watch heartbeat failed', e); }
};

async function byCode(raw: unknown) {
  const code = normalCode(raw);
  return code ? Certificate.findOne({ code }) : null;
}

/** GET /api/webinars/certificates/:code */
export const getVerify = async (req: Request, res: Response): Promise<void> => {
  try {
    const c = await byCode(req.params.code);
    if (!c) { res.status(404).json({ success: false, message: 'No certificate has this code. Check it against the PDF.' }); return; }
    const hold = await webinarHold(c.webinarId);
    if (hold) { res.status(hold.status).json({ success: false, code: 'removed', message: hold.message }); return; }
    const session = await Session.findById(c.sessionId).select('timezone').lean<{ timezone?: string }>();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      success: true,
      certificate: {
        code: c.code, name: c.name, event: c.event, issuer: c.issuer, date: dateText(c.eventAt, session?.timezone || 'UTC'),
        minutes: c.minutes, issuedAt: c.issuedAt, revoked: Boolean(c.revokedAt),
      },
    });
  } catch (e) { fail(res, 'Certificate verify failed', e); }
};

/** GET /api/webinars/certificates/:code/pdf — 410 once revoked. */
export const getPublicPdf = async (req: Request, res: Response): Promise<void> => {
  try {
    const c = await byCode(req.params.code);
    const [w, session] = c ? await Promise.all([Webinar.findById(c.webinarId), Session.findById(c.sessionId)]) : [null, null];
    if (!c || !w || !session) { res.status(404).json({ success: false, message: 'No certificate has this code.' }); return; }
    const hold = await holdOf({ ownerId: w.userId, takedown: w.takedown });
    if (hold) { res.status(hold.status).json({ success: false, code: 'removed', message: hold.message }); return; }
    if (c.revokedAt) { res.status(410).json({ success: false, message: 'This certificate was revoked by the host.' }); return; }
    const pdf = await renderPdf(c, w, session);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${pdfFileName(c).replace(/[^\w .-]/g, '_')}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex');
    res.send(pdf);
  } catch (e) { fail(res, 'Certificate PDF failed', e); }
};
