import { YT_API } from '../social/youtubeApi';
import type { Http } from '../social/types';
import { logger } from '../../utils/logger';
import { SourceAuthError } from '../alerts/sources/common';
import {
  alertsIn, allowed, BACKLOG_ITEMS, charge, classify, findWaitMs, pageEnded, readWaitMs, resumeAfterReset, retryWaitMs, YT_READ_UNITS,
  type Outcome, type Pace, type ReaderBudget,
} from './policy';
import type { BusMsg, ChatKind, ReaderEvent, Want } from './types';
import { pacificDay } from '../social/quota';

/**
 * The one reader of a broadcast's live chat (per session and channel), run
 * only by the instance holding the lease (hub.ts). It finds the channel's
 * active broadcast (liveBroadcasts.list, 1 unit), then reads its chat
 * (liveChatMessages.list, 5 units) whenever a listening kind is due
 * (policy.ts), and hands each page to every listener through `publish`.
 * Who listens is read from `wants` before every call, so it starts and stops
 * with either feature. Where it is in the chat (chat id, page token, the last
 * few items) is saved after each read, so another instance taking the lease
 * carries on without replaying anything.
 */

export interface SavedState { chatId: string; pageToken: string; recent: unknown[] }

export interface ReaderIo {
  wants: () => Promise<Want[]>;
  publish: (msg: BusMsg) => void;
  load: () => Promise<SavedState | null>;
  save: (s: SavedState) => Promise<void>;
  /** Nobody listens any more: the hub stops the reader and lets go of the lease. */
  onIdle: () => void;
}

export interface ReaderDeps extends ReaderIo {
  accountId: string;
  http: Http;
  /** A working token for the channel; `force` refreshes. Throws SourceAuthError when it is gone. */
  token: (accountId: string, force?: boolean) => Promise<string>;
  budget: ReaderBudget;
  pace: Pace;
  now: () => number;
  wait: (ms: number, run: () => void) => () => void;
}

type Call = { outcome: 'ok'; body: Record<string, unknown> } | { outcome: Exclude<Outcome, 'ok'>; note?: string };

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const KINDS: ChatKind[] = ['chat', 'alerts'];

export class SharedChatReader {
  private chatId = '';
  private pageToken = '';
  private recent: unknown[] = [];
  private loaded = false;
  /** Kinds listening now, with the earliest start among their consumers. */
  private listening = new Map<ChatKind, number>();
  private due = new Map<ChatKind, number>();
  /** Kinds this reader has stopped serving (chat paused or ended, token refused) until their want goes away. */
  private done = new Set<ChatKind>();
  private told = new Map<ChatKind, string>();
  private quiet = 0;
  private alertsFound = 0;
  private tries = 0;
  private cancel: (() => void) | null = null;
  private busy = false;
  private stopped = false;

  /** Calls made, for the checks. */
  calls = 0;

  constructor(private deps: ReaderDeps) {}

  start(): void { this.schedule(0); }

  stop(): void {
    this.stopped = true;
    this.cancel?.();
    this.cancel = null;
  }

  /** Who listens may have changed: look now (unless a call is under way). */
  poke(): void {
    if (this.stopped || this.busy) return;
    this.cancel?.();
    this.schedule(0);
  }

  private schedule(ms: number): void {
    if (this.stopped) return;
    this.cancel = this.deps.wait(ms, () => { this.cancel = null; void this.tick(); });
  }

  private async tick(): Promise<void> {
    if (this.stopped || this.busy) return;
    this.busy = true;
    try {
      await this.step();
    } catch (error) {
      logger.warn('YouTube chat reader failed', { error: (error as Error).message });
      this.retryAll();
    } finally {
      this.busy = false;
      if (!this.stopped) this.schedule(this.nextWake());
    }
  }

  private async step(): Promise<void> {
    if (!this.loaded) await this.restore();
    const wants = await this.deps.wants();
    if (this.stopped) return;
    if (!wants.length) { this.stop(); this.deps.onIdle(); return; }
    this.sync(wants);
    const now = this.deps.now();
    const due = [...this.listening.keys()].filter((k) => (this.due.get(k) ?? 0) <= now);
    if (!due.length) return;
    const cost = this.chatId ? YT_READ_UNITS.list : YT_READ_UNITS.broadcasts;
    const payers = await this.gate(due, cost, now);
    if (!payers.length) return;
    if (this.chatId) await this.read(payers);
    else await this.find(payers);
  }

  private async restore(): Promise<void> {
    this.loaded = true;
    const s = await this.deps.load().catch(() => null);
    if (!s || typeof s.chatId !== 'string') return;
    this.chatId = s.chatId;
    this.pageToken = typeof s.pageToken === 'string' ? s.pageToken : '';
    this.recent = Array.isArray(s.recent) ? s.recent.slice(-BACKLOG_ITEMS) : [];
  }

  /** Follows who listens: a new kind is due at once (a late stream chat gets the last few items); a kind that left is forgotten. */
  private sync(wants: Want[]): void {
    const kinds = new Map<ChatKind, number>();
    for (const w of wants) kinds.set(w.kind, Math.min(kinds.get(w.kind) ?? w.since, w.since));
    for (const k of KINDS) {
      if (!kinds.has(k)) { this.done.delete(k); this.listening.delete(k); this.due.delete(k); this.told.delete(k); continue; }
      if (this.done.has(k)) continue;
      const since = kinds.get(k) ?? 0;
      if (!this.listening.has(k)) this.join(k);
      this.listening.set(k, since);
    }
  }

  private join(k: ChatKind): void {
    this.due.set(k, this.deps.now());
    this.told.delete(k);
    if (k === 'chat' && this.chatId && this.recent.length) {
      this.deps.publish({ t: 'page', chatId: this.chatId, items: this.recent, first: false, backlog: true });
    }
  }

  /** The due kinds whose own quota rule allows the call; the others pause. */
  private async gate(due: ChatKind[], cost: number, now: number): Promise<ChatKind[]> {
    const out: ChatKind[] = [];
    for (const k of due) {
      const v = await allowed(this.deps.budget, k, cost, now);
      if (v.ok) { out.push(k); continue; }
      this.tell(k, { state: 'over-budget', resumeAt: v.resumeAt });
      if (k === 'chat') this.finish(k);
      else this.due.set(k, Math.max(now + this.deps.pace.alertsFindMs, v.resumeAt));
    }
    return out;
  }

  private async call(url: string, cost: number, payers: ChatKind[]): Promise<Call> {
    const { http, token, accountId, budget } = this.deps;
    const send = async (force: boolean) => http(url, { headers: { authorization: `Bearer ${await token(accountId, force)}` } });
    let res: Response;
    try {
      this.calls++;
      res = await send(false);
      await charge(budget, payers, cost, this.deps.now());
      if (res.status === 401) {
        this.calls++;
        res = await send(true);
        await charge(budget, payers, cost, this.deps.now());
      }
    } catch (error) {
      if (error instanceof SourceAuthError) return { outcome: 'auth', note: error.message };
      logger.warn('YouTube chat: no answer', { error: (error as Error).message });
      return { outcome: 'later' };
    }
    const body = rec(await res.json().catch(() => null));
    const outcome = classify(res.status, body);
    return outcome === 'ok' ? { outcome, body } : { outcome };
  }

  /** The channel's active broadcast; not live yet means each kind looks again on its own pace. */
  private async find(payers: ChatKind[]): Promise<void> {
    const r = await this.call(`${YT_API}/liveBroadcasts?part=snippet&broadcastStatus=active&broadcastType=all&maxResults=5`, YT_READ_UNITS.broadcasts, payers);
    if (r.outcome === 'quota' || r.outcome === 'auth') { await this.failed(r); return; }
    const now = this.deps.now();
    let chat = '';
    if (r.outcome === 'ok') {
      for (const b of Array.isArray(r.body.items) ? r.body.items : []) {
        const id = rec(rec(b).snippet).liveChatId;
        if (typeof id === 'string' && id) { chat = id; break; }
      }
    }
    if (!chat) {
      for (const k of payers) { this.tell(k, { state: 'waiting' }); this.due.set(k, now + findWaitMs(k, this.deps.pace)); }
      return;
    }
    this.chatId = chat;
    this.pageToken = '';
    this.recent = [];
    for (const k of this.listening.keys()) this.due.set(k, now);
  }

  /** One page of chat, to every listener. */
  private async read(payers: ChatKind[]): Promise<void> {
    const q = new URLSearchParams({ liveChatId: this.chatId, part: 'snippet,authorDetails', maxResults: '2000', ...(this.pageToken ? { pageToken: this.pageToken } : {}) });
    const r = await this.call(`${YT_API}/liveChat/messages?${q.toString()}`, YT_READ_UNITS.list, payers);
    if (r.outcome !== 'ok') { await this.failed(r); return; }
    const now = this.deps.now();
    const items = Array.isArray(r.body.items) ? (r.body.items as unknown[]) : [];
    const first = !this.pageToken;
    if (typeof r.body.nextPageToken === 'string') this.pageToken = r.body.nextPageToken;
    this.recent = [...this.recent, ...items].slice(-BACKLOG_ITEMS);
    this.tries = 0;
    for (const k of this.listening.keys()) this.tell(k, { state: 'listening', chatId: this.chatId });
    this.deps.publish({ t: 'page', chatId: this.chatId, items, first, backlog: false });
    this.pace(payers, items, typeof r.body.pollingIntervalMillis === 'number' ? r.body.pollingIntervalMillis : undefined, now);
    if (pageEnded(r.body, items)) { this.ended('The YouTube broadcast has ended.'); return; }
    await this.deps.save({ chatId: this.chatId, pageToken: this.pageToken, recent: this.recent }).catch(() => undefined);
  }

  /** The next due time of each kind that paid for this read; the alerts' quiet count over every page since their last read. */
  private pace(payers: ChatKind[], items: unknown[], pim: number | undefined, now: number): void {
    const since = this.listening.get('alerts');
    if (since !== undefined) this.alertsFound += alertsIn(items, since).length;
    if (payers.includes('alerts')) {
      this.quiet = this.alertsFound ? 0 : this.quiet + 1;
      this.alertsFound = 0;
    }
    for (const k of payers) this.due.set(k, now + readWaitMs(k, pim, this.deps.pace, this.quiet));
  }

  /** The chat is over: the stream chat says so and stops; alerts wait for the next broadcast. */
  private ended(note: string): void {
    this.chatId = '';
    this.pageToken = '';
    this.recent = [];
    void this.deps.save({ chatId: '', pageToken: '', recent: [] }).catch(() => undefined);
    const now = this.deps.now();
    if (this.listening.has('chat')) { this.tell('chat', { state: 'ended', note }); this.finish('chat'); }
    if (this.listening.has('alerts')) { this.tell('alerts', { state: 'waiting' }); this.due.set('alerts', now + this.deps.pace.alertsFindMs); }
  }

  private async failed(r: Exclude<Call, { outcome: 'ok' }>): Promise<void> {
    const now = this.deps.now();
    switch (r.outcome) {
      case 'quota': {
        await this.deps.budget.project.exhaust(pacificDay(now), this.deps.budget.projectLimit);
        const resumeAt = resumeAfterReset(now);
        for (const k of this.listening.keys()) {
          this.tell(k, { state: 'quota', resumeAt });
          if (k === 'chat') this.finish(k); else this.due.set(k, resumeAt);
        }
        return;
      }
      case 'auth':
        for (const k of [...this.listening.keys()]) { this.tell(k, { state: 'refused', note: r.note }); this.finish(k); }
        return;
      case 'gone': this.ended('The YouTube chat has ended.'); return;
      case 'rate': case 'forbidden':
        // The stream chat stops as it always did (rate limit: paused; 403: refused); alerts try again later.
        if (this.listening.has('chat')) { this.tell('chat', { state: r.outcome === 'rate' ? 'quota' : 'refused' }); this.finish('chat'); }
        if (this.listening.has('alerts')) this.retry('alerts', now);
        return;
      default: this.retryAll();
    }
  }

  private retryAll(): void {
    const now = this.deps.now();
    for (const k of this.listening.keys()) this.retry(k, now);
  }

  private retry(k: ChatKind, now: number): void {
    if (k === 'alerts') this.tries++;
    this.tell(k, { state: 'retrying' });
    this.due.set(k, now + retryWaitMs(k, this.tries, this.deps.pace));
  }

  private finish(k: ChatKind): void {
    this.done.add(k);
    this.listening.delete(k);
    this.due.delete(k);
  }

  /** Tells one kind what happened, once per change. */
  private tell(k: ChatKind, ev: ReaderEvent): void {
    const key = `${ev.state}|${ev.note ?? ''}|${ev.chatId ?? ''}`;
    if (this.told.get(k) === key) return;
    this.told.set(k, key);
    this.deps.publish({ t: 'event', kind: k, ev });
  }

  private nextWake(): number {
    const now = this.deps.now();
    let at = now + this.deps.pace.wantsCheckMs;
    for (const k of this.listening.keys()) at = Math.min(at, this.due.get(k) ?? now);
    return Math.max(0, at - now);
  }
}
