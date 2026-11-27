import { PLANS } from '../../config/plans';
import type { Notice } from '../../utils/billing/billingRules';

/**
 * Billing emails: plan started, plan changed, payment failed (with the date
 * the grace period ends), payment fixed, subscription ended, moved to Free.
 * Account emails, so they are not subject to notification settings. Sent by
 * the existing mail service (outbox locally, services/emailOutbox.ts).
 * Rendering is pure; sending lives in webhookStore.ts.
 */

export interface BillingMail { subject: string; html: string; text: string }

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] ?? c));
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
  const html = `<!doctype html><html><body style="margin:0;background:#F6F7F8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#000;padding:24px 12px">
<div style="max-width:520px;margin:0 auto;background:#fff;border:2px solid #000;border-radius:20px;box-shadow:0 4px 0 0 #000;padding:24px 28px">
<p style="margin:0;font-size:20px;font-weight:600">${esc(subject)}</p>
<p style="margin:12px 0 0;font-size:15px">${esc(hello)}</p>
${body.map((b) => `<p style="margin:8px 0 0;font-size:15px;color:#4A4E55">${esc(b)}</p>`).join('\n')}
<p style="margin:20px 0 0"><a href="${esc(link)}" style="display:inline-block;background:#C7F000;color:#000;text-decoration:none;font-weight:700;font-size:15px;padding:12px 22px;border:2px solid #000;border-radius:999px">${esc(button)}</a></p>
</div><p style="max-width:520px;margin:12px auto 0;font-size:12px;color:#6B6F76">You get this email because it is about your Cue account's billing.</p></body></html>`;
  const text = [subject, hello, ...body, `${button}: ${link}`].join('\n\n');
  return { subject, html, text };
}
