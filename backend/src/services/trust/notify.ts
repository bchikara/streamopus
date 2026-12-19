import User from '../../models/User';
import { sendEmail } from '../emailService';
import { appUrl } from '../email/links';
import { logger } from '../../utils/logger';
import {
  accountRestoredMail, accountSuspendedMail, accountWarningMail, contentRestoredMail, contentTakenDownMail, dmcaCounterMail,
} from '../email/templates/trust';
import type { ReportReason } from '../../utils/trustRules';

/**
 * The owner's emails from trust and safety (services/email/templates/trust.ts).
 * A failed send is logged and never undoes the action: the queue shows what
 * was done, and support can resend by hand. Guest accounts have no real
 * address and get none.
 */

interface Owner { email: string; name: string }

async function ownerOf(userId: unknown): Promise<Owner | null> {
  const u = await User.findById(userId).select('email name provider').lean<{ email?: string; name?: string; provider?: string }>();
  if (!u?.email || u.provider === 'guest') return null;
  return { email: u.email, name: u.name || 'there' };
}

const REASON_LINE: Record<ReportReason, string> = {
  copyright: 'It was reported as using someone else\'s copyrighted work.',
  harassment: 'It was reported as harassing or bullying someone, and we found that it breaks our rules.',
  illegal: 'It was reported as illegal content, and we found that it breaks our rules.',
  spam: 'It was reported as spam or misleading, and we found that it breaks our rules.',
  other: 'It was reported, and we found that it breaks our rules.',
};

async function send(kind: Parameters<typeof sendEmail>[0]['kind'], to: string, mail: { subject: string; html: string; text: string }): Promise<boolean> {
  try {
    await sendEmail({ kind, to, ...mail });
    return true;
  } catch (error) {
    logger.error('Trust email not sent', { kind, error: (error as Error).message });
    return false;
  }
}

export async function mailTakenDown(ownerId: unknown, o: { title: string; reason: ReportReason; dmcaId?: string }): Promise<boolean> {
  const owner = await ownerOf(ownerId);
  if (!owner) return false;
  const appealLink = o.dmcaId ? appUrl(`/dmca/counter/${o.dmcaId}`) : appUrl('/dashboard?support=open');
  return send('content_taken_down', owner.email, contentTakenDownMail({ name: owner.name, title: o.title, reason: REASON_LINE[o.reason], dmca: Boolean(o.dmcaId), appealLink }));
}

export async function mailRestored(ownerId: unknown, title: string): Promise<boolean> {
  const owner = await ownerOf(ownerId);
  return owner ? send('content_restored', owner.email, contentRestoredMail({ name: owner.name, title, link: appUrl('/dashboard/library') })) : false;
}

export async function mailWarning(ownerId: unknown, title: string, note: string): Promise<boolean> {
  const owner = await ownerOf(ownerId);
  return owner ? send('account_warning', owner.email, accountWarningMail({ name: owner.name, title, note, link: appUrl('/terms') })) : false;
}

const SUSPEND_LINE: Record<string, string> = {
  'repeat-infringer': 'Several copyright notices about your content were upheld, and our repeat-infringer policy pauses the account.',
  report: 'Content in your account was reported and found to break our rules.',
  other: 'Our team found activity on the account that breaks our rules.',
};

export async function mailSuspended(userId: unknown, reason: string): Promise<boolean> {
  const owner = await ownerOf(userId);
  return owner ? send('account_suspended', owner.email, accountSuspendedMail({ name: owner.name, reason: SUSPEND_LINE[reason] ?? SUSPEND_LINE.other, link: appUrl('/contact') })) : false;
}

export async function mailUnsuspended(userId: unknown): Promise<boolean> {
  const owner = await ownerOf(userId);
  return owner ? send('account_unsuspended', owner.email, accountRestoredMail({ name: owner.name, link: appUrl('/signin') })) : false;
}

export async function mailCounterToComplainant(to: string, o: { name: string; work: string; restoreAfter: Date; counter: string }): Promise<boolean> {
  const day = o.restoreAfter.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  return send('dmca_counter_notice', to, dmcaCounterMail({ name: o.name, work: o.work, restoreAfter: day, counter: o.counter }));
}
