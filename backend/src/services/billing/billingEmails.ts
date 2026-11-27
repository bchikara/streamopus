import { PLANS } from '../../config/plans';
import type { Notice } from '../../utils/billing/billingRules';
import { renderEmail, type RenderedEmail } from '../email/layout';
import type { EmailKind } from '../email/catalog';

/**
 * Billing emails: plan started, plan changed, payment failed (with the date
 * the grace period ends), payment fixed, subscription ended, moved to Free.
 * Account emails, so they are not subject to notification settings. Sent by
 * the existing mail service (outbox locally, services/emailOutbox.ts).
 * Rendering is pure; sending lives in webhookStore.ts.
 */

export type BillingMail = RenderedEmail;

/** The catalog kind (services/email/catalog.ts) of each billing notice. */
export const billingKind = (n: Notice): EmailKind => `billing_${n.kind}` as EmailKind;

const day = (d: Date) => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const planName = (id?: string) => (id && id in PLANS ? PLANS[id as keyof typeof PLANS].name : 'paid');

function lines(n: Notice): { subject: string; body: string[]; button: string } {
  switch (n.kind) {
    case 'started': return {
      subject: `Your ${planName(n.plan)} plan is on`,
      body: [n.trialEnd ? `Your free trial runs until ${day(n.trialEnd)}. Cancel any time before then and you will not be charged.` : 'Thanks for subscribing. Everything in the plan is ready to use now.'],
      button: 'See your plan',
    };
    case 'changed': return { subject: `You moved to the ${planName(n.to)} plan`, body: [`Your plan changed from ${planName(n.from)} to ${planName(n.to)}. The difference is worked out to the day on your invoices.`], button: 'See your plan' };
    case 'payment_failed': return {
      subject: 'Your payment did not go through',
      body: [`We could not take the payment for your Cue plan. Your plan keeps working until ${day(n.graceEnds)}; update your card before then to keep it.`, 'Stripe will try the card again over the next few days.'],
      button: 'Update payment method',
    };
    case 'recovered': return { subject: 'Payment received', body: ['Your payment went through and your plan carries on as before.'], button: 'See your plan' };
    case 'canceled': return { subject: 'Your subscription has ended', body: [`Your ${planName(n.plan)} plan has ended and your account is on Free now. Your recordings stay; new work follows the Free plan's limits.`], button: 'Choose a plan' };
    case 'downgraded': return { subject: 'Your account moved to Free', body: [`The payment for your ${planName(n.plan)} plan is still outstanding, so your account is on Free for now. Update your card and the plan comes back at once.`], button: 'Update payment method' };
  }
}

export function billingMail(n: Notice, name: string | undefined, link: string): BillingMail {
  const { subject, body, button } = lines(n);
  const hello = name ? `Hi ${name.split(' ')[0]},` : 'Hi,';
  // The shared email layout (services/email/layout.ts): escaping, plain text and the footer come from it.
  return renderEmail(subject, {
    heading: subject,
    paragraphs: [hello, ...body],
    button: { label: button, href: link },
    footer: { why: "You got this because it is about your Cue account's billing. Billing emails cannot be turned off." },
  });
}
