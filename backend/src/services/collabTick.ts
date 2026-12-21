import { runTick } from './monitoring/jobs';
import { sendDueReminders } from './approvals/dueReminders';

/**
 * The collaboration mail loop (WORKER_SPECS 'collab-mail', once a minute):
 * approval due-date reminders (services/approvals/dueReminders.ts) and the
 * batched comment and approval email (services/notifyDigest.ts). Each pass
 * claims its rows with conditional writes, so several workers may run it.
 */

const EVERY_MS = 60_000;

export async function collabPass(now = Date.now()): Promise<void> {
  await sendDueReminders(now);
  // Reviewer reply addresses go with their link (services/review/replyEmail.ts).
  const { sweepReviewerEmails } = await import('./review/replyEmail');
  await sweepReviewerEmails(now);
  const { sendDigests } = await import('./notifyDigest');
  await sendDigests(now);
}

export function startCollabTick(): void {
  const tick = () => void runTick('collab-mail', () => collabPass());
  setInterval(tick, EVERY_MS).unref();
  setTimeout(tick, 30_000).unref();
}
