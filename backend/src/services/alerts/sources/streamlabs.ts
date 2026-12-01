import type { AlertSourceAdapter, AlertSourceContext, RawAlert } from '../sources';
import { backoffMs, num, parseJson, rec, SourceAuthError, sleep, str, textOf, type Timers, type WsFactory } from './common';

/**
 * Streamlabs alerts through its Socket API: the host pastes the socket token
 * from Streamlabs (Settings > API settings > API tokens). The server speaks
 * socket.io v2 (Engine.IO 3), so Cue opens the WebSocket transport directly:
 * `0{...pingInterval}` opens, `40` joins, Cue sends `2` every pingInterval and
 * expects `3`, events arrive as `42["event",{type, for, message:[...]}]`.
 * Streamlabs also forwards the host's Twitch and YouTube events (for:
 * twitch_account / youtube_account); those repeat what the Twitch and YouTube
 * sources send, which the de-duplication drops.
 * OWNER-CONFIRM: address and event shapes per dev.streamlabs.com Socket API.
 */

export const STREAMLABS_URL = 'wss://sockets.streamlabs.com/socket.io/';

export interface StreamlabsDeps {
  ws: WsFactory;
  timers: Timers;
  /** The pasted socket token (opened from its sealed copy). */
  token: (accountId: string) => Promise<string>;
}

export const streamlabsUrl = (token: string, base = STREAMLABS_URL): string => `${base}?token=${encodeURIComponent(token)}&EIO=3&transport=websocket`;

/** One Streamlabs event into raw alerts (an event carries a list of messages). */
export function mapStreamlabsEvent(body: unknown): RawAlert[] {
  const b = rec(body);
  const type = str(b.type);
  const list = Array.isArray(b.message) ? b.message : [];
  const out: RawAlert[] = [];
  for (const item of list) {
    const m = rec(item);
    const name = str(m.name) || str(m.from) || str(m.display_name);
    const id = str(m._id) || str(m.id) || str(b.event_id) || undefined;
    const message = str(m.message) || undefined;
    const raw = mapOne(type, m, name, message);
    if (raw) out.push({ ...raw, eventId: id });
  }
  return out;
}

function mapOne(type: string, m: Record<string, unknown>, name: string, message?: string): RawAlert | null {
  switch (type) {
    case 'donation': return { kind: 'tip', name, amount: num(m.amount), currency: str(m.currency) || undefined, message };
    case 'follow': return { kind: 'follow', name };
    case 'subscription':
    case 'resub': return { kind: 'subscribe', name, amount: num(m.months) ?? 1, message };
    case 'bits': return { kind: 'tip', name, amount: num(m.amount), message: message ?? `${str(m.amount)} bits` };
    case 'superchat': {
      const micros = num(m.amount);
      return { kind: 'tip', name, amount: micros !== undefined ? micros / 1_000_000 : undefined, currency: str(m.currency) || undefined, message: str(m.comment) || message };
    }
    case 'raid': return { kind: 'raid', name, amount: num(m.raiders) ?? num(m.viewers) };
    default: return null;
  }
}

type Ending = 'lost' | 'refused' | 'stopped';

/** One socket: resolves when it closes. A close before the join counts as the token being refused. */
function streamlabsSession(ctx: AlertSourceContext, deps: StreamlabsDeps, url: string): Promise<{ ending: Ending; joined: boolean }> {
  return new Promise((resolve) => {
    const ws = deps.ws(url);
    let pinger: unknown = null;
    let joined = false;
    let settled = false;
    const finish = (ending: Ending) => {
      if (settled) return;
      settled = true;
      deps.timers.clear(pinger);
      ctx.signal.removeEventListener('abort', onAbort);
      ws.onclose = null;
      ws.close(1000);
      resolve({ ending, joined });
    };
    const onAbort = () => finish('stopped');
    ctx.signal.addEventListener('abort', onAbort, { once: true });
    const ping = (every: number) => { pinger = deps.timers.set(() => { ws.send('2'); ping(every); }, every); };
    ws.onmessage = (ev) => {
      const text = textOf(ev.data);
      if (text.startsWith('0')) ping(Math.max(5000, num(rec(parseJson(text.slice(1))).pingInterval) ?? 25_000));
      else if (text === '40') { joined = true; ctx.status({ state: 'listening' }); }
      else if (text.startsWith('44')) finish('refused');
      else if (text.startsWith('42')) {
        const arr = parseJson(text.slice(2));
        if (Array.isArray(arr) && arr[0] === 'event') for (const raw of mapStreamlabsEvent(arr[1])) ctx.emit(raw);
      }
    };
    ws.onclose = () => finish(joined ? 'lost' : 'refused');
    ws.onerror = () => undefined;
  });
}

export function streamlabsAdapter(deps: StreamlabsDeps, base = STREAMLABS_URL): AlertSourceAdapter {
  return {
    platform: 'streamlabs',
    async connect(ctx) {
      let refusals = 0;
      for (let attempt = 0; !ctx.signal.aborted; attempt++) {
        ctx.status({ state: attempt === 0 ? 'connecting' : 'retrying' });
        let token: string;
        try { token = await deps.token(ctx.accountId ?? ''); } catch (error) {
          ctx.status({ state: 'reconnect', note: error instanceof SourceAuthError ? error.message : 'Cue could not read the Streamlabs token. Paste it again in Settings > Alert sources.' });
          return;
        }
        const { ending, joined } = await streamlabsSession(ctx, deps, streamlabsUrl(token, base));
        if (ending === 'stopped' || ctx.signal.aborted) return;
        if (joined) { attempt = 0; refusals = 0; }
        // Three closes in a row before joining: the token is wrong or was replaced in Streamlabs.
        if (ending === 'refused' && ++refusals >= 3) {
          ctx.status({ state: 'reconnect', note: 'Streamlabs did not accept the socket token. Paste a new one in Settings > Alert sources.' });
          return;
        }
        await sleep(backoffMs(attempt), ctx.signal, deps.timers);
      }
    },
  };
}
