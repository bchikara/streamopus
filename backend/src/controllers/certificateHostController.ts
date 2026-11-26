import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Session, { ISession } from '../models/Session';
import Webinar, { IWebinar } from '../models/Webinar';
import Registrant from '../models/Registrant';
import Certificate from '../models/Certificate';
import { emailCertificate, issueDueCertificates, issueOne, pdfFileName, renderPdf } from '../services/certificateService';
import { attendanceRows, ruleOf } from '../services/certificateHost';
import { attendanceCsv } from '../services/certificateCsv';
import { brandOf, hostNameOf, slotOf } from '../services/webinarService';
import { sanitizeDesign, type CertificateDesign } from '../utils/certificateRules';
import { logger } from '../utils/logger';

/**
 * The host's certificates (owner of the session only): the design and rule,
 * the attendance list, a preview PDF of unsaved changes, issue now, resend,
 * revoke or restore, each PDF, and the attendance CSV.
 */

async function own(req: Request): Promise<{ session: ISession; w: IWebinar } | null> {
  const id = String(req.params.sessionId ?? '');
  if (!mongoose.Types.ObjectId.isValid(id) || !req.user?.userId) return null;
  const session = await Session.findOne({ _id: id, userId: req.user.userId });
  const w = session ? await Webinar.findOne({ sessionId: session._id }) : null;
  return session && w ? { session, w } : null;
}

const notFound = (res: Response) => res.status(404).json({ success: false, message: 'Turn on registration for this booking first.' });
const fail = (res: Response, what: string, e: unknown) => {
  logger.error(what, e as Error);
  res.status(500).json({ success: false, message: 'Something went wrong. Try again.' });
};

const designOf = (w: IWebinar): CertificateDesign => {
  const c = w.certificate;
  return {
    enabled: c.enabled, minMinutes: c.minMinutes ?? null, replayCounts: c.replayCounts, title: c.title, body: c.body, signName: c.signName,
    signTitle: c.signTitle, signImage: c.signImage, layout: c.layout, paper: c.paper, autoSend: c.autoSend,
  };
};

/** GET /api/webinars/session/:sessionId/certificates */
export const getCertificates = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await own(req);
    if (!o) { notFound(res); return; }
    res.json({ success: true, design: designOf(o.w), rule: ruleOf(o.w, o.session), brand: await brandOf(o.w, o.session), host: await hostNameOf(o.w.userId), rows: await attendanceRows(o.w, o.session) });
  } catch (e) { fail(res, 'Certificates read failed', e); }
};

/** PUT /api/webinars/session/:sessionId/certificates/design */
export const putDesign = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await own(req);
    if (!o) { notFound(res); return; }
    const next = sanitizeDesign(req.body, designOf(o.w));
    if (typeof next === 'string') { res.status(400).json({ success: false, message: next }); return; }
    const w = await Webinar.findOneAndUpdate({ _id: o.w._id }, { $set: { certificate: next } }, { new: true });
    if (!w) { notFound(res); return; }
    res.json({ success: true, design: designOf(w), rule: ruleOf(w, o.session) });
  } catch (e) { fail(res, 'Certificate design save failed', e); }
};

function sendPdf(res: Response, pdf: Buffer, name: string, inline: boolean): void {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${name.replace(/[^\w .-]/g, '_')}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(pdf);
}

/** POST /api/webinars/session/:sessionId/certificates/preview — a sample PDF of the design in the body (unsaved changes). */
export const postPreview = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await own(req);
    if (!o) { notFound(res); return; }
    const design = sanitizeDesign(req.body, designOf(o.w));
    if (typeof design === 'string') { res.status(400).json({ success: false, message: design }); return; }
    const sample = { code: 'CUE-SAMP-LE00-0000', name: 'Alex Sample', event: o.session.name, issuer: await hostNameOf(o.w.userId), eventAt: slotOf(o.session).start, minutes: 52 };
    sendPdf(res, await renderPdf(sample, o.w, o.session, design), 'Certificate preview.pdf', true);
  } catch (e) { fail(res, 'Certificate preview failed', e); }
};

/** POST /api/webinars/session/:sessionId/certificates/issue — issue now to everyone who attended and has none. */
export const postIssue = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await own(req);
    if (!o) { notFound(res); return; }
    if (!o.w.certificate.enabled) { res.status(409).json({ success: false, message: 'Turn on certificates first.' }); return; }
    const issued = await issueDueCertificates(o.w, o.session, Date.now(), true);
    res.json({ success: true, issued, rows: await attendanceRows(o.w, o.session) });
  } catch (e) { fail(res, 'Certificates issue failed', e); }
};

async function ownCert(req: Request, o: { w: IWebinar }) {
  const id = String(req.params.certId ?? '');
  return mongoose.Types.ObjectId.isValid(id) ? Certificate.findOne({ _id: id, webinarId: o.w._id }) : null;
}

/** POST /api/webinars/session/:sessionId/certificates/:certId/resend */
export const postResend = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await own(req);
    const c = o ? await ownCert(req, o) : null;
    if (!o || !c) { notFound(res); return; }
    const r = c.registrantId ? await Registrant.findById(c.registrantId) : null;
    if (!r) { res.status(409).json({ success: false, message: 'This registrant was deleted, so there is no address to send to.' }); return; }
    if (c.revokedAt) { res.status(409).json({ success: false, message: 'Restore the certificate before sending it.' }); return; }
    if (r.unsubscribedAt) { res.status(409).json({ success: false, message: `${r.name} turned off emails for this event.` }); return; }
    await emailCertificate(c, o.w, o.session, r);
    res.json({ success: true });
  } catch (e) { fail(res, 'Certificate resend failed', e); }
};

/** POST /api/webinars/session/:sessionId/certificates/:certId/revoke { revoked: boolean } */
export const postRevoke = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await own(req);
    const c = o ? await ownCert(req, o) : null;
    if (!o || !c) { notFound(res); return; }
    const revoked = (req.body as { revoked?: unknown })?.revoked !== false;
    await Certificate.updateOne({ _id: c._id }, revoked ? { $set: { revokedAt: new Date() } } : { $unset: { revokedAt: 1 } });
    res.json({ success: true, revoked });
  } catch (e) { fail(res, 'Certificate revoke failed', e); }
};

/** POST /api/webinars/session/:sessionId/certificates/registrant/:registrantId — issue one by hand (attended only). */
export const postIssueOne = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await own(req);
    if (!o || !mongoose.Types.ObjectId.isValid(String(req.params.registrantId))) { notFound(res); return; }
    const c = await issueOne(o.w, o.session, req.params.registrantId);
    if (!c) { res.status(409).json({ success: false, message: 'They have not watched long enough yet, or already have one.' }); return; }
    res.status(201).json({ success: true, code: c.code });
  } catch (e) { fail(res, 'Certificate issue failed', e); }
};

/** GET /api/webinars/session/:sessionId/certificates/:certId/pdf */
export const getHostPdf = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await own(req);
    const c = o ? await ownCert(req, o) : null;
    if (!o || !c) { notFound(res); return; }
    sendPdf(res, await renderPdf(c, o.w, o.session), pdfFileName(c), false);
  } catch (e) { fail(res, 'Certificate download failed', e); }
};

/** GET /api/webinars/session/:sessionId/attendance.csv */
export const getAttendanceCsv = async (req: Request, res: Response): Promise<void> => {
  try {
    const o = await own(req);
    if (!o) { notFound(res); return; }
    const csv = attendanceCsv(await attendanceRows(o.w, o.session));
    const file = `${o.session.name.replace(/[^\w -]+/g, '').trim().slice(0, 60) || 'attendance'} attendance.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${file}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(`﻿${csv}`);
  } catch (e) { fail(res, 'Attendance export failed', e); }
};
