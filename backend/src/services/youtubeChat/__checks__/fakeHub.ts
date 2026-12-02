import { memoryLeaseStore, type LeaseStore } from '../../streamChat/lease';
import { memoryQuotaStore } from '../../social/quota';
import type { Http } from '../../social/types';
import { memoryChatBus, type ChatBus } from '../bus';
import { createYoutubeChatHub, type YoutubeChatHub } from '../hub';
import { defaultPace, type Pace, type ReaderBudget } from '../policy';
import { SharedChatReader } from '../reader';

/**
 * The shared YouTube chat reader over fakes, for the checks: an in-memory
 * bus and lease, memory quota counters, the caller's scripted HTTP and
 * hand-run timers. Not a check itself.
 */

export interface FakeTimers { now: () => number; later: (ms: number, fn: () => void) => () => void }

export interface FakeHubOptions {
  http: Http;
  timers: FakeTimers;
  budget?: Partial<ReaderBudget>;
  pace?: Partial<Pace>;
  bus?: ChatBus;
  leases?: LeaseStore;
  ttlMs?: number;
  renewMs?: number;
  instance?: string;
  token?: (accountId: string, force?: boolean) => Promise<string>;
}

export function fakeBudget(over: Partial<ReaderBudget> = {}): ReaderBudget & { project: ReturnType<typeof memoryQuotaStore>; alerts: ReturnType<typeof memoryQuotaStore> } {
  return { project: memoryQuotaStore(), alerts: memoryQuotaStore(), projectLimit: 10_000, alertsLimit: 3_000, reserve: 0, ...over } as ReaderBudget & { project: ReturnType<typeof memoryQuotaStore>; alerts: ReturnType<typeof memoryQuotaStore> };
}

export function fakeYoutubeChatHub(o: FakeHubOptions): { hub: YoutubeChatHub; budget: ReaderBudget; readers: SharedChatReader[] } {
  const budget = fakeBudget(o.budget);
  const readers: SharedChatReader[] = [];
  const hub = createYoutubeChatHub({
    instance: o.instance ?? 'one',
    bus: o.bus ?? memoryChatBus(o.timers.now),
    leases: o.leases ?? memoryLeaseStore(o.timers.now),
    later: o.timers.later,
    ttlMs: o.ttlMs,
    renewMs: o.renewMs,
    makeReader: (accountId, io) => {
      const r = new SharedChatReader({
        ...io, accountId, http: o.http, token: o.token ?? (async () => 'tok'), budget,
        pace: { ...defaultPace(30_000), ...o.pace }, now: o.timers.now, wait: o.timers.later,
      });
      readers.push(r);
      return r;
    },
  });
  return { hub, budget, readers };
}
