import type { Request, Response } from 'express';
import { crmEnv } from '../config/crmEnv';
import { isCrmVendor } from '../utils/crmRules';
import { issueCode, resetCrmStub, setCrmFault, stubState, type CrmFault } from '../services/crm/stub/fakeCrm';

/**
 * TEST ONLY: the fake CRMs' sign-in page and test controls, mounted only when
 * CRM_STUB is on (config/crmEnv.ts never allows it in production; each
 * handler checks again). The sign-in page sends the browser straight back to
 * Cue's own callback with a one-time code, and only to an address ending in
 * /api/crm/oauth/<vendor>/callback on this API's own host.
 */

const off = (res: Response): boolean => { if (crmEnv.CRM_STUB) return false; res.status(404).end(); return true; };

/** GET /api/crm/stub/authorize/:vendor?redirect_uri&state */
export const stubAuthorize = (req: Request, res: Response): void => {
  if (off(res)) return;
  const vendor = req.params.vendor;
  const raw = typeof req.query.redirect_uri === 'string' ? req.query.redirect_uri : '';
  let back: URL | null = null;
  try { back = new URL(raw); } catch { back = null; }
  const own = back && back.host === req.get('host') && /^https?:$/.test(back.protocol) && back.pathname === `/api/crm/oauth/${String(vendor)}/callback`;
  if (!isCrmVendor(vendor) || !back || !own) { res.status(400).send('Bad redirect_uri'); return; }
  back.search = new URLSearchParams({ code: issueCode(vendor), state: typeof req.query.state === 'string' ? req.query.state : '' }).toString();
  res.redirect(302, back.toString());
};

/** GET /api/crm/stub/state: what each fake CRM received. */
export const stubStateRoute = (_req: Request, res: Response): void => {
  if (off(res)) return;
  res.json({ success: true, ...stubState() });
};

/** POST /api/crm/stub/fault {vendor, fault: none|transient|fatal|expired, count?} */
export const stubFault = (req: Request, res: Response): void => {
  if (off(res)) return;
  const b = (req.body ?? {}) as { vendor?: unknown; fault?: unknown; count?: unknown };
  const faults: CrmFault[] = ['none', 'transient', 'fatal', 'expired'];
  if (!isCrmVendor(b.vendor) || !faults.includes(b.fault as CrmFault)) { res.status(400).json({ success: false }); return; }
  setCrmFault(b.vendor, b.fault as CrmFault, typeof b.count === 'number' ? b.count : 2);
  res.json({ success: true });
};

/** POST /api/crm/stub/reset */
export const stubReset = (_req: Request, res: Response): void => {
  if (off(res)) return;
  resetCrmStub();
  res.json({ success: true });
};
