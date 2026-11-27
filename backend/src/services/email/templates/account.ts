import { renderEmail, type EmailSpec, type RenderedEmail } from '../layout';

/**
 * Account emails (docs/AUTH_FLOWS.md): verify, reset, password changed,
 * already have an account, a new way to sign in, and the email-change set.
 * All required: they are about the account's security or something the
 * person just asked for, so they have no unsubscribe. Pure: text and links in.
 */

const SECURITY_FOOTER = 'You got this because this address belongs to a Cue account. Emails about your account\'s security cannot be turned off.';
const SIGNUP_FOOTER = 'You got this because this address was used to sign up to Cue. If that was not you, ignore this email and nothing happens.';

const mail = (subject: string, spec: Omit<EmailSpec, 'footer'>, why = SECURITY_FOOTER): RenderedEmail =>
  renderEmail(subject, { ...spec, footer: { why } });

export function verifyEmailMail(o: { name: string; link: string }): RenderedEmail {
  return mail('Verify your email for Cue', {
    preheader: 'One click to finish setting up your account.',
    heading: `Welcome to Cue, ${o.name}`,
    paragraphs: ['Confirm this is your email address to finish setting up your account. The link works for 24 hours.'],
    button: { label: 'Verify email', href: o.link },
  }, SIGNUP_FOOTER);
}

export function passwordResetMail(o: { name: string; link: string }): RenderedEmail {
  return mail('Reset your Cue password', {
    preheader: 'The link works once, for 1 hour.',
    heading: 'Reset your password',
    paragraphs: [`Hi ${o.name}, someone asked to reset the password for your Cue account. The link works once, for 1 hour.`, 'If you did not ask for this, ignore this email: your password stays the same.'],
    button: { label: 'Choose a new password', href: o.link },
  });
}

export function passwordChangedMail(o: { name: string; resetLink: string }): RenderedEmail {
  return mail('Your Cue password was changed', {
    heading: 'Your password was changed',
    paragraphs: [`Hi ${o.name}, the password for your Cue account was just changed, and every device was signed out.`, 'If this was not you, reset it now.'],
    button: { label: 'Reset password', href: o.resetLink },
  });
}

export function accountExistsMail(o: { name: string; signInLink: string }): RenderedEmail {
  return mail('You already have a Cue account', {
    heading: 'You already have an account',
    paragraphs: [`Hi ${o.name}, someone (probably you) tried to sign up to Cue with this address.`, 'You already have an account. Sign in, or reset your password if you forgot it.'],
    button: { label: 'Sign in', href: o.signInLink },
  });
}

export function signInMethodAddedMail(o: { name: string; provider: 'google' | 'github'; resetLink: string; hasPassword?: boolean }): RenderedEmail {
  const label = o.provider === 'google' ? 'Google' : 'GitHub';
  const hasPassword = o.hasPassword !== false;
  return mail(`${label} sign-in added to your Cue account`, {
    heading: `You can now sign in with ${label}`,
    paragraphs: [
      `Hi ${o.name}, a ${label} account with this address was just used to sign in to Cue, so it is now linked to your account.`,
      hasPassword ? 'Your password still works. You can unlink it in Settings > Account. If this was not you, reset your password now.' : 'You can unlink it in Settings > Account.',
    ],
    ...(hasPassword ? { button: { label: 'Reset password', href: o.resetLink } } : {}),
  });
}

export function signInMethodRemovedMail(o: { name: string; provider: 'google' | 'github' }): RenderedEmail {
  const label = o.provider === 'google' ? 'Google' : 'GitHub';
  return mail(`${label} sign-in removed from your Cue account`, {
    heading: `${label} was unlinked`,
    paragraphs: [`Hi ${o.name}, ${label} was just unlinked from your Cue account in Settings.`, `Signing in with a ${label} account that uses this address links it again, and we will tell you when that happens.`],
  });
}

export function passwordAddedMail(o: { name: string; resetLink: string }): RenderedEmail {
  return mail('A password was added to your Cue account', {
    heading: 'Your account now has a password',
    paragraphs: [`Hi ${o.name}, a password was just added to your Cue account, so you can also sign in with your email and password.`],
    button: { label: 'Reset it', href: o.resetLink },
  });
}

export function emailChangeConfirmMail(o: { name: string; link: string }): RenderedEmail {
  return mail('Confirm your new Cue email', {
    heading: 'Confirm your new email',
    paragraphs: [`Hi ${o.name}, confirm that this is the new address for your Cue account. The link works for 1 hour.`],
    button: { label: 'Confirm new email', href: o.link },
  }, 'You got this because someone asked to move a Cue account to this address. If that was not you, ignore this email and nothing changes.');
}

export function emailChangeTakenMail(): RenderedEmail {
  return mail('Someone tried to move a Cue account to this address', {
    heading: 'This address already has an account',
    paragraphs: ['Someone asked to move their Cue account to this address, but it already belongs to an account, so nothing changed.'],
  });
}

export function emailChangeRequestedMail(o: { name: string; newEmail: string; resetLink: string }): RenderedEmail {
  return mail('Email change requested on your Cue account', {
    heading: 'Email change requested',
    paragraphs: [`Hi ${o.name}, someone signed in to your account asked to change its email to ${o.newEmail}.`, 'Nothing changes until the new address confirms. If this was not you, reset your password now.'],
    button: { label: 'Reset password', href: o.resetLink },
  });
}

export function emailChangedMail(o: { name: string; newEmail: string }): RenderedEmail {
  return mail('Your Cue email was changed', {
    heading: 'Your email was changed',
    paragraphs: [`Hi ${o.name}, your Cue account now uses ${o.newEmail}. Every device was signed out.`, 'If this was not you, reply to this email right away.'],
  });
}
