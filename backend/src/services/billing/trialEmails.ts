import { PLANS, TRIAL } from '../../config/plans';
import type { TrialMailKind } from '../../utils/billing/trialMail';
import { renderEmail, type EmailSpec, type RenderedEmail } from '../email/layout';
import type { BillingLinks } from './billingEmails';

/**
 * The trial emails (owner decision 2026-12-19): short and calm, one button
 * each, like Loom's and Descript's trial mail. They say what happens on which
 * date, that nothing made is lost, and that a card is never needed for the
 * trial itself. Account emails: they cannot be turned off. Pure: dates and
 * links come in, so the dev preview and the checks render them alone.
 */

const day = (d: Date) => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const hours = (n: number) => `${n} ${n === 1 ? 'hour' : 'hours'}`;

const READ_ONLY = 'You can still sign in, watch and download everything you made. Recording, going live, exports, publishing and AI work wait until you choose a plan.';
const KEEP = `Your files are kept for at least ${TRIAL.keepDays} days.`;

export interface TrialMailData { kind: TrialMailKind; trialEndsAt: Date; moveAt?: Date }

type Lines = Pick<EmailSpec, 'paragraphs' | 'facts' | 'links'> & { subject: string; button: { label: string; href: string } };

function lines(d: TrialMailData, l: BillingLinks): Lines {
  const t = PLANS.trial;
  const end = day(d.trialEndsAt);
  switch (d.kind) {
    case 'trial_started': return {
      subject: `Your ${TRIAL.days}-day Cue trial has started`,
      paragraphs: [`Everything in Cue is yours to try until ${end}: the studio, AI clips, publishing everywhere and autopilot. No card needed.`, 'Exports and clips made on the trial carry a small "Made with Cue" mark; any plan removes it.'],
      facts: [['Live hours', hours(t.streamHours)], ['Recording hours', hours(t.aiHours)], ['Storage', `${t.storageGb} GB`], ['Trial ends', end]],
      button: { label: 'Record your first show', href: l.plan.split('/settings')[0] },
    };
    case 'trial_three_days': return {
      subject: 'Your Cue trial ends in 3 days',
      paragraphs: [`Your trial ends on ${end}. Choose a plan before then and nothing changes: your shows, clips and connected accounts carry on.`, `After that, without a plan, your account becomes read-only. ${READ_ONLY}`],
      button: { label: 'Choose a plan', href: l.plan },
    };
    case 'trial_ends_tomorrow': return {
      subject: 'Your Cue trial ends tomorrow',
      paragraphs: [`Your trial ends on ${end}. Plans start at $${PLANS.creator.yearlyMonthly} a month billed yearly, or $${PLANS.creator.price} monthly.`, READ_ONLY],
      button: { label: 'Choose a plan', href: l.plan },
    };
    case 'trial_ended': return {
      subject: 'Your Cue trial has ended',
      paragraphs: [`Your trial ended on ${end}, so your account is read-only now. ${READ_ONLY}`, `${KEEP} Choose a plan any time and everything works again at once.`],
      button: { label: 'Choose a plan', href: l.plan }, links: [{ label: 'Download all my content', href: l.download }],
    };
    case 'readonly_cleanup_warning': return {
      subject: 'Your Cue files move to the Trash in 7 days',
      paragraphs: [`Your account has been read-only for ${TRIAL.keepDays} days. On ${day(d.moveAt ?? d.trialEndsAt)} your recordings move to the Trash, where they are deleted for good 30 days later.`, 'Download anything you want to keep, or choose a plan and nothing is moved.'],
      button: { label: 'Download all my content', href: l.download }, links: [{ label: 'Choose a plan', href: l.plan }],
    };
    default: return { subject: 'Your Cue trial', paragraphs: [], button: { label: 'See plans', href: l.plan } };
  }
}

export function trialMail(d: TrialMailData, name: string | undefined, l: BillingLinks): RenderedEmail {
  const { subject, paragraphs = [], button, facts, links } = lines(d, l);
  return renderEmail(subject, {
    heading: subject,
    paragraphs: [name ? `Hi ${name.split(' ')[0]},` : 'Hi,', ...paragraphs],
    ...(facts ? { facts } : {}),
    button,
    ...(links ? { links } : {}),
    footer: { why: 'You got this because it is about your Cue account and its trial. These emails cannot be turned off.' },
  });
}
