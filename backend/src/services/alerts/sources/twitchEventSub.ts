import { logger } from '../../../utils/logger';
import type { Http } from '../../social/types';
import type { AlertSourceAdapter, AlertSourceContext, RawAlert } from '../sources';
import { backoffMs, num, parseJson, rec, SourceAuthError, str, textOf, type Timers, type WsFactory, type WsLike } from './common';
import { helixHeaders } from './twitchAuth';

/**
 * Twitch alerts over EventSub WebSocket. Connect, wait for session_welcome,
 * create the subscriptions for that session id over Helix within Twitch's
 * 10 s window, then read notifications. A keepalive (or any message) is due
 * every keepalive_timeout_seconds; missing one means the socket is dead, so
 * Cue reconnects with backoff and subscribes again. session_reconnect hands a
 * new address: Cue opens it, waits for its welcome, then closes the old one
 * (subscriptions carry over, nothing is lost). A refused token is refreshed
 * once; refused again, the source shows "Reconnect" and stops.
 * OWNER-CONFIRM: message shapes and versions per dev.twitch.tv EventSub docs.
 */

export const TWITCH_WS_URL = 'wss://eventsub.wss.twitch.tv/ws';
export const TWITCH_SUBS_URL = 'https://api.twitch.tv/helix/eventsub/subscriptions';

export interface TwitchDeps {
  ws: WsFactory;
  http: Http;
  timers: Timers;
  clientId: string;
  /** A working token and the broadcaster's user id; `force` refreshes. Throws SourceAuthError when Twitch refuses. */
  token: (accountId: string, force?: boolean) => Promise<{ token: string; userId: string }>;
}

/** The subscriptions for one broadcaster. */
export function twitchSubscriptions(userId: string): Array<{ type: string; version: string; condition: Record<string, string> }> {
  const b = { broadcaster_user_id: userId };
  return [
    { type: 'channel.follow', version: '2', condition: { broadcaster_user_id: userId, moderator_user_id: userId } },
    { type: 'channel.subscribe', version: '1', condition: b },
    { type: 'channel.subscription.gift', version: '1', condition: b },
    { type: 'channel.subscription.message', version: '1', condition: b },
    { type: 'channel.cheer', version: '1', condition: b },
    { type: 'channel.raid', version: '1', condition: { to_broadcaster_user_id: userId } },
  ];
}

const who = (e: Record<string, unknown>, field = 'user_name'): string => (e.is_anonymous === true ? 'Anonymous' : str(e[field]) || str(e.user_login));

/** One EventSub notification event into a raw alert; null for events that are not alerts (a gifted sub's recipient). */
export function mapTwitchEvent(type: string, event: unknown): RawAlert | null {
  const e = rec(event);
  switch (type) {
    case 'channel.follow': return { kind: 'follow', name: who(e) };
    // Each recipient of a gift also arrives as channel.subscribe with is_gift; the gift event covers them once.
    case 'channel.subscribe': return e.is_gift === true ? null : { kind: 'subscribe', name: who(e), amount: 1 };
    case 'channel.subscription.gift': {
      const total = num(e.total) ?? 1;
      return { kind: 'subscribe', name: who(e), amount: total, message: `Gifted ${total} sub${total === 1 ? '' : 's'}` };
    }
    case 'channel.subscription.message': return { kind: 'subscribe', name: who(e), amount: num(e.cumulative_months) ?? 1, message: str(rec(e.message).text) || undefined };
    case 'channel.cheer': {
      const bits = num(e.bits) ?? 0;
      return { kind: 'tip', name: who(e), amount: bits, message: str(e.message) || `${bits} bits` };
    }
    case 'channel.raid': return { kind: 'raid', name: str(e.from_broadcaster_user_name) || str(e.from_broadcaster_user_login), amount: num(e.viewers) ?? 0 };
    default: return null;
  }
}

/** Creates every subscription for this socket session; a token Twitch refuses is refreshed once. */
export async function subscribeAll(deps: TwitchDeps, accountId: string, sessionId: string): Promise<number> {
  let auth = await deps.token(accountId);
  let made = 0;
  for (const sub of twitchSubscriptions(auth.userId)) {
    const send = (token: string) => deps.http(TWITCH_SUBS_URL, {
      method: 'POST', headers: { ...helixHeaders(deps.clientId, token), 'content-type': 'application/json' },
      body: JSON.stringify({ ...sub, transport: { method: 'websocket', session_id: sessionId } }),
    });
    let res = await send(auth.token);
    if (res.status === 401) {
      auth = await deps.token(accountId, true);
      res = await send(auth.token);
      if (res.status === 401) throw new SourceAuthError('Twitch no longer lets Cue read your alerts. Reconnect Twitch in Settings > Alert sources.');
    }
    if (res.status === 202 || res.status === 409) made++;
    else logger.warn('Twitch subscription not made', { type: sub.type, status: res.status });
  }
  return made;
}

type Ending = 'stopped' | 'lost' | 'auth';

/** One run of the adapter: sockets, keepalive watchdog, reconnect hand-over. */
class TwitchRun {
  private current: WsLike | null = null;
  private watchdog: unknown = null;
  private keepaliveMs = 15_000;
  private settle: ((e: Ending) => void) | null = null;
  /** The last session got as far as listening (so the next retry starts from a short wait). */
  listened = false;

  constructor(private ctx: AlertSourceContext, private deps: TwitchDeps) {}

  /** Opens a session at `url`; resolves when it ends (closed, silent, or refused). */
  session(url: string): Promise<Ending> {
    return new Promise((resolve) => {
      this.settle = (e) => { this.settle = null; this.disarm(); this.current?.close(1000); this.current = null; resolve(e); };
      if (this.ctx.signal.aborted) { this.settle('stopped'); return; }
      this.open(url, true);
    });
  }

  stop(): void { this.settle?.('stopped'); }

  private open(url: string, fresh: boolean): void {
    const ws = this.deps.ws(url);
    if (fresh) this.current = ws;
    ws.onmessage = (ev) => { void this.onMessage(ws, textOf(ev.data), fresh); };
    ws.onclose = () => { if (ws === this.current) this.settle?.('lost'); };
    ws.onerror = () => undefined;
  }

  private arm(): void {
    this.disarm();
    this.watchdog = this.deps.timers.set(() => { logger.info('Twitch EventSub went quiet; reconnecting'); this.settle?.('lost'); }, this.keepaliveMs);
  }

  private disarm(): void { this.deps.timers.clear(this.watchdog); this.watchdog = null; }

  private async onMessage(ws: WsLike, text: string, fresh: boolean): Promise<void> {
    const msg = rec(parseJson(text));
    const meta = rec(msg.metadata);
    const payload = rec(msg.payload);
    const type = str(meta.message_type);
    if (type === 'session_welcome') { await this.welcome(ws, rec(payload.session), fresh); return; }
    if (ws !== this.current) return;
    this.arm();
    if (type === 'notification') {
      const raw = mapTwitchEvent(str(rec(payload.subscription).type), payload.event);
      if (raw) this.ctx.emit({ ...raw, eventId: str(meta.message_id) || undefined });
    } else if (type === 'session_reconnect') {
      const next = str(rec(payload.session).reconnect_url);
      if (next.startsWith('wss://')) this.open(next, false);
    } else if (type === 'revocation') {
      const status = str(rec(payload.subscription).status);
      this.ctx.status({ state: 'reconnect', note: status === 'authorization_revoked' ? 'Twitch access was removed. Reconnect Twitch in Settings > Alert sources.' : 'Twitch stopped one of the alert feeds. Reconnect Twitch in Settings > Alert sources.' });
      if (status === 'authorization_revoked' || status === 'user_removed') this.settle?.('auth');
    }
  }

  private async welcome(ws: WsLike, session: Record<string, unknown>, fresh: boolean): Promise<void> {
    this.keepaliveMs = ((num(session.keepalive_timeout_seconds) ?? 10) + 5) * 1000;
    if (!fresh) {
      // Reconnect hand-over: the new socket takes over, the old one closes quietly.
      const old = this.current;
      this.current = ws;
      if (old) { old.onclose = null; old.close(1000); }
      this.arm();
      return;
    }
    this.arm();
    try {
      const made = await subscribeAll(this.deps, this.ctx.accountId ?? '', str(session.id));
      if (made === 0) { this.ctx.status({ state: 'error', note: 'Twitch did not accept any alert feed.' }); this.settle?.('lost'); return; }
      this.listened = true;
      this.ctx.status({ state: 'listening' });
    } catch (error) {
      if (error instanceof SourceAuthError) { this.ctx.status({ state: 'reconnect', note: error.message }); this.settle?.('auth'); return; }
      logger.warn('Twitch subscribe failed', { error: (error as Error).message });
      this.settle?.('lost');
    }
  }
}

export function twitchAdapter(deps: TwitchDeps, url = TWITCH_WS_URL): AlertSourceAdapter {
  return {
    platform: 'twitch',
    async connect(ctx) {
      const run = new TwitchRun(ctx, deps);
      ctx.signal.addEventListener('abort', () => run.stop(), { once: true });
      for (let attempt = 0; !ctx.signal.aborted; attempt++) {
        ctx.status({ state: attempt === 0 ? 'connecting' : 'retrying' });
        run.listened = false;
        const ending = await run.session(url);
        if (ending === 'auth' || ctx.signal.aborted) return;
        if (run.listened) attempt = 0;
        await new Promise<void>((r) => { const h = deps.timers.set(r, backoffMs(attempt)); ctx.signal.addEventListener('abort', () => { deps.timers.clear(h); r(); }, { once: true }); });
      }
    },
  };
}
