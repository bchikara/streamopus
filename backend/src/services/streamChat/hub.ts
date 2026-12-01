import { randomUUID } from 'node:crypto';
import { logger } from '../../utils/logger';
import { RingBuffer } from './ringBuffer';
import { cleanAuthor, cleanLine, cleanText, maskProfanity } from './sanitize';
import type { AdapterStatus, ChatAdapter, ChatPlatform, IncomingChat, StreamChatMessage } from './types';

/**
 * One session's combined chat: the adapters feeding it, the newest messages
 * in a capped ring buffer (memory only, never written anywhere), which ones
 * the crew hid, and the mask setting. New messages reach the crew in
 * batches, at most one push every FLUSH_MS and at most MAX_BATCH messages a
 * push (a raid on Twitch can be hundreds a second; the rest stay in the
 * buffer and the panel can ask for the snapshot). Statuses push at once.
 */

export const BUFFER_CAP = 500;
export const FLUSH_MS = 500;
export const MAX_BATCH = 50;
const SEEN_CAP = 2_000;

export interface HubOut {
  messages: (batch: StreamChatMessage[]) => void;
  statuses: (list: AdapterStatus[]) => void;
}

export interface HubSnapshot {
  messages: StreamChatMessage[];
  statuses: AdapterStatus[];
  mask: boolean;
}

export interface HubTimers {
  later: (ms: number, run: () => void) => () => void;
  now: () => number;
}

const realTimers: HubTimers = {
  later: (ms, run) => { const t = setTimeout(run, ms); t.unref?.(); return () => clearTimeout(t); },
  now: Date.now,
};

export class ChatHub {
  private buffer = new RingBuffer<StreamChatMessage>(BUFFER_CAP);
  private adapters = new Map<ChatPlatform, ChatAdapter>();
  private statuses = new Map<ChatPlatform, AdapterStatus>();
  private seen = new Set<string>();
  private pending: StreamChatMessage[] = [];
  private flushCancel: (() => void) | null = null;
  mask = true;

  constructor(private out: HubOut, private timers: HubTimers = realTimers, private newId: () => string = () => randomUUID().slice(0, 12)) {}

  /** Starts each adapter; one already running for that platform is stopped first. */
  attach(list: ChatAdapter[]): void {
    for (const a of list) {
      this.adapters.get(a.platform)?.stop();
      this.adapters.set(a.platform, a);
      this.statuses.set(a.platform, a.current());
      a.start({ push: (m) => { this.ingest(m); }, status: (s) => { this.onStatus(s); } });
    }
    this.out.statuses(this.statusList());
  }

  stop(): void {
    for (const a of this.adapters.values()) {
      try { a.stop(); } catch (error) { logger.warn('Stream chat adapter did not stop cleanly', { platform: a.platform, error: (error as Error).message }); }
    }
    this.adapters.clear();
    this.flushCancel?.();
    this.flushCancel = null;
    this.pending = [];
    this.buffer.clear();
    this.seen.clear();
  }

  private onStatus(s: AdapterStatus): void {
    this.statuses.set(s.platform, s);
    this.out.statuses(this.statusList());
  }

  statusList(): AdapterStatus[] { return [...this.statuses.values()]; }

  /** Cleans and keeps one message; returns it, or null when it was empty or a repeat. */
  ingest(m: IncomingChat): StreamChatMessage | null {
    const text = cleanText(m.text);
    if (!text) return null;
    if (m.externalId) {
      const key = `${m.platform}:${m.externalId}`;
      if (this.seen.has(key)) return null;
      this.seen.add(key);
      if (this.seen.size > SEEN_CAP) this.seen.delete(this.seen.values().next().value as string);
    }
    const now = this.timers.now();
    const at = typeof m.at === 'number' && Number.isFinite(m.at) && Math.abs(m.at - now) < 3_600_000 ? m.at : now;
    const msg: StreamChatMessage = {
      id: this.newId(), platform: m.platform, author: cleanAuthor(m.author), text, masked: maskProfanity(text), at,
      badges: (m.badges ?? []).slice(0, 4).map((b) => cleanLine(b, 12)).filter(Boolean), hidden: false,
    };
    this.buffer.push(msg);
    this.pending.push(msg);
    this.scheduleFlush();
    return msg;
  }

  private scheduleFlush(): void {
    if (this.flushCancel) return;
    this.flushCancel = this.timers.later(FLUSH_MS, () => { this.flushCancel = null; this.flush(); });
  }

  /** Sends what is waiting; anything over one batch waits for the next tick. */
  flush(): void {
    if (!this.pending.length) return;
    // Only the newest MAX_BATCH of a burst are pushed live; older ones are still in the snapshot.
    const batch = this.pending.slice(-MAX_BATCH);
    this.pending = [];
    this.out.messages(batch);
  }

  find(id: string): StreamChatMessage | undefined { return this.buffer.find((m) => m.id === id); }

  setHidden(id: string, hidden: boolean): StreamChatMessage | null {
    const m = this.find(id);
    if (!m) return null;
    m.hidden = hidden;
    return m;
  }

  adapter(platform: ChatPlatform): ChatAdapter | undefined { return this.adapters.get(platform); }

  snapshot(): HubSnapshot {
    return { messages: this.buffer.toArray(), statuses: this.statusList(), mask: this.mask };
  }
}

/** The text that goes on stream or into the panel's "as shown" preview: masked when the mask is on. */
export const shownText = (m: StreamChatMessage, mask: boolean): string => (mask ? m.masked : m.text);
