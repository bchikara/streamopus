import type { Request, Response } from 'express';
import { logger } from '../utils/logger';
import { checkStaffNote, isReportAction } from '../utils/trustRules';
import { actOnReport, isQueueView, listReports, reportDetail, restoreReported } from '../services/trust/reports';
import { actionNotice, listCases, rejectNotice, restoreAfterCounter, strikesOf, upholdNotice, type CaseResult } from '../services/trust/dmca';
import { DmcaCase } from '../models/DmcaCase';
import { staffAudit } from '../services/trust/audit';

/**
 * The trust queue (/api/admin/reports and /api/admin/dmca, staff only,
 * routes/adminRoutes.ts): reports from the Report link and DMCA notices.
 * Actions take a note (the audit line says why); the services write the
 * audit line before acting.
 */

const staffOf = (req: Request): string => req.user!.userId;
const bodyOf = (req: Request): Record<string, unknown> => (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;

function fail(res: Response, what: string, error: unknown): void {
  logger.error(what, error as Error);
  res.status(500).json({ success: false, message: 'Something went wrong. Nothing was changed.' });
}

/** GET /api/admin/reports?view=open|handled|all */
export const getReports = async (req: Request, res: Response): Promise<void> => {
  try {
    const view = isQueueView(req.query.view) ? req.query.view : 'open';
    res.json({ success: true, ...(await listReports(view)) });
  } catch (e) { fail(res, 'Report queue failed', e); }
};

/** GET /api/admin/reports/:id */
export const getReport = async (req: Request, res: Response): Promise<void> => {
  try {
    const r = await reportDetail(String(req.params.id));
    if (!r) { res.status(404).json({ success: false, message: 'Report not found' }); return; }
    await staffAudit({ actorId: staffOf(req), action: 'report.open', userId: r.owner?.id ?? null, ref: { kind: 'report', id: r.id } });
    res.json({ success: true, report: r });
  } catch (e) { fail(res, 'Report read failed', e); }
};

/** POST /api/admin/reports/:id/action {action: dismiss|takedown|warn|suspend, note} */
export const postReportAction = async (req: Request, res: Response): Promise<void> => {
  try {
    const b = bodyOf(req);
    if (!isReportAction(b.action)) { res.status(400).json({ success: false, message: 'Pick dismiss, take down, warn or suspend.' }); return; }
    const note = checkStaffNote(b.action, b.note);
    if (!note.ok) { res.status(400).json({ success: false, field: note.field, message: note.message }); return; }
    const done = await actOnReport(String(req.params.id), b.action, staffOf(req), note.value);
    if (!done.ok) { res.status(done.status).json({ success: false, message: done.message }); return; }
    res.json({ success: true, report: done.row });
  } catch (e) { fail(res, 'Report action failed', e); }
};

/** POST /api/admin/reports/:id/restore {note} */
export const postReportRestore = async (req: Request, res: Response): Promise<void> => {
  try {
    const note = checkStaffNote('restore', bodyOf(req).note);
    if (!note.ok) { res.status(400).json({ success: false, field: note.field, message: note.message }); return; }
    const done = await restoreReported(String(req.params.id), staffOf(req), note.value);
    if (!done.ok) { res.status(done.status).json({ success: false, message: done.message }); return; }
    res.json({ success: true, report: done.row });
  } catch (e) { fail(res, 'Report restore failed', e); }
};

type CaseLean = Extract<CaseResult, { ok: true }>['case'];

/** A notice as the queue shows it: the complainant's details are for staff, the counter's too. */
function caseView(c: CaseLean) {
  return {
    id: String(c._id), status: c.status, complainant: c.complainant, work: c.work, urls: c.urls,
    targets: c.targets.map((t) => ({ kind: t.kind, id: t.id ? String(t.id) : null, label: t.label, url: t.url ?? null, ownerId: t.ownerId ? String(t.ownerId) : null })),
    ownerId: c.ownerId ? String(c.ownerId) : null, strike: c.strike, counter: c.counter ?? null,
    restoreAfter: c.restoreAfter?.toISOString() ?? null, note: c.note ?? '', createdAt: c.createdAt.toISOString(),
  };
}

/** GET /api/admin/dmca?view=open|closed|all */
export const getCases = async (req: Request, res: Response): Promise<void> => {
  try {
    const v = req.query.view;
    const view = v === 'closed' || v === 'all' ? v : 'open';
    res.json({ success: true, cases: (await listCases(view)).map(caseView) });
  } catch (e) { fail(res, 'DMCA queue failed', e); }
};

/** GET /api/admin/dmca/:id */
export const getCase = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const c = /^[a-f0-9]{24}$/i.test(id) ? await DmcaCase.findById(id).lean<CaseLean>() : null;
    if (!c) { res.status(404).json({ success: false, message: 'Notice not found' }); return; }
    await staffAudit({ actorId: staffOf(req), action: 'dmca.open', userId: c.ownerId ?? null, ref: { kind: 'dmca', id } });
    res.json({ success: true, case: caseView(c), strikes: await strikesOf(c.ownerId) });
  } catch (e) { fail(res, 'DMCA read failed', e); }
};

const STEPS = { takedown: actionNotice, reject: rejectNotice, restore: restoreAfterCounter, uphold: upholdNotice } as const;
type Step = keyof typeof STEPS;
const isStep = (v: unknown): v is Step => typeof v === 'string' && Object.prototype.hasOwnProperty.call(STEPS, v);

/** POST /api/admin/dmca/:id/:step {note}: takedown, reject, restore (after the counter-notice wait) or uphold. */
export const postCaseStep = async (req: Request, res: Response): Promise<void> => {
  try {
    const step = req.params.step;
    if (!isStep(step)) { res.status(404).json({ success: false, message: 'Not found' }); return; }
    const note = checkStaffNote(step, bodyOf(req).note);
    if (!note.ok) { res.status(400).json({ success: false, field: note.field, message: note.message }); return; }
    const done = await STEPS[step](String(req.params.id), staffOf(req), note.value);
    if (!done.ok) { res.status(done.status).json({ success: false, message: done.message }); return; }
    res.json({ success: true, case: caseView(done.case) });
  } catch (e) { fail(res, 'DMCA step failed', e); }
};
