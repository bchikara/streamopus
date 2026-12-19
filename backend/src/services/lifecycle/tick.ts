import { logger } from '../../utils/logger';
import { renewalReminderPass } from '../billing/renewalReminders';
import { trialPass } from '../billing/trialPass';
import { memberReminderPass } from '../money/memberReminders';
import { activationPass, digestPass, usagePass, winbackPass } from './passes';
import type { PassResult } from './send';

/**
 * One scheduler tick (queues/lifecycleQueue.ts, hourly): billing reminders
 * first, then each lifecycle pass. A pass that throws is logged and the
 * others still run; anything it missed is picked up by the next tick, and
 * nothing is ever sent twice (services/lifecycle/send.ts).
 */

const PASSES: Array<[string, (now: Date) => Promise<PassResult>]> = [
  ['renewal', renewalReminderPass],
  ['trial', trialPass],
  ['member-renewal', memberReminderPass],
  ['activation', activationPass],
  ['usage', usagePass],
  ['digest', digestPass],
  ['winback', winbackPass],
];

export async function runLifecycleTick(now = new Date()): Promise<Record<string, PassResult | { error: string }>> {
  const out: Record<string, PassResult | { error: string }> = {};
  for (const [name, pass] of PASSES) {
    try {
      out[name] = await pass(now);
    } catch (e) {
      logger.error('Lifecycle pass failed', { pass: name, error: (e as Error).message });
      out[name] = { error: (e as Error).message };
    }
  }
  return out;
}
