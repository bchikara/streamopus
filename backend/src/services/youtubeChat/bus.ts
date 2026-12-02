import Redis from 'ioredis';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import type { BusMsg } from './types';

/**
 * How the instances of one deployment share a YouTube chat reader:
 * - pages and events go out on a pub/sub channel per reader, so a consumer on
 *   any instance gets them from the one instance that reads;
 * - who wants the chat is a sorted set per reader (member = kind, instance,
 *   start; score = when the want runs out unless renewed), so the reader
 *   follows consumers on every instance;
 * - where the reader is in the chat (chat id, page token, last items) is a
 *   key, so another instance can carry on.
 * If Redis cannot be reached, everything stays in this process (one server
 * keeps working, as before the lease).
 */

export interface ChatBus {
  subscribe(key: string, fn: (msg: BusMsg) => void): () => void;
  publish(key: string, msg: BusMsg): Promise<void>;
  addWant(key: string, member: string, ttlMs: number): Promise<void>;
  removeWant(key: string, member: string): Promise<void>;
  /** Members still wanted now. */
  wants(key: string): Promise<string[]>;
  saveState(key: string, value: string, ttlS: number): Promise<void>;
  loadState(key: string): Promise<string | null>;
}

const channelOf = (key: string): string => `ytchat:page:${key}`;
const wantKey = (key: string): string => `ytchat:want:${key}`;
const stateKey = (key: string): string => `ytchat:state:${key}`;

/** In-process bus; checks share one between two hubs to play two instances. */
export function memoryChatBus(now: () => number = Date.now): ChatBus {
  const subs = new Map<string, Set<(msg: BusMsg) => void>>();
  const wants = new Map<string, Map<string, number>>();
  const state = new Map<string, { value: string; until: number }>();
  return {
    subscribe(key, fn) {
      const set = subs.get(key) ?? new Set();
      subs.set(key, set);
      set.add(fn);
      return () => { set.delete(fn); };
    },
    async publish(key, msg) {
      // A copy through JSON, as Redis would deliver it.
      const copy = JSON.parse(JSON.stringify(msg)) as BusMsg;
      for (const fn of [...(subs.get(key) ?? [])]) fn(copy);
    },
    async addWant(key, member, ttlMs) {
      const m = wants.get(key) ?? new Map<string, number>();
      wants.set(key, m);
      m.set(member, now() + ttlMs);
    },
    async removeWant(key, member) { wants.get(key)?.delete(member); },
    async wants(key) {
      const m = wants.get(key);
      if (!m) return [];
      for (const [k, until] of m) if (until <= now()) m.delete(k);
      return [...m.keys()];
    },
    async saveState(key, value, ttlS) { state.set(key, { value, until: now() + ttlS * 1000 }); },
    async loadState(key) {
      const hit = state.get(key);
      return hit && hit.until > now() ? hit.value : null;
    },
  };
}

function parse(raw: string): BusMsg | null {
  try {
    const m = JSON.parse(raw) as BusMsg;
    return m && (m.t === 'page' || m.t === 'event') ? m : null;
  } catch {
    return null;
  }
}

class RedisChatBus implements ChatBus {
  private local = memoryChatBus();
  private handlers = new Map<string, Set<(msg: BusMsg) => void>>();
  private cmd: Redis | null;
  private sub: Redis | null;
  private listening = false;

  constructor(clients?: { cmd: Redis; sub: Redis }) {
    this.cmd = clients?.cmd ?? null;
    this.sub = clients?.sub ?? null;
  }

  private command(): Redis {
    if (!this.cmd) {
      this.cmd = new Redis({ host: env.REDIS_HOST, port: env.REDIS_PORT, enableOfflineQueue: false, maxRetriesPerRequest: 1 });
      this.cmd.on('error', (e: Error) => logger.debug('YouTube chat bus: Redis unavailable', { error: e.message }));
    }
    return this.cmd;
  }

  private subscriber(): Redis {
    if (!this.sub) {
      this.sub = new Redis({ host: env.REDIS_HOST, port: env.REDIS_PORT, maxRetriesPerRequest: 1 });
      this.sub.on('error', (e: Error) => logger.debug('YouTube chat bus: Redis subscriber unavailable', { error: e.message }));
    }
    if (!this.listening) {
      this.listening = true;
      this.sub.on('message', (channel: string, raw: string) => {
        const msg = parse(raw);
        if (msg) for (const fn of [...(this.handlers.get(channel) ?? [])]) fn(msg);
      });
    }
    return this.sub;
  }

  subscribe(key: string, fn: (msg: BusMsg) => void): () => void {
    const ch = channelOf(key);
    const set = this.handlers.get(ch) ?? new Set();
    if (!set.size) this.subscriber().subscribe(ch).catch((e: Error) => logger.warn('YouTube chat bus: not subscribed', { error: e.message }));
    this.handlers.set(ch, set);
    set.add(fn);
    return () => {
      set.delete(fn);
      if (!set.size) { this.handlers.delete(ch); this.subscriber().unsubscribe(ch).catch(() => undefined); }
    };
  }

  async publish(key: string, msg: BusMsg): Promise<void> {
    try {
      await this.command().publish(channelOf(key), JSON.stringify(msg));
    } catch (error) {
      logger.debug('YouTube chat bus: publish failed, delivering here', { error: (error as Error).message });
      for (const fn of [...(this.handlers.get(channelOf(key)) ?? [])]) fn(msg);
    }
  }

  async addWant(key: string, member: string, ttlMs: number): Promise<void> {
    await this.local.addWant(key, member, ttlMs);
    try {
      await this.command().multi().zadd(wantKey(key), Date.now() + ttlMs, member).pexpire(wantKey(key), ttlMs * 2).exec();
    } catch (error) { logger.debug('YouTube chat bus: want not shared', { error: (error as Error).message }); }
  }

  async removeWant(key: string, member: string): Promise<void> {
    await this.local.removeWant(key, member);
    try { await this.command().zrem(wantKey(key), member); } catch { /* the want runs out by itself */ }
  }

  async wants(key: string): Promise<string[]> {
    try {
      const now = Date.now();
      await this.command().zremrangebyscore(wantKey(key), '-inf', now);
      return await this.command().zrangebyscore(wantKey(key), now, '+inf');
    } catch {
      return this.local.wants(key);
    }
  }

  async saveState(key: string, value: string, ttlS: number): Promise<void> {
    await this.local.saveState(key, value, ttlS);
    try { await this.command().set(stateKey(key), value, 'EX', ttlS); } catch { /* kept in memory */ }
  }

  async loadState(key: string): Promise<string | null> {
    try { return await this.command().get(stateKey(key)); } catch { return this.local.loadState(key); }
  }
}

/** The Redis bus; `clients` are passed in checks (a throwaway redis-server). */
export function redisChatBus(clients?: { cmd: Redis; sub: Redis }): ChatBus {
  return new RedisChatBus(clients);
}
