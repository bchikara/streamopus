import type { SubscriptionPolicy } from '@/lib/streaming/subscriptions';

/**
 * A large meeting's receive policy (lib/meeting/large/plan.ts) while the
 * meeting room is open. The studio's routing (hooks/useStageRouting.ts) uses
 * it in place of the show's backstage rules: in a meeting everyone is a
 * participant, and what to receive is decided by what is on screen and who
 * speaks, not by a stage. Null outside a meeting room.
 */

let current: SubscriptionPolicy | null = null;
const listeners = new Set<() => void>();

export const meetingPolicy = {
  get: (): SubscriptionPolicy | null => current,
  set(policy: SubscriptionPolicy | null): void {
    current = policy;
    listeners.forEach((l) => l());
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
};
