import { renderEmail, type RenderedEmail } from '../layout';

/**
 * Sign-in security emails (services/twoStep/): a sign-in from a new device
 * or country (Google's "New sign-in" and GitHub's "new device" mails: what,
 * where, when, and one way out if it was not you), and changes to two-step
 * sign-in. Required, no unsubscribe. Pure: text and links in.
 */

const WHY = 'You got this because this address belongs to a Cue account. Emails about your account\'s security cannot be turned off.';

export interface NewSignInData { name: string; device: string; place: string; when: string; method: string; securityLink: string }

export function newSignInMail(o: NewSignInData): RenderedEmail {
  return renderEmail('New sign-in to your Cue account', {
    preheader: `${o.device}, ${o.place}`,
    heading: 'New sign-in to your account',
    paragraphs: [
      `Hi ${o.name}, your Cue account was just signed in to from a device or place it has not been used from before.`,
      `${o.device} · ${o.place} · ${o.when} · ${o.method}`,
      'If this was you, there is nothing to do. If it was not, open Sign-in & security, sign out everywhere and change your password.',
    ],
    button: { label: 'Check sign-in activity', href: o.securityLink },
    footer: { why: WHY },
  });
}

export type TwoStepChange = 'on' | 'off' | 'ask-off' | 'recovery-used' | 'recovery-new' | 'reset-by-staff';

const CHANGE: Record<TwoStepChange, { subject: string; heading: string; line: (left: number) => string }> = {
  on: { subject: 'Two-step sign-in is on', heading: 'Two-step sign-in is on', line: () => 'From now on, signing in with your password or an email link also asks for a code from your authenticator app. Every other device was signed out.' },
  off: { subject: 'Two-step sign-in was turned off', heading: 'Two-step sign-in is off', line: () => 'Signing in now needs only your password or an email link.' },
  'ask-off': { subject: 'Cue no longer asks for a code after Google or GitHub', heading: 'Less checking after Google or GitHub', line: () => 'Signing in with Google or GitHub no longer asks for a code from your authenticator app. Password and email-link sign-ins still do.' },
  'recovery-used': { subject: 'A recovery code was used to sign in', heading: 'A recovery code was used', line: (left) => `Someone signed in to your account with one of your recovery codes. ${left} ${left === 1 ? 'code is' : 'codes are'} left; you can make a new set in Sign-in & security.` },
  'recovery-new': { subject: 'New recovery codes for your Cue account', heading: 'New recovery codes', line: () => 'A new set of recovery codes was made. The old codes no longer work.' },
  'reset-by-staff': { subject: 'Cue support reset your two-step sign-in', heading: 'Two-step sign-in was reset', line: () => 'At your request, Cue support turned off two-step sign-in so you can get back into your account, and signed out every device. Turn it on again in Sign-in & security.' },
};

export function twoStepChangedMail(o: { name: string; change: TwoStepChange; recoveryLeft?: number; securityLink: string }): RenderedEmail {
  const c = CHANGE[o.change];
  return renderEmail(c.subject, {
    heading: c.heading,
    paragraphs: [`Hi ${o.name}, ${c.line(o.recoveryLeft ?? 0).charAt(0).toLowerCase()}${c.line(o.recoveryLeft ?? 0).slice(1)}`, 'If this was not you, reset your password now and contact support.'],
    button: { label: 'Open Sign-in & security', href: o.securityLink },
    footer: { why: WHY },
  });
}
