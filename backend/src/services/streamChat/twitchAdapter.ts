import { logger } from '../../utils/logger';
import { twitchBits, twitchNotice } from './highlights';
import { NO_MOD, type AdapterContext, type AdapterStatus, type ChatAdapter, type IncomingChat, type ModAbility, type ModAction, type ModResult, type StreamChatMessage } from './types';

/**
 * Twitch chat over IRC on WebSocket (wss://irc-ws.chat.twitch.tv). Reading
 * needs no account: the anonymous `justinfan` login may join any channel.
 * Sending needs a user token with chat:edit; without one, replies stay off
 * with that reason. Tags (display name, badges, message id) come with
 * CAP REQ twitch.tv/tags. PING is answered with PONG; a dropped socket
 * reconnects with a growing wait. Bits (the `bits` tag) and subs or gifts
 * (USERNOTICE) become highlights (highlights.ts). Moderation goes over Helix
 * with the broadcaster's connected Twitch account (twitchModeration.ts),
 * never over IRC.
 */

export const TWITCH_IRC = 'wss://irc-ws.chat.twitch.tv:443';

/** The little of a WebSocket this adapter uses, so checks can pass a fake. */
export interface IrcSocket {
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
}

export interface TwitchChatDeps {
  channel: string;
  /** Login and oauth token for sending; absent: read-only anonymous. */
  login?: string;
  token?: string;
  open?: (url: string) => IrcSocket;
  wait?: (ms: number, run: () => void) => () => void;
  /** Delete, timeout and ban through Helix, or why not (twitchModeration.ts). */
  mod?: TwitchModerator;
}

/** Moderation of one channel's chat, built from the connected account. */
export interface TwitchModerator {
  ability: ModAbility;
  run(m: StreamChatMessage, action: ModAction, seconds?: number): Promise<ModResult>;
}

const REPLY_OFF = 'Replying on Twitch needs your Twitch account connected with chat permission.';

const defaultOpen = (url: string): IrcSocket => new WebSocket(url) as unknown as IrcSocket;
const defaultWait = (ms: number, run: () => void): (() => void) => {
  const t = setTimeout(run, ms);
  t.unref?.();
  return () => clearTimeout(t);
};

/** IRCv3 tags: `@a=b;c=d` -> {a: 'b', c: 'd'}, with the escapes undone. */
function readTags(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of raw.split(';')) {
    const i = pair.indexOf('=');
    if (i <= 0) continue;
    out[pair.slice(0, i)] = pair.slice(i + 1).replace(/\\s/g, ' ').replace(/\\:/g, ';').replace(/\\\\/g, '\\');
  }
  return out;
}

const BADGE_NAMES: Record<string, string> = { broadcaster: 'Owner', moderator: 'Mod', subscriber: 'Sub', vip: 'VIP' };

/** A USERNOTICE (sub, resub, gift) with its highlight; the viewer's words when they wrote some, else the event. */
function readNotice(line: string): IncomingChat | null {
  const m = /^@(\S+) :\S+ USERNOTICE #\S+(?: :(.*))?$/.exec(line);
  if (!m) return null;
  const tags = readTags(m[1]);
  const name = tags['display-name'] || tags.login || 'Viewer';
  const highlight = twitchNotice(tags, name, m[2] ?? '');
  if (!highlight) return null;
  const at = Number(tags['tmi-sent-ts']);
  return {
    platform: 'twitch', externalId: tags.id || undefined, author: name, text: m[2] || highlight.label, at: Number.isFinite(at) && at > 0 ? at : undefined,
    badges: [], highlight, ...(tags['user-id'] ? { authorId: tags['user-id'] } : {}),
  };
}

/** One IRC line as a chat message; null for anything else (joins, notices, pings). */
export function readIrcLine(line: string): IncomingChat | null {
  const m = /^(?:@(\S+) )?:([^!\s]+)!\S+ PRIVMSG #\S+ :(.*)$/.exec(line);
  if (!m) return readNotice(line);
  const tags = m[1] ? readTags(m[1]) : {};
  let text = m[3];
  // /me actions arrive wrapped in CTCP ACTION.
  const action = /^\u0001ACTION (.*)\u0001$/.exec(text);
  if (action) text = action[1];
  const badges = (tags.badges ?? '').split(',').map((b) => BADGE_NAMES[b.split('/')[0]]).filter((b): b is string => Boolean(b));
  const at = Number(tags['tmi-sent-ts']);
  const author = tags['display-name'] || m[2];
  const highlight = twitchBits(tags, author, text);
  return {
    platform: 'twitch', externalId: tags.id || undefined, author, text, at: Number.isFinite(at) && at > 0 ? at : undefined, badges,
    ...(tags['user-id'] ? { authorId: tags['user-id'] } : {}), ...(highlight ? { highlight } : {}),
  };
}

/** A Twitch channel login: letters, digits, underscore, 3 to 25 characters (a few old ones are 3). */
export const validChannel = (s: string): boolean => /^[a-z0-9_]{3,25}$/.test(s);

export class TwitchChatAdapter implements ChatAdapter {
  readonly platform = 'twitch' as const;
  private status: AdapterStatus;
  private ctx: AdapterContext | null = null;
  private sock: IrcSocket | null = null;
  private stopped = false;
  private retries = 0;
  private cancel: (() => void) | null = null;
  private channel: string;

  constructor(private deps: TwitchChatDeps) {
    this.channel = deps.channel.toLowerCase().replace(/^#/, '');
    this.status = this.make('connecting', '');
  }

  private writable(): boolean { return Boolean(this.deps.login && this.deps.token); }

  private make(state: AdapterStatus['state'], reason: string): AdapterStatus {
    const canReply = state === 'connected' && this.writable();
    return { platform: 'twitch', state, reason, canReply, replyReason: canReply ? '' : this.writable() ? reason || 'Not connected.' : REPLY_OFF, mod: this.modAbility(state, reason) };
  }

  private modAbility(state: AdapterStatus['state'], reason: string): ModAbility {
    const mod = this.deps.mod;
    if (!mod) return NO_MOD('Moderating Twitch chat needs your Twitch account connected.');
    if (state !== 'connected' && (mod.ability.delete || mod.ability.ban)) return NO_MOD(reason || 'Not connected.');
    return mod.ability;
  }

  private set(state: AdapterStatus['state'], reason: string): void {
    this.status = this.make(state, reason);
    this.ctx?.status(this.status);
  }

  current(): AdapterStatus { return this.status; }

  start(ctx: AdapterContext): void {
    this.ctx = ctx;
    this.stopped = false;
    if (!validChannel(this.channel)) { this.set('not-connected', 'That Twitch channel name does not look right.'); return; }
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.cancel?.();
    this.cancel = null;
    const s = this.sock;
    this.sock = null;
    if (s) { s.onclose = null; try { s.close(); } catch { /* already closed */ } }
  }

  private connect(): void {
    this.set('connecting', '');
    const s = (this.deps.open ?? defaultOpen)(TWITCH_IRC);
    this.sock = s;
    s.onopen = () => {
      s.send('CAP REQ :twitch.tv/tags');
      s.send(`PASS ${this.writable() ? `oauth:${String(this.deps.token).replace(/^oauth:/, '')}` : 'SCHMOOPIIE'}`);
      s.send(`NICK ${this.writable() ? String(this.deps.login).toLowerCase() : `justinfan${10000 + Math.floor(Math.random() * 80000)}`}`);
      s.send(`JOIN #${this.channel}`);
    };
    s.onmessage = (ev) => { if (typeof ev.data === 'string') this.onData(ev.data); };
    s.onerror = () => { logger.debug('Twitch chat socket error', { channel: this.channel }); };
    s.onclose = () => { this.dropped(); };
  }

  private onData(data: string): void {
    for (const line of data.split('\r\n')) {
      if (!line) continue;
      if (line.startsWith('PING')) { this.sock?.send(`PONG${line.slice(4)}`); continue; }
      if (/ JOIN #/.test(line) || / 366 /.test(line)) {
        this.retries = 0;
        if (this.status.state !== 'connected') this.set('connected', '');
        continue;
      }
      if (/ NOTICE \* :Login (authentication failed|unsuccessful)/.test(line)) { this.set('failed', 'Twitch refused the login. Reconnect Twitch.'); this.stop(); return; }
      const m = readIrcLine(line);
      if (m) this.ctx?.push(m);
    }
  }

  private dropped(): void {
    this.sock = null;
    if (this.stopped) return;
    this.retries += 1;
    const ms = Math.min(60_000, 1_000 * 2 ** Math.min(6, this.retries));
    this.set('connecting', 'Lost the Twitch chat. Reconnecting.');
    this.cancel = (this.deps.wait ?? defaultWait)(ms, () => { if (!this.stopped) this.connect(); });
  }

  async send(text: string): Promise<{ ok: true } | { ok: false; message: string }> {
    if (!this.status.canReply || !this.sock) return { ok: false, message: this.status.replyReason || 'Not connected.' };
    this.sock.send(`PRIVMSG #${this.channel} :${text.replace(/[\r\n]+/g, ' ')}`);
    return { ok: true };
  }

  async moderate(m: StreamChatMessage, action: ModAction, seconds?: number): Promise<ModResult> {
    const can = this.status.mod;
    if (!can[action] || !this.deps.mod) return { ok: false, message: can.reason || 'Not available on Twitch.' };
    return this.deps.mod.run(m, action, seconds);
  }
}
