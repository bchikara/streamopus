import { GRAPH, graphError } from '../social/metaGraph';
import type { Http } from '../social/types';
import { logger } from '../../utils/logger';
import { NO_MOD, type AdapterContext, type AdapterStatus, type ChatAdapter, type IncomingChat, type ModAction, type ModResult, type StreamChatMessage } from './types';

/**
 * Facebook Page live comments by polling the Graph API, behind
 * STREAM_CHAT_FACEBOOK (off by default: needs Meta App Review for the Page
 * permissions and has not been run against a real Page). Polling needs no
 * public address for Cue, unlike webhooks, so it can run from any server.
 * - The Page is the workspace's connected Facebook account (Page token) with
 *   the comment permissions ('engage': pages_read_user_content,
 *   pages_manage_engagement); without them the reason says so.
 * - The live video: GET /{page-id}/live_videos?broadcast_status=["LIVE"],
 *   the newest one (Cue streams over RTMP with a key, so the Page's own live
 *   video is the one that is live now).
 * - Comments: GET /{live-video-id}/comments?order=reverse_chronological,
 *   every POLL_MS; only comments written after Cue started reading.
 * - Reply: POST /{live-video-id}/comments {message}; delete: DELETE /{comment-id}.
 *   Facebook has no timeout or ban for a Page's live comments through the API.
 * - Rate limits (codes 4, 17, 32, 613 and the Business Use Case range) pause it.
 * OWNER-CONFIRM: endpoints and fields per developers.facebook.com/docs/live-video-api on 2026-12-01.
 */

export const FB_POLL_MS = 5_000;
const FIND_MS = 30_000;
const RATE = new Set([4, 17, 32, 613]);

export interface FacebookChatDeps {
  http: Http;
  pageId: string;
  token: () => Promise<string>;
  /** The Page token carries the comment permissions. */
  canComment: boolean;
  now?: () => number;
  wait?: (ms: number, run: () => void) => () => void;
}

const defaultWait = (ms: number, run: () => void): (() => void) => {
  const t = setTimeout(run, ms);
  t.unref?.();
  return () => clearTimeout(t);
};

const NEEDS = 'Reading Facebook live comments needs permission to read and manage your Page\'s comments.';
const NO_BAN = 'Facebook lets Cue delete Page comments, not time out or ban.';

/** One Graph comment as a message; null when it has no words. */
export function readFacebookComment(c: unknown): IncomingChat | null {
  const r = (c && typeof c === 'object' ? c : {}) as { id?: unknown; message?: unknown; created_time?: unknown; from?: { id?: unknown; name?: unknown } };
  if (typeof r.message !== 'string' || !r.message.trim()) return null;
  const at = typeof r.created_time === 'string' ? Date.parse(r.created_time) : NaN;
  return {
    platform: 'facebook', externalId: typeof r.id === 'string' ? r.id : undefined, author: typeof r.from?.name === 'string' ? r.from.name : '',
    text: r.message, at: Number.isFinite(at) ? at : undefined, badges: [], ...(typeof r.from?.id === 'string' ? { authorId: r.from.id } : {}),
  };
}

export class FacebookChatAdapter implements ChatAdapter {
  readonly platform = 'facebook' as const;
  private status: AdapterStatus;
  private ctx: AdapterContext | null = null;
  private cancel: (() => void) | null = null;
  private videoId = '';
  private since = 0;
  private stopped = false;

  constructor(private deps: FacebookChatDeps) {
    this.status = this.make(deps.canComment ? 'connecting' : 'not-connected', deps.canComment ? '' : NEEDS);
  }

  private make(state: AdapterStatus['state'], reason: string): AdapterStatus {
    const on = state === 'connected';
    const mod = !this.deps.canComment ? { ...NO_MOD(NEEDS), allow: { platform: 'facebook' as const } } : on ? { delete: true, timeout: false, ban: false, reason: NO_BAN } : NO_MOD(reason || 'Not connected.');
    return { platform: 'facebook', state, reason, canReply: on, replyReason: on ? '' : reason || 'Not connected.', mod };
  }

  private set(state: AdapterStatus['state'], reason: string): void {
    this.status = this.make(state, reason);
    this.ctx?.status(this.status);
  }

  current(): AdapterStatus { return this.status; }

  start(ctx: AdapterContext): void {
    this.ctx = ctx;
    if (!this.deps.canComment) { ctx.status(this.status); return; }
    this.stopped = false;
    this.since = this.deps.now?.() ?? Date.now();
    this.set('connecting', '');
    this.schedule(0);
  }

  stop(): void {
    this.stopped = true;
    this.cancel?.();
    this.cancel = null;
  }

  private schedule(ms: number): void {
    if (this.stopped) return;
    this.cancel = (this.deps.wait ?? defaultWait)(ms, () => { void this.tick(); });
  }

  private async get(path: string): Promise<{ ok: boolean; body: Record<string, unknown> }> {
    const res = await this.deps.http(`${GRAPH}/${path}`, { headers: { Authorization: `Bearer ${await this.deps.token()}` } });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: res.ok, body };
  }

  private async tick(): Promise<void> {
    try {
      if (!this.videoId) {
        const r = await this.get(`${encodeURIComponent(this.deps.pageId)}/live_videos?broadcast_status=${encodeURIComponent('["LIVE"]')}&fields=id&limit=1`);
        const id = Array.isArray(r.body.data) ? (r.body.data[0] as { id?: unknown } | undefined)?.id : undefined;
        if (!r.ok) return this.failed(r.body);
        if (typeof id !== 'string') { this.set('connecting', 'Waiting for the Facebook live video to start.'); return this.schedule(FIND_MS); }
        this.videoId = id;
      }
      const r = await this.get(`${encodeURIComponent(this.videoId)}/comments?order=reverse_chronological&filter=stream&limit=50&fields=${encodeURIComponent('id,message,created_time,from{id,name}')}`);
      if (!r.ok) return this.failed(r.body);
      if (this.status.state !== 'connected') this.set('connected', '');
      const items = (Array.isArray(r.body.data) ? r.body.data : []).map(readFacebookComment).filter((m): m is IncomingChat => m !== null);
      // Newest first from Graph: oldest first into the feed, and nothing from before Cue started reading.
      for (const m of items.reverse()) if ((m.at ?? 0) >= this.since - 5_000) this.ctx?.push(m);
      this.schedule(FB_POLL_MS);
    } catch (error) {
      logger.warn('Facebook chat poll failed', { error: (error as Error).message });
      this.set('connecting', 'Facebook did not answer. Trying again.');
      this.schedule(FIND_MS);
    }
  }

  private failed(body: unknown): void {
    const e = graphError(body);
    if (RATE.has(e.code) || (e.code >= 80001 && e.code <= 80014)) { this.set('paused', 'Facebook is limiting requests. Comments resume in a few minutes.'); return this.schedule(5 * 60_000); }
    if (e.code === 190 || e.code === 10 || e.code === 200) { this.set('failed', 'Facebook refused access. Reconnect the Page in Settings.'); return; }
    if (e.code === 100 && this.videoId) { this.set('not-connected', 'The Facebook live video has ended.'); return; }
    this.set('connecting', 'Facebook did not answer. Trying again.');
    this.schedule(FIND_MS);
  }

  async send(text: string): Promise<{ ok: true } | { ok: false; message: string }> {
    if (!this.status.canReply || !this.videoId) return { ok: false, message: this.status.replyReason || 'Not connected.' };
    const res = await this.deps.http(`${GRAPH}/${encodeURIComponent(this.videoId)}/comments`, {
      method: 'POST', headers: { Authorization: `Bearer ${await this.deps.token()}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ message: text }),
    });
    return res.ok ? { ok: true } : { ok: false, message: 'Facebook did not take the reply.' };
  }

  async moderate(m: StreamChatMessage, action: ModAction): Promise<ModResult> {
    if (!this.status.mod[action]) return { ok: false, message: this.status.mod.reason || 'Not available on Facebook.' };
    if (!m.externalId) return { ok: false, message: 'Facebook did not give this comment an id.' };
    const res = await this.deps.http(`${GRAPH}/${encodeURIComponent(m.externalId)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${await this.deps.token()}` } });
    return res.ok ? { ok: true } : { ok: false, message: 'Facebook did not delete it. Try again.' };
  }
}
