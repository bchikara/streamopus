import { logger } from '../../utils/logger';
import { LEASE_TTL_MS, RENEW_MS, type LeaseStore } from '../streamChat/lease';
import type { ChatBus } from './bus';
import type { ReaderIo, SavedState, SharedChatReader } from './reader';
import type { BusMsg, ChatKind, Want, YtChatConsumer } from './types';

/**
 * Per instance: the consumers of each broadcast's chat here, and whether
 * this instance runs its reader. A reader is keyed by session and channel;
 * the instance holding the Redis lease `ytchat:lead:<key>` (same lease rules
 * as the stream chat, lease.ts) runs it while it has a consumer of its own;
 * every instance with a consumer renews its wants, tries for the lease every
 * RENEW_MS, and takes over when the reader's instance goes away.
 */

export interface HubDeps {
  instance: string;
  bus: ChatBus;
  leases: LeaseStore;
  /** A reader for one channel, wired to the real world (or fakes in checks). */
  makeReader: (accountId: string, io: ReaderIo) => SharedChatReader;
  later: (ms: number, run: () => void) => () => void;
  /** Lease length and renewal (lease.ts defaults; shorter only in checks). */
  ttlMs?: number;
  renewMs?: number;
}

export interface YoutubeChatHub {
  subscribe(c: YtChatConsumer): () => void;
  /** Readers this instance runs now (checks). */
  readers(): number;
}

interface Entry {
  key: string;
  accountId: string;
  members: Map<YtChatConsumer, string>;
  off: () => void;
  reader: SharedChatReader | null;
  beat: (() => void) | null;
  beating: boolean;
}

const STATE_TTL_S = 600;
export const readerKey = (sessionId: string, accountId: string): string => `${sessionId}:${accountId}`;
const leadKey = (key: string): string => `ytchat:lead:${key}`;

/** A want member: kind|instance|start|n. */
export function parseWant(member: string): Want | null {
  const [kind, , since] = member.split('|');
  const n = Number(since);
  if ((kind !== 'chat' && kind !== 'alerts') || !Number.isFinite(n)) return null;
  return { kind: kind as ChatKind, since: n };
}

class Hub implements YoutubeChatHub {
  private ttl: number;
  private renew: number;
  private entries = new Map<string, Entry>();
  private seq = 0;

  constructor(private deps: HubDeps) {
    this.ttl = deps.ttlMs ?? LEASE_TTL_MS;
    this.renew = deps.renewMs ?? RENEW_MS;
  }

  subscribe(c: YtChatConsumer): () => void {
    const entry = this.entryFor(c);
    const { key } = entry;
    const member = `${c.kind}|${this.deps.instance}|${Math.floor(c.since)}|${++this.seq}`;
    entry.members.set(c, member);
    void this.deps.bus.addWant(key, member, this.ttl).then(() => {
      if (this.entries.get(key) !== entry) return;
      if (entry.reader) entry.reader.poke(); else this.beat(entry);
    });
    let left = false;
    return () => {
      if (left) return;
      left = true;
      entry.members.delete(c);
      void this.deps.bus.removeWant(key, member).then(() => entry.reader?.poke());
      if (!entry.members.size && this.entries.get(key) === entry) this.close(entry);
    };
  }

  readers(): number { return [...this.entries.values()].filter((e) => e.reader).length; }

  private entryFor(c: YtChatConsumer): Entry {
    const key = readerKey(c.sessionId, c.accountId);
    const hit = this.entries.get(key);
    if (hit) return hit;
    const made: Entry = { key, accountId: c.accountId, members: new Map(), off: () => undefined, reader: null, beat: null, beating: false };
    made.off = this.deps.bus.subscribe(key, (msg) => this.deliver(made, msg));
    this.entries.set(key, made);
    return made;
  }

  private deliver(e: Entry, msg: BusMsg): void {
    for (const c of [...e.members.keys()]) {
      try {
        if (msg.t === 'page') c.onPage(msg);
        else if (msg.kind === c.kind) c.onEvent(msg.ev);
      } catch (error) { logger.warn('YouTube chat consumer failed', { error: (error as Error).message }); }
    }
  }

  private io(e: Entry): ReaderIo {
    const { bus } = this.deps;
    return {
      wants: async () => (await bus.wants(e.key)).map(parseWant).filter((w): w is Want => w !== null),
      publish: (msg) => { void bus.publish(e.key, msg); },
      load: async () => { const raw = await bus.loadState(e.key); return raw ? (JSON.parse(raw) as SavedState) : null; },
      save: (s) => bus.saveState(e.key, JSON.stringify(s), STATE_TTL_S),
      onIdle: () => { this.stopReader(e); },
    };
  }

  private stopReader(e: Entry): void {
    if (!e.reader) return;
    e.reader.stop();
    e.reader = null;
    void this.deps.leases.release(leadKey(e.key), this.deps.instance);
  }

  /** Renews this instance's wants and tries for the lease: the holder runs the reader, the others stop theirs. */
  private async beatOnce(e: Entry): Promise<void> {
    const { bus, leases, instance } = this.deps;
    for (const m of e.members.values()) await bus.addWant(e.key, m, this.ttl);
    const held = await leases.claim(leadKey(e.key), instance, this.ttl);
    if (this.entries.get(e.key) !== e) { if (held) await leases.release(leadKey(e.key), instance); return; }
    if (held && !e.reader) { e.reader = this.deps.makeReader(e.accountId, this.io(e)); e.reader.start(); }
    else if (held) e.reader?.poke();
    else if (e.reader) { logger.warn('YouTube chat: another instance reads this chat now', { key: e.key }); e.reader.stop(); e.reader = null; }
  }

  private beat(e: Entry): void {
    if (e.beating) return;
    e.beating = true;
    e.beat?.();
    e.beat = null;
    this.beatOnce(e)
      .catch((error: Error) => logger.warn('YouTube chat: lease heartbeat failed', { key: e.key, error: error.message }))
      .finally(() => {
        e.beating = false;
        if (this.entries.get(e.key) === e) e.beat = this.deps.later(this.renew, () => { e.beat = null; this.beat(e); });
      });
  }

  private close(e: Entry): void {
    this.entries.delete(e.key);
    e.beat?.();
    e.beat = null;
    e.off();
    this.stopReader(e);
  }
}

export function createYoutubeChatHub(deps: HubDeps): YoutubeChatHub {
  return new Hub(deps);
}
