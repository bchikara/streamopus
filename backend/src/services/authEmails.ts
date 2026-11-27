import { esc } from './inviteEmail';
import { sendEmail } from './emailService';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { signinPathWith } from '../utils/returnPath';

/**
 * Account-security emails (docs/AUTH_FLOWS.md): someone signing up with an
 * address that already has an account, a changed password, a new way to sign
 * in, and the email-change pair (confirm the new address, tell the old one).
 * They never fail the request that sent them: a lost email is logged.
 */

interface Mail { subject: string; heading: string; lines: string[]; button?: { label: string; href: string } }

function render(m: Mail): { subject: string; html: string; text: string } {
  const body = m.lines.map((l) => `<p style="margin:10px 0 0;font-size:15px;color:#4A4E55">${esc(l)}</p>`).join('');
  const button = m.button
    ? `<tr><td style="padding:24px 28px 8px"><a href="${esc(m.button.href)}" style="display:inline-block;background:#C7F000;color:#000;text-decoration:none;font-weight:700;font-size:16px;padding:14px 26px;border:2px solid #000;border-radius:999px;box-shadow:0 4px 0 0 #000">${esc(m.button.label)}</a></td></tr>
<tr><td style="padding:8px 28px 0;font-size:13px;color:#4A4E55">Or open: <a href="${esc(m.button.href)}" style="color:#000">${esc(m.button.href)}</a></td></tr>`
    : '';
  const html = `<!doctype html><html><body style="margin:0;background:#F6F7F8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#000">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border:2px solid #000;border-radius:20px;box-shadow:0 4px 0 0 #000">
<tr><td style="padding:28px 28px 8px"><b style="font-size:20px">Cue</b></td></tr>
<tr><td style="padding:8px 28px 0"><h1 style="margin:6px 0 0;font-size:26px;line-height:1.2;font-weight:600">${esc(m.heading)}</h1>${body}</td></tr>
${button}
<tr><td style="padding:16px 28px 28px;font-size:13px;color:#4A4E55">If this was not you, reset your password or reply to this email.</td></tr>
</table></td></tr></table></body></html>`;
  const text = [m.heading, '', ...m.lines, ...(m.button ? ['', `${m.button.label}: ${m.button.href}`] : [])].join('\n');
  return { subject: m.subject, html, text };
}

async function deliver(to: string, m: Mail, kind: string): Promise<void> {
  try {
    await sendEmail({ to, ...render(m) });
  } catch (error) {
    logger.warn('Account email failed', { kind, error: (error as Error).message });
  }
}

const app = (path: string) => `${env.FRONTEND_URL}${path}`;

/** Sign-up with an address that already has an account: the HTTP answer is the same, this email says what to do. */
export function sendAccountExistsEmail(to: string, name: string, redirect?: string | null): Promise<void> {
  return deliver(to, {
    subject: 'You already have a Cue account',
    heading: 'You already have an account',
    lines: [`Hi ${name}, someone (probably you) tried to sign up to Cue with this address.`, 'You already have an account. Sign in, or reset your password if you forgot it.'],
    button: { label: 'Sign in', href: app(signinPathWith(redirect)) },
  }, 'account-exists');
}

export function sendPasswordChangedEmail(to: string, name: string): Promise<void> {
  return deliver(to, {
    subject: 'Your Cue password was changed',
    heading: 'Your password was changed',
    lines: [`Hi ${name}, the password for your Cue account was just changed, and every device was signed out.`],
    button: { label: 'Reset it again', href: app('/forgot-password') },
  }, 'password-changed');
}

const providerLabel = (p: 'google' | 'github') => (p === 'google' ? 'Google' : 'GitHub');

export function sendSignInMethodAddedEmail(to: string, name: string, provider: 'google' | 'github', hasPassword = true): Promise<void> {
  const label = providerLabel(provider);
  return deliver(to, {
    subject: `${label} sign-in added to your Cue account`,
    heading: `You can now sign in with ${label}`,
    lines: [
      `Hi ${name}, a ${label} account with this address was just used to sign in to Cue, so it is now linked to your account.`,
      hasPassword ? 'Your password still works. You can unlink it in Settings > Account.' : 'You can unlink it in Settings > Account.',
    ],
  }, 'method-added');
}

export function sendSignInMethodRemovedEmail(to: string, name: string, provider: 'google' | 'github'): Promise<void> {
  const label = providerLabel(provider);
  return deliver(to, {
    subject: `${label} sign-in removed from your Cue account`,
    heading: `${label} was unlinked`,
    lines: [`Hi ${name}, ${label} was just unlinked from your Cue account in Settings.`, `Signing in with a ${label} account that uses this address links it again, and we will tell you when that happens.`],
  }, 'method-removed');
}

export function sendPasswordAddedEmail(to: string, name: string): Promise<void> {
  return deliver(to, {
    subject: 'A password was added to your Cue account',
    heading: 'Your account now has a password',
    lines: [`Hi ${name}, a password was just added to your Cue account, so you can also sign in with your email and password.`],
    button: { label: 'Reset it', href: app('/forgot-password') },
  }, 'password-added');
}

export function sendEmailChangeConfirmEmail(to: string, name: string, token: string): Promise<void> {
  return deliver(to, {
    subject: 'Confirm your new Cue email',
    heading: 'Confirm your new email',
    lines: [`Hi ${name}, confirm that this is the new address for your Cue account. The link works for 1 hour.`],
    button: { label: 'Confirm new email', href: app(`/email-change/${token}`) },
  }, 'email-change-confirm');
}

/** The new address already has an account: say so to it, without telling the requester. */
export function sendEmailChangeTakenEmail(to: string): Promise<void> {
  return deliver(to, {
    subject: 'Someone tried to move a Cue account to this address',
    heading: 'This address already has an account',
    lines: ['Someone asked to move their Cue account to this address, but it already belongs to an account, so nothing changed.'],
  }, 'email-change-taken');
}

export function sendEmailChangeRequestedEmail(to: string, name: string, newEmail: string): Promise<void> {
  return deliver(to, {
    subject: 'Email change requested on your Cue account',
    heading: 'Email change requested',
    lines: [`Hi ${name}, someone signed in to your account asked to change its email to ${newEmail}.`, 'Nothing changes until the new address confirms. If this was not you, reset your password now.'],
    button: { label: 'Reset password', href: app('/forgot-password') },
  }, 'email-change-requested');
}

export function sendEmailChangedEmail(to: string, name: string, newEmail: string): Promise<void> {
  return deliver(to, {
    subject: 'Your Cue email was changed',
    heading: 'Your email was changed',
    lines: [`Hi ${name}, your Cue account now uses ${newEmail}. Every device was signed out.`, 'If this was not you, reply to this email right away.'],
  }, 'email-changed');
}
