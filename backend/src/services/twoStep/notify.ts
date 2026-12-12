import mongoose from 'mongoose';
import User from '../../models/User';
import { sendEmail } from '../emailService';
import { appUrl } from '../email/links';
import { newSignInMail, twoStepChangedMail, type NewSignInData, type TwoStepChange } from '../email/templates/security';
import { logger } from '../../utils/logger';
import { auditForUser } from '../audit/auditLog';
import type { ActivityAction } from '../../utils/activityRules';

/** Security emails about sign-in (catalog kinds new_sign_in, two_step_changed). Never fail the request that sent them. */

export const SECURITY_LINK = () => appUrl('/dashboard/settings?s=security');

async function recipient(userId: string): Promise<{ email: string; name: string } | null> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return null;
  const u = await User.findById(userId).select('email name provider').lean<{ email?: string; name?: string; provider?: string }>();
  if (!u?.email || u.provider === 'guest') return null;
  return { email: u.email, name: u.name || 'there' };
}

/** The audit line for each change (adv-audit-logs), in every workspace the person is in. */
const AUDIT: Record<TwoStepChange, [ActivityAction, string]> = {
  on: ['two_step.enabled', 'Turned on two-step sign-in'],
  off: ['two_step.disabled', 'Turned off two-step sign-in'],
  'ask-off': ['two_step.disabled', 'Stopped asking for a code after Google or GitHub'],
  'recovery-used': ['two_step.recovery_codes', 'Signed in with a recovery code'],
  'recovery-new': ['two_step.recovery_codes', 'Made new recovery codes'],
  'reset-by-staff': ['two_step.reset', 'Two-step sign-in reset by Cue support'],
};

export async function sendTwoStepChanged(userId: string, change: TwoStepChange, recoveryLeft?: number): Promise<void> {
  const [action, words] = AUDIT[change];
  auditForUser(userId, action, words, change === 'reset-by-staff' ? { actorId: null, actorName: 'Cue support' } : undefined);
  try {
    const to = await recipient(userId);
    if (!to) return;
    await sendEmail({ kind: 'two_step_changed', to: to.email, ...twoStepChangedMail({ name: to.name, change, recoveryLeft, securityLink: SECURITY_LINK() }) });
  } catch (error) {
    logger.warn('Two-step email failed', { change, error: (error as Error).message });
  }
}

export async function sendNewSignIn(userId: string, data: Omit<NewSignInData, 'name' | 'securityLink'>): Promise<void> {
  try {
    const to = await recipient(userId);
    if (!to) return;
    await sendEmail({ kind: 'new_sign_in', to: to.email, ...newSignInMail({ ...data, name: to.name, securityLink: SECURITY_LINK() }) });
  } catch (error) {
    logger.warn('New sign-in email failed', { error: (error as Error).message });
  }
}
