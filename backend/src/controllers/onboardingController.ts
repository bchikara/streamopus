import { Request, Response } from 'express';
import User from '../models/User';
import { storeActivation } from '../services/onboarding/activation';
import { loadFacts } from '../services/onboarding/onboardingFacts';
import { missingActivation, parsePatch, patchUpdate, shouldAsk } from '../services/onboarding/onboardingRules';
import { logger } from '../utils/logger';
import { viewingAs } from '../startup/readOnlyGuard';

/**
 * First-run onboarding: the two start questions, the Getting started
 * checklist state, and the facts it ticks from. Every answer can be changed
 * later in Settings.
 */

const me = (req: Request): string => String(req.user?.userId);

type UserRow = { onboarding?: { startedAt?: Date; making?: string; company?: string; answeredAt?: Date; skippedAt?: Date; checklistDismissedAt?: Date }; activation?: Record<string, Date | undefined> };

async function state(userId: string) {
  const user = await User.findById(userId).select('onboarding activation').lean<UserRow>();
  if (!user) return null;
  const { facts, seen } = await loadFacts(userId);
  const missing = missingActivation(user.activation, seen);
  // Staff viewing as the person see the ticks without storing them; the person's own next load stores them.
  if (Object.keys(missing).length && !viewingAs()) await storeActivation(userId, missing);
  const o = user.onboarding ?? {};
  return {
    ask: shouldAsk(o),
    newAccount: Boolean(o.startedAt),
    answers: o.making && o.company ? { making: o.making, company: o.company } : null,
    skipped: Boolean(o.skippedAt),
    checklistDismissed: Boolean(o.checklistDismissedAt),
    facts,
    activation: { ...user.activation, ...missing },
  };
}

/** GET /api/onboarding: answers, checklist state and what the account has done. */
export const getOnboarding = async (req: Request, res: Response): Promise<void> => {
  try {
    const onboarding = await state(me(req));
    if (!onboarding) { res.status(404).json({ success: false, message: 'Account not found' }); return; }
    res.json({ success: true, onboarding });
  } catch (error) {
    logger.error('Load onboarding failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load your getting started list' });
  }
};

/** PATCH /api/onboarding { making?, company?, skip?, dismissChecklist?, showChecklist? }. */
export const updateOnboarding = async (req: Request, res: Response): Promise<void> => {
  try {
    const parsed = parsePatch(req.body);
    if (!parsed.value) { res.status(400).json({ success: false, message: parsed.error }); return; }
    const { $set, $unset } = patchUpdate(parsed.value, new Date());
    await User.updateOne({ _id: me(req) }, { ...(Object.keys($set).length ? { $set } : {}), ...(Object.keys($unset).length ? { $unset } : {}) });
    const onboarding = await state(me(req));
    if (!onboarding) { res.status(404).json({ success: false, message: 'Account not found' }); return; }
    res.json({ success: true, onboarding });
  } catch (error) {
    logger.error('Save onboarding failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not save that' });
  }
};
