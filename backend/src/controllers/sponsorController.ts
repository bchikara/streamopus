import type { Request, Response } from 'express';
import { createDeal, dealsOf, deleteDeal, showChoices, updateDeal } from '../services/money/sponsors';
import { logger } from '../utils/logger';

/** Sponsor deals over REST (/api/money/sponsors; mon-sponsorship). The signed-in creator's own deals only. */

const me = (req: Request): string => String(req.user?.userId);
const refuse = (res: Response, status: number, message: string) => res.status(status).json({ success: false, message });

const guard = (what: string, fn: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response): Promise<void> => {
  try { await fn(req, res); } catch (e) {
    logger.error(what, e as Error);
    res.status(500).json({ success: false, message: 'Something went wrong. Try again.' });
  }
};

/** GET /api/money/sponsors -> {deals, shows} */
export const getDeals = guard('Sponsor deals read failed', async (req, res) => {
  const [deals, shows] = await Promise.all([dealsOf(me(req)), showChoices(me(req))]);
  res.json({ success: true, deals, shows });
});

/** POST /api/money/sponsors */
export const postDeal = guard('Sponsor deal create failed', async (req, res) => {
  const out = await createDeal(me(req), req.body);
  if (!out.ok) { refuse(res, out.status, out.message); return; }
  res.status(201).json({ success: true, deal: out.value });
});

/** PATCH /api/money/sponsors/:id */
export const patchDeal = guard('Sponsor deal save failed', async (req, res) => {
  const out = await updateDeal(me(req), String(req.params.id), req.body);
  if (!out.ok) { refuse(res, out.status, out.message); return; }
  res.json({ success: true, deal: out.value });
});

/** DELETE /api/money/sponsors/:id */
export const removeDeal = guard('Sponsor deal delete failed', async (req, res) => {
  const out = await deleteDeal(me(req), String(req.params.id));
  if (!out.ok) { refuse(res, out.status, out.message); return; }
  res.json({ success: true });
});
