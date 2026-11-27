import { sendEmail } from './emailService';
import { appUrl } from './email/links';
import type { EmailKind } from './email/catalog';
import type { RenderedEmail } from './email/layout';
import {
  accountExistsMail, emailChangeConfirmMail, emailChangedMail, emailChangeRequestedMail, emailChangeTakenMail,
  passwordChangedMail, passwordResetMail, signInMethodAddedMail, signInMethodRemovedMail, passwordAddedMail, verifyEmailMail,
} from './email/templates/account';
import { logger } from '../utils/logger';
import { signinPathWith } from '../utils/returnPath';

/**
 * Sending the account emails (templates in services/email/templates/account.ts).
 * Verify and reset are awaited and throw, so their controllers can log a
 * failure; the notices never fail the request that sent them (a lost email is
 * logged).
 */

async function deliver(kind: EmailKind, to: string, m: RenderedEmail): Promise<void> {
  try {
    await sendEmail({ kind, to, ...m });
  } catch (error) {
    logger.warn('Account email failed', { kind, error: (error as Error).message });
  }
}

export async function sendVerificationEmail(to: string, name: string, token: string): Promise<void> {
  await sendEmail({ kind: 'verify_email', to, ...verifyEmailMail({ name, link: appUrl(`/verify/${token}`) }) });
}

export async function sendPasswordResetEmail(to: string, name: string, token: string): Promise<void> {
  await sendEmail({ kind: 'password_reset', to, ...passwordResetMail({ name, link: appUrl(`/reset-password?token=${encodeURIComponent(token)}`) }) });
}

/** Sign-up with an address that already has an account: the HTTP answer is the same, this email says what to do. */
export function sendAccountExistsEmail(to: string, name: string, redirect?: string | null): Promise<void> {
  return deliver('account_exists', to, accountExistsMail({ name, signInLink: appUrl(signinPathWith(redirect)) }));
}

export function sendPasswordChangedEmail(to: string, name: string): Promise<void> {
  return deliver('password_changed', to, passwordChangedMail({ name, resetLink: appUrl('/forgot-password') }));
}

export function sendSignInMethodAddedEmail(to: string, name: string, provider: 'google' | 'github', hasPassword = true): Promise<void> {
  return deliver('sign_in_method_added', to, signInMethodAddedMail({ name, provider, resetLink: appUrl('/forgot-password'), hasPassword }));
}

export function sendSignInMethodRemovedEmail(to: string, name: string, provider: 'google' | 'github'): Promise<void> {
  return deliver('sign_in_method_removed', to, signInMethodRemovedMail({ name, provider }));
}

export function sendPasswordAddedEmail(to: string, name: string): Promise<void> {
  return deliver('password_added', to, passwordAddedMail({ name, resetLink: appUrl('/forgot-password') }));
}

export function sendEmailChangeConfirmEmail(to: string, name: string, token: string): Promise<void> {
  return deliver('email_change_confirm', to, emailChangeConfirmMail({ name, link: appUrl(`/email-change/${token}`) }));
}

/** The new address already has an account: say so to it, without telling the requester. */
export function sendEmailChangeTakenEmail(to: string): Promise<void> {
  return deliver('email_change_taken', to, emailChangeTakenMail());
}

export function sendEmailChangeRequestedEmail(to: string, name: string, newEmail: string): Promise<void> {
  return deliver('email_change_requested', to, emailChangeRequestedMail({ name, newEmail, resetLink: appUrl('/forgot-password') }));
}

export function sendEmailChangedEmail(to: string, name: string, newEmail: string): Promise<void> {
  return deliver('email_changed', to, emailChangedMail({ name, newEmail }));
}
