import type { Request, Response } from 'express';
import { logger } from '../utils/logger';
import { checkCounterNotice, checkDmcaNotice, checkReport } from '../utils/trustRules';
import { targetOfReport } from '../services/trust/targets';
import { createReport } from '../services/trust/reports';
import { counterNotice, fileNotice, ownerCase } from '../services/trust/dmca';
import { ipHashOf } from '../services/trust/audit';

/**
 * The public side of trust and safety (/api/trust): the Report link on every
 * public page, the DMCA notice form, and the owner's counter-notice. Rate
 * limited per connection (routes/trustRoutes.ts). Only the listed fields of a
 * body are read (utils/trustRules.ts), and a report never stores the page's
 * token: the target is worked out here and kept by ids.
 */

const fail = (res: Response, what: string) => (error: unknown) => {
  logger.error(what, error as Error);
  res.status(500).json({ success: false, message: 'Something went wrong. Try again in a minute.' });
};

/** POST /api/trust/reports {target, reason, details, email} */
export const postReport = async (req: Request, res: Response): Promise<void> => {
  try {
    const checked = checkReport(req.body);
    if (!checked.ok) { res.status(400).json({ success: false, field: checked.field, message: checked.message }); return; }
    const target = await targetOfReport(req.body);
    if (!target) { res.status(404).json({ success: false, message: 'We could not find that page. Check the link and try again.' }); return; }
    await createReport(checked.value, target, ipHashOf(req.ip), req.user?.userId ?? null);
    res.status(201).json({ success: true, message: 'Thanks for telling us. Our team will look at it.' });
  } catch (e) { fail(res, 'Report not saved')(e); }
};

/** POST /api/trust/dmca: a notice with every 17 USC 512(c)(3) element. */
export const postDmcaNotice = async (req: Request, res: Response): Promise<void> => {
  try {
    const checked = checkDmcaNotice(req.body);
    if (!checked.ok) { res.status(400).json({ success: false, field: checked.field, message: checked.message }); return; }
    const filed = await fileNotice(checked.value, ipHashOf(req.ip));
    res.status(201).json({ success: true, reference: filed.ids.join(', '), references: filed.ids, message: 'We received your notice. We will email you when it has been reviewed.' });
  } catch (e) { fail(res, 'DMCA notice not saved')(e); }
};

/** GET /api/trust/dmca/:id: the owner's view of a notice against their content; anyone else gets 404. */
export const getOwnerCase = async (req: Request, res: Response): Promise<void> => {
  try {
    const c = await ownerCase(String(req.params.id), req.user!.userId);
    if (!c) { res.status(404).json({ success: false, message: 'Notice not found' }); return; }
    res.json({ success: true, case: c });
  } catch (e) { fail(res, 'DMCA case read failed')(e); }
};

/** POST /api/trust/dmca/:id/counter: the owner's counter-notice (17 USC 512(g)(3)). */
export const postCounterNotice = async (req: Request, res: Response): Promise<void> => {
  try {
    const checked = checkCounterNotice(req.body);
    if (!checked.ok) { res.status(400).json({ success: false, field: checked.field, message: checked.message }); return; }
    const done = await counterNotice(String(req.params.id), req.user!.userId, checked.value);
    if (!done.ok) { res.status(done.status).json({ success: false, message: done.message }); return; }
    res.status(201).json({ success: true, restoreAfter: done.case.restoreAfter?.toISOString() ?? null, message: 'We sent your counter-notice to the person who complained.' });
  } catch (e) { fail(res, 'Counter-notice not saved')(e); }
};
