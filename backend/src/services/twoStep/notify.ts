import mongoose from 'mongoose';
import User from '../../models/User';
import { sendEmail } from '../emailService';
import { appUrl } from '../email/links';
import { newSignInMail, twoStepChangedMail, type NewSignInData, type TwoStepChange } from '../email/templates/security';
import { logger } from '../../utils/logger';

/** Security emails about sign-in (catalog kinds new_sign_in, two_step_changed). Never fail the request that sent them. */

export const SECURITY_LINK = () => appUrl('/dashboard/settings?s=security');

async function recipient(userId: string): Promise<{ email: string; name: string } | null> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return null;
  const u = await User.findById(userId).select('email name provider').lean<{ email?: string; name?: string; provider?: string }>();
  if (!u?.email || u.provider === 'guest') return null;
  return { email: u.email, name: u.name || 'there' };
}

export async function sendTwoStepChanged(userId: string, change: TwoStepChange, recoveryLeft?: number): Promise<void> {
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
