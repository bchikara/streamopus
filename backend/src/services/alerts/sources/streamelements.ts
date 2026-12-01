import crypto from 'crypto';
import type { AlertSourceAdapter, AlertSourceContext, RawAlert } from '../sources';
import { backoffMs, num, parseJson, rec, SourceAuthError, sleep, str, textOf, type Timers, type WsFactory } from './common';

/**
 * StreamElements alerts through Astro, its WebSocket gateway. The host
 * pastes the JWT token from StreamElements (Account > Channels > Show
 * secrets). Cue subscribes to `channel.activities` for the channel the JWT
 * names, then reads `message` frames with one activity each (tip, follow,
 * subscriber, cheer, raid). A `reconnect` frame or a dropped socket is
 * followed by a fresh connect and subscribe, with backoff; an
 * `err_unauthorized` answer stops the source with "Reconnect".
 * OWNER-CONFIRM: address, frame shapes and the JWT `channel` claim per
 * docs.streamelements.com (Astro) on 2026-11-27.
 */

export const ASTRO_URL = 'wss://astro.streamelements.com';

export interface StreamElementsDeps {
  ws: WsFactory;
  timers: Timers;
  /** The pasted JWT (opened from its sealed copy). */
  token: (accountId: string) => Promise<string>;
  nonce?: () => string;
}

/** The channel id inside a StreamElements JWT (payload claim `channel`), or '' when it is not one. Not verified: Astro checks it. */
export function channelOfJwt(jwt: string): string {
  const parts = jwt.trim().split('.');
  if (parts.length !== 3) return '';
  const payload = rec(parseJson(Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')));
  const channel = str(payload.channel);
  return /^[A-Za-z0-9]{6,64}$/.test(channel) ? channel : '';
}

/** One Astro channel.activities message into a raw alert. */
export function mapStreamElementsActivity(activity: unknown): RawAlert | null {
  const a = rec(activity);
  const d = rec(a.data);
  const name = str(d.displayName) || str(d.username) || str(d.name);
  const eventId = str(a._id) || str(a.activityId) || undefined;
  const message = str(d.message) || undefined;
  switch (str(a.type)) {
    case 'tip': return { kind: 'tip', name, amount: num(d.amount), currency: str(d.currency) || undefined, message, eventId };
    case 'follow': return { kind: 'follow', name, eventId };
    case 'subscriber': {
      const gifted = d.gifted === true && str(d.sender);
      return { kind: 'subscribe', name: gifted ? str(d.sender) : name, amount: num(d.amount) ?? 1, message: gifted ? `Gifted a sub to ${name}` : message, eventId };
    }
    case 'cheer': return { kind: 'tip', name, amount: num(d.amount), message: message ?? `${str(d.amount)} bits`, eventId };
    case 'raid': return { kind: 'raid', name, amount: num(d.amount), eventId };
    default: return null;
  }
}

type Ending = 'lost' | 'refused' | 'stopped';

function astroSession(ctx: AlertSourceContext, deps: StreamElementsDeps, url: string, jwt: string): Promise<{ ending: Ending; joined: boolean }> {
  return new Promise((resolve) => {
    const ws = deps.ws(url);
    const nonce = deps.nonce?.() ?? crypto.randomUUID();
    let joined = false;
    let settled = false;
    const finish = (ending: Ending) => {
      if (settled) return;
      settled = true;
      ctx.signal.removeEventListener('abort', onAbort);
      ws.onclose = null;
      ws.close(1000);
      resolve({ ending, joined });
    };
    const onAbort = () => finish('stopped');
    ctx.signal.addEventListener('abort', onAbort, { once: true });
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'subscribe', nonce, data: { topic: 'channel.activities', room: channelOfJwt(jwt), token: jwt, token_type: 'jwt' } }));
    };
    ws.onmessage = (ev) => {
      const msg = rec(parseJson(textOf(ev.data)));
      const type = str(msg.type);
      if (type === 'response' && str(msg.nonce) === nonce) {
        if (msg.error) { finish('refused'); return; }
        joined = true;
        ctx.status({ state: 'listening' });
      } else if (type === 'message' && str(msg.topic) === 'channel.activities') {
        const raw = mapStreamElementsActivity(msg.data);
        if (raw) ctx.emit(raw);
      } else if (type === 'reconnect') finish('lost');
    };
    ws.onclose = () => finish('lost');
    ws.onerror = () => undefined;
  });
}

export function streamElementsAdapter(deps: StreamElementsDeps, url = ASTRO_URL): AlertSourceAdapter {
  return {
    platform: 'streamelements',
    async connect(ctx) {
      for (let attempt = 0; !ctx.signal.aborted; attempt++) {
        ctx.status({ state: attempt === 0 ? 'connecting' : 'retrying' });
        let jwt: string;
        try { jwt = await deps.token(ctx.accountId ?? ''); } catch (error) {
          ctx.status({ state: 'reconnect', note: error instanceof SourceAuthError ? error.message : 'Cue could not read the StreamElements token. Paste it again in Settings > Alert sources.' });
          return;
        }
        const { ending, joined } = await astroSession(ctx, deps, url, jwt);
        if (ending === 'stopped' || ctx.signal.aborted) return;
        if (ending === 'refused') {
          ctx.status({ state: 'reconnect', note: 'StreamElements did not accept the JWT token. Paste a new one in Settings > Alert sources.' });
          return;
        }
        if (joined) attempt = 0;
        await sleep(backoffMs(attempt), ctx.signal, deps.timers);
      }
    },
  };
}
