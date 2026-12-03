import { randomUUID } from 'node:crypto';
import { logger } from '../../utils/logger';
import { RingBuffer } from './ringBuffer';
import { cleanAuthor, cleanLine, cleanText, maskProfanity } from './sanitize';
import { HIGHLIGHT_KINDS, type AdapterStatus, type ChatAdapter, type ChatHighlight, type ChatPlatform, type IncomingChat, type Removed, type StreamChatMessage } from './types';

/**
 * One session's combined chat: the adapters feeding it, the newest messages
 * in a capped ring buffer, the newest paid and member events in their own
 * small buffer (so a busy chat never pushes a Super Chat out of the lane),
 * which ones the crew hid or removed, and the mask setting (masked with the
 * workspace's blocked words, `setMasker`). Every flushed message is also
 * handed to `keep` (saved with the take, persist.ts). New messages reach the crew in
 * batches, at most one push every FLUSH_MS and at most MAX_BATCH messages a
 * push (a raid on Twitch can be hundreds a second; the rest stay in the
 * buffer and the panel can ask for the snapshot). Statuses push at once.
 */

export const BUFFER_CAP = 500;
export const FLUSH_MS = 500;
export const MAX_BATCH = 50;
export const HIGHLIGHT_CAP = 30;
const SEEN_CAP = 2_000;

export interface HubOut {
  messages: (batch: StreamChatMessage[]) => void;
  statuses: (list: AdapterStatus[]) => void;
  /** Every message of a flush, not only the newest batch (to save them). */
  keep?: (all: StreamChatMessage[]) => void;
}

export interface HubSnapshot {
  messages: StreamChatMessage[];
  highlights: StreamChatMessage[];
  statuses: AdapterStatus[];
  mask: boolean;
}

/** A highlight from an adapter, checked and cleaned (the label goes on screen in the lane). */
function cleanHighlight(h: ChatHighlight | undefined): ChatHighlight | undefined {
  if (!h || !(HIGHLIGHT_KINDS as readonly string[]).includes(h.kind)) return undefined;
  const label = cleanLine(h.label, 60);
  if (!label) return undefined;
  const amount = typeof h.amount === 'number' && Number.isFinite(h.amount) && h.amount >= 0 ? h.amount : undefined;
  const currency = typeof h.currency === 'string' && /^[A-Z]{3}$/.test(h.currency) ? h.currency : undefined;
  return { kind: h.kind, label, ...(amount !== undefined ? { amount } : {}), ...(currency ? { currency } : {}) };
}

const platformId = (v: unknown): string | undefined => (typeof v === 'string' && /^[\w.:-]{1,128}$/.test(v) ? v : undefined);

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
  private lane = new RingBuffer<StreamChatMessage>(HIGHLIGHT_CAP);
  private masker: (text: string) => string = maskProfanity;
  private adapters = new Map<ChatPlatform, ChatAdapter>();
  private statuses = new Map<ChatPlatform, AdapterStatus>();
  private seen = new Set<string>();
  private pending: StreamChatMessage[] = [];
  /** Pending messages read back from before the hub opened: shown, never saved with the take again. */
  private noKeep = new Set<string>();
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

  /** Stops the adapters only (this instance stopped leading); the buffer stays. */
  detach(): void {
    for (const a of this.adapters.values()) {
      try { a.stop(); } catch (error) { logger.warn('Stream chat adapter did not stop cleanly', { platform: a.platform, error: (error as Error).message }); }
    }
    this.adapters.clear();
  }

  stop(): void {
    this.detach();
    this.flushCancel?.();
    this.flushCancel = null;
    this.pending = [];
    this.noKeep.clear();
    this.buffer.clear();
    this.lane.clear();
    this.seen.clear();
  }

  /** The workspace's blocked words: new messages are masked with them. */
  setMasker(masker: (text: string) => string): void { this.masker = masker; }

  hasAdapters(): boolean { return this.adapters.size > 0; }

  private onStatus(s: AdapterStatus): void {
    this.statuses.set(s.platform, s);
    this.out.statuses(this.statusList());
  }

  statusList(): AdapterStatus[] { return [...this.statuses.values()]; }

  /** Cleans and keeps one message; returns it, or null when it was empty or a repeat. `backlog`: read back from storage, so not saved again. */
  ingest(m: IncomingChat, backlog = false): StreamChatMessage | null {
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
    const highlight = cleanHighlight(m.highlight);
    const externalId = platformId(m.externalId);
    const authorId = platformId(m.authorId);
    const msg: StreamChatMessage = {
      id: this.newId(), platform: m.platform, author: cleanAuthor(m.author), text, masked: this.masker(text), at,
      badges: (m.badges ?? []).slice(0, 4).map((b) => cleanLine(b, 12)).filter(Boolean), hidden: false,
      ...(externalId ? { externalId } : {}), ...(authorId ? { authorId } : {}), ...(highlight ? { highlight } : {}),
    };
    this.buffer.push(msg);
    if (highlight) this.lane.push(msg);
    this.pending.push(msg);
    if (backlog) this.noKeep.add(msg.id);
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
    const all = this.pending;
    const batch = all.slice(-MAX_BATCH);
    this.pending = [];
    this.out.messages(batch);
    const keep = this.noKeep.size ? all.filter((m) => !this.noKeep.has(m.id)) : all;
    this.noKeep.clear();
    if (keep.length) this.out.keep?.(keep);
  }

  find(id: string): StreamChatMessage | undefined { return this.buffer.find((m) => m.id === id) ?? this.lane.find((m) => m.id === id); }

  /** The message a platform knows by its own id (the watch page's stored line id). */
  findExternal(platform: ChatPlatform, externalId: string): StreamChatMessage | undefined {
    return this.buffer.find((m) => m.platform === platform && m.externalId === externalId);
  }

  setHidden(id: string, hidden: boolean): StreamChatMessage | null {
    const m = this.find(id);
    if (!m) return null;
    m.hidden = hidden;
    return m;
  }

  setRemoved(id: string, removed: Removed): StreamChatMessage | null {
    const m = this.find(id) ?? this.lane.find((x) => x.id === id);
    if (!m) return null;
    m.removed = removed;
    return m;
  }

  adapter(platform: ChatPlatform): ChatAdapter | undefined { return this.adapters.get(platform); }

  snapshot(): HubSnapshot {
    return { messages: this.buffer.toArray(), highlights: this.lane.toArray(), statuses: this.statusList(), mask: this.mask };
  }

  /** Takes a snapshot written by the instance that leads (this one follows). */
  adopt(snap: Pick<HubSnapshot, 'statuses' | 'mask'>): void {
    this.statuses = new Map(snap.statuses.map((s) => [s.platform, s]));
    this.mask = snap.mask;
  }
}

/** The text that goes on stream or into the panel's "as shown" preview: masked when the mask is on. */
export const shownText = (m: StreamChatMessage, mask: boolean): string => (mask ? m.masked : m.text);
