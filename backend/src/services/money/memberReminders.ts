import Membership from '../../models/Membership';
import { paymentsConfig } from '../../config/payments';
import { memberReminderDue } from '../../utils/payments/memberRules';
import { RENEWAL_LEAD_DAYS } from '../lifecycle/lifecycleRules';
import { sendOnce, tally, type PassResult } from '../lifecycle/send';
import { logger } from '../../utils/logger';
import { sendMemberMail } from './memberState';

/**
 * Renewal reminders for creators' members, by the honest-billing rules Cue
 * uses for its own plans (services/billing/renewalReminders.ts): 3 days
 * before every monthly renewal, the amount ("plus any tax", since tax is the
 * creator's to set), the date and the one-click cancel link; none for a
 * membership set to end. Once per membership and period end
 * (services/lifecycle/send.ts claims it). Runs on the hourly lifecycle tick.
 */

const DAY = 86_400_000;

export async function memberReminderPass(now = new Date()): Promise<PassResult> {
  const r: PassResult = { sent: 0, failed: 0 };
  if (!(await paymentsConfig()).configured) return r;
  const horizon = new Date(now.getTime() + RENEWAL_LEAD_DAYS.month * DAY);
  const rows = await Membership.find({ status: 'active', cancelAtPeriodEnd: false, currentPeriodEnd: { $gt: now, $lte: horizon } }).limit(1000);
  for (const m of rows) {
    if (!memberReminderDue(m, now) || !m.currentPeriodEnd) continue;
    const o = await sendOnce(String(m._id), 'member_renewal', m.currentPeriodEnd.toISOString(), () => sendMemberMail(m, 'renewal', { estimate: true }));
    tally(r, o);
  }
  if (r.sent || r.failed) logger.info('Member renewal reminders', { ...r });
  return r;
}
