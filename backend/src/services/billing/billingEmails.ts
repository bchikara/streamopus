import { PLANS } from '../../config/plans';
import type { Money, Notice } from '../../utils/billing/billingRules';
import { renderEmail, type EmailSpec, type RenderedEmail } from '../email/layout';
import type { EmailKind } from '../email/catalog';

/**
 * Billing emails: plan started, plan changed, payment failed (with the date
 * the grace period ends), payment fixed, cancel scheduled, cancel undone,
 * renewal coming up, trial ending, subscription ended, read-only after a failed payment.
 * Account emails, so they are not subject to notification settings. Sent by
 * the existing mail service (outbox locally, services/emailOutbox.ts).
 * Rendering is pure; sending lives in webhookStore.ts and renewalReminders.ts.
 *
 * Renewal reminders follow Apple's: the amount, the date and the way out in
 * one short email, days before the charge. Every email that ends a plan says
 * the work stays and can be downloaded (Basecamp: your data is yours).
 */

export type BillingMail = RenderedEmail;

/** Where the buttons go: the plan page, the same page with the cancel or reactivate step open, and the full download. */
export interface BillingLinks { plan: string; cancel: string; reactivate: string; download: string }

export function billingLinksFor(appBase: string): BillingLinks {
  const plan = `${appBase.replace(/\/+$/, '')}/dashboard/settings?s=plan`;
  return { plan, cancel: `${plan}&do=cancel`, reactivate: `${plan}&do=reactivate`, download: `${appBase.replace(/\/+$/, '')}/dashboard/settings?s=privacy#download-content` };
}

/** The catalog kind (services/email/catalog.ts) of each billing notice. */
export const billingKind = (n: Notice): EmailKind => `billing_${n.kind}` as EmailKind;

const day = (d?: Date) => (d ? d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : 'the end of the period');
const planName = (id?: string) => (id && id in PLANS ? PLANS[id as keyof typeof PLANS].name : 'paid');

export function money(m: Money): string {
  const text = new Intl.NumberFormat('en-US', { style: 'currency', currency: m.currency.toUpperCase() }).format(m.cents / 100);
  return m.estimate ? `${text} plus any tax` : text;
}

const KEPT = 'Everything you made stays in your account. You can download all of it at any time.';

type Lines = Pick<EmailSpec, 'paragraphs' | 'facts' | 'links'> & { subject: string; button: { label: string; href: string } };

function endingLines(n: Notice, l: BillingLinks): Lines | null {
  switch (n.kind) {
    case 'cancel_scheduled': return {
      subject: `Your ${planName(n.plan)} plan will end on ${day(n.endsAt)}`,
      paragraphs: [`You cancelled your ${planName(n.plan)} plan. You will not be charged again. It keeps working until ${day(n.endsAt)}, then your account becomes read-only: you can sign in, watch and download everything, but not record, go live, export or publish.`, KEPT, 'Changed your mind? Reactivate with one click before then and nothing else changes.'],
      button: { label: 'Reactivate my plan', href: l.reactivate }, links: [{ label: 'Download all my content', href: l.download }],
    };
    case 'reactivated': return {
      subject: `Your ${planName(n.plan)} plan is back on`,
      paragraphs: [`Your ${planName(n.plan)} plan will renew on ${day(n.renewsAt)} as before. Nothing was lost.`],
      button: { label: 'See your plan', href: l.plan }, links: [{ label: 'Cancel the plan', href: l.cancel }],
    };
    case 'canceled': return {
      subject: 'Your subscription has ended',
      paragraphs: [`Your ${planName(n.plan)} plan has ended and your account is read-only now: you can sign in, watch and download everything. Recording, going live, exports, publishing and AI work wait until you choose a plan. ${KEPT} Files are kept for at least 90 days.`],
      button: { label: 'Choose a plan', href: l.plan }, links: [{ label: 'Download all my content', href: l.download }],
    };
    case 'downgraded': return {
      subject: 'Your account is read-only for now',
      paragraphs: [`The payment for your ${planName(n.plan)} plan is still outstanding, so your account is read-only for now: you can watch and download everything. Update your card and the plan comes back at once.`, `${KEPT} Nothing is deleted.`],
      button: { label: 'Update payment method', href: l.plan }, links: [{ label: 'Download all my content', href: l.download }],
    };
    default: return null;
  }
}

function renewalLines(n: Notice, l: BillingLinks): Lines | null {
  switch (n.kind) {
    case 'renewal_reminder': return {
      subject: `Your ${planName(n.plan)} plan renews on ${day(n.renewsAt)}`,
      paragraphs: [`This is a reminder before we charge your card. If you want to keep the plan, you do not need to do anything.`, 'To stop it, cancel before that date. The plan keeps working until then and you will not be charged again.'],
      facts: [['Plan', `${planName(n.plan)}, billed ${n.interval === 'year' ? 'yearly' : 'monthly'}`], ['Renews on', day(n.renewsAt)], ['Amount', n.amount ? money(n.amount) : 'as on your last invoice']],
      button: { label: 'Manage billing', href: l.plan }, links: [{ label: 'Cancel the plan', href: l.cancel }],
    };
    case 'trial_ending': return {
      subject: `Your free trial ends on ${day(n.trialEnd)}`,
      paragraphs: [`Your ${planName(n.plan)} trial ends on ${day(n.trialEnd)}. After that the plan is charged unless you cancel.`, 'Cancel before then and you pay nothing.'],
      facts: [['First charge', day(n.trialEnd)], ['Amount', n.amount ? money(n.amount) : 'shown in Manage billing']],
      button: { label: 'Manage billing', href: l.plan }, links: [{ label: 'Cancel the trial', href: l.cancel }],
    };
    default: return null;
  }
}

function lines(n: Notice, l: BillingLinks): Lines {
  const other = endingLines(n, l) ?? renewalLines(n, l);
  if (other) return other;
  switch (n.kind) {
    case 'started': return {
      subject: `Your ${planName(n.plan)} plan is on`,
      paragraphs: [n.trialEnd ? `Your free trial runs until ${day(n.trialEnd)}. Cancel any time before then and you will not be charged.` : 'Thanks for subscribing. Everything in the plan is ready to use now.', 'You can cancel any time in Settings, in one step. We email you before every renewal.'],
      button: { label: 'See your plan', href: l.plan },
    };
    case 'changed': return { subject: `You moved to the ${planName(n.to)} plan`, paragraphs: [`Your plan changed from ${planName(n.from)} to ${planName(n.to)}. The difference is worked out to the day on your invoices.`], button: { label: 'See your plan', href: l.plan } };
    case 'payment_failed': return {
      subject: 'Your payment did not go through',
      paragraphs: [`We could not take the payment for your Cue plan. Your plan keeps working until ${day(n.graceEnds)}; update your card before then to keep it.`, 'Stripe will try the card again over the next few days. Nothing in your account is deleted.'],
      button: { label: 'Update payment method', href: l.plan },
    };
    case 'recovered': return { subject: 'Payment received', paragraphs: ['Your payment went through and your plan carries on as before.'], button: { label: 'See your plan', href: l.plan } };
    default: return { subject: 'Your Cue plan', paragraphs: [], button: { label: 'See your plan', href: l.plan } };
  }
}

export function billingMail(n: Notice, name: string | undefined, links: BillingLinks): BillingMail {
  const { subject, paragraphs = [], button, facts, links: more } = lines(n, links);
  const hello = name ? `Hi ${name.split(' ')[0]},` : 'Hi,';
  // The shared email layout (services/email/layout.ts): escaping, plain text and the footer come from it.
  return renderEmail(subject, {
    heading: subject,
    paragraphs: [hello, ...paragraphs],
    ...(facts ? { facts } : {}),
    button,
    ...(more ? { links: more } : {}),
    footer: { why: "You got this because it is about your Cue account's billing. Billing emails cannot be turned off." },
  });
}
