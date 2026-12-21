import { createHash } from 'crypto';
import { platformFields } from '../../publisher/rules';
import { clipText } from '../fence';
import { ask, draftClip, isId, isoOf, list, num, schema, str } from './http';
import type { CatalogTool, PreparedAction, ToolContext } from './types';

/**
 * Tier 2 tools (reversible writes inside Cue: start clip detection, make a
 * clip, make its file, draft a post held on the run) and tier 3 tools
 * (schedule a post, approve a Publisher draft) that only prepare: the call
 * runs when the person approves it (confirm.ts). Every write sends an
 * Idempotency-Key fixed by the run and the tool call, so a retried step
 * never acts twice (agent-internal-idempotency).
 */

/** The Idempotency-Key of one tool call of one run: the same call retried sends the same key. */
export const stepKey = (ctx: Pick<ToolContext, 'runId' | 'toolUseId'>, what: string): string =>
  `agent-${createHash('sha256').update(`${ctx.runId}:${ctx.toolUseId}:${what}`).digest('hex').slice(0, 40)}`;

const clipsFind: CatalogTool = {
  name: 'clips_find',
  description: 'Start finding clip moments in a recording (the Clipper). It runs in the background for up to a few minutes; then call clips_list for the suggestions. Needs a transcript. Uses the plan\'s AI allowance.',
  tier: 2, minRole: 'edit', writes: true,
  input: schema({ recording_id: { type: 'string' } }),
  routes: [{ method: 'POST', path: '/api/clips/detect' }],
  async run(ctx, input) {
    if (!isId(input.recording_id)) return { ok: false, error: 'recording_id must be a 24-character id from recordings_list.' };
    const r = await ask(ctx, 'POST', '/api/clips/detect', { body: { recordingId: input.recording_id }, idempotencyKey: stepKey(ctx, 'detect') });
    if (!r.ok) return r;
    return { ok: true, data: { started: true, next: 'Call clips_list for this recording in a little while.' } };
  },
};

const clipCreate: CatalogTool = {
  name: 'clip_create',
  description: 'Make a clip from a span of a recording, by seconds from recording_transcript_summary (whole sentences, 5 seconds to 3 minutes). Title in the person\'s words, under 100 characters. Returns clip_id. The clip is a suggestion inside Cue until posted; the person can discard it.',
  tier: 2, minRole: 'edit', writes: true,
  input: schema({ recording_id: { type: 'string' }, start_sec: { type: 'number' }, end_sec: { type: 'number' }, title: { type: 'string' } }),
  routes: [{ method: 'POST', path: '/api/clips/selection' }],
  async run(ctx, input) {
    if (!isId(input.recording_id)) return { ok: false, error: 'recording_id must be a 24-character id from recordings_list.' };
    const body = { recordingId: input.recording_id, startSec: num(input.start_sec), endSec: num(input.end_sec), title: clipText(input.title, 100) };
    const r = await ask(ctx, 'POST', '/api/clips/selection', { body, idempotencyKey: stepKey(ctx, 'selection') });
    if (!r.ok) return r;
    const clip = (r.body.clip ?? {}) as Record<string, unknown>;
    return { ok: true, data: { clip_id: str(clip._id ?? clip.id), start_sec: num(clip.startSec), end_sec: num(clip.endSec) } };
  },
};

const clipRender: CatalogTool = {
  name: 'clip_render',
  description: 'Make a clip\'s video file so it can be posted (status becomes "rendering", then "ready" after a minute or two; check with clips_list). Uses the plan\'s export allowance.',
  tier: 2, minRole: 'edit', writes: true,
  input: schema({ clip_id: { type: 'string' } }),
  routes: [{ method: 'POST', path: '/api/clips/:id/render' }],
  async run(ctx, input) {
    if (!isId(input.clip_id)) return { ok: false, error: 'clip_id must be a 24-character id from clips_list.' };
    const r = await ask(ctx, 'POST', `/api/clips/${input.clip_id}/render`, { body: {}, idempotencyKey: stepKey(ctx, 'render') });
    if (!r.ok) return r;
    return { ok: true, data: { rendering: true } };
  },
};

const hashtags = (v: unknown): string[] => (Array.isArray(v) ? v : []).map((h) => clipText(h, 40).replace(/[^\p{L}\p{N}_]/gu, '')).filter(Boolean).slice(0, 8).map((h) => `#${h}`);

const postsDraft: CatalogTool = {
  name: 'posts_draft',
  description: 'Write a post draft for one clip and one connected account. The draft stays inside Cue on this run (nothing is posted); the person sees it. Write in the creator\'s voice from what was said; no links. Returns draft_id for posts_schedule.',
  tier: 2, minRole: 'edit', writes: true,
  input: schema({ clip_id: { type: 'string' }, account_id: { type: 'string' }, title: { type: 'string', description: 'Under 100 characters.' }, caption: { type: 'string', description: 'The post text, under 500 characters.' }, hashtags: { type: 'array', items: { type: 'string' } } }),
  routes: [{ method: 'GET', path: '/api/social/accounts' }, { method: 'GET', path: '/api/social/compose' }],
  async run(ctx, input) {
    if (!isId(input.clip_id) || !isId(input.account_id)) return { ok: false, error: 'clip_id and account_id must be ids from clips_list and accounts_list.' };
    const accs = await ask(ctx, 'GET', '/api/social/accounts');
    if (!accs.ok) return accs;
    const acc = list(accs.body.accounts).find((a) => a.id === input.account_id);
    if (!acc) return { ok: false, error: 'That account is not connected to this workspace. Use an account_id from accounts_list.' };
    const src = await ask(ctx, 'GET', '/api/social/compose', { query: { kind: 'clip', id: String(input.clip_id) } });
    if (!src.ok) return src;
    const platform = str(acc.platform);
    const fields = platformFields(platform, { title: clipText(input.title, 100), caption: clipText(input.caption, 500), hashtags: hashtags(input.hashtags) }, { madeForKids: false });
    if (!fields) return { ok: false, error: `Posts cannot go to ${platform} accounts.` };
    // YouTube starts private (the person can change it before approving); TikTok always goes to the inbox (platformFields).
    if (platform === 'youtube') fields.privacy = 'private';
    const d = await ctx.drafts.save({ clipId: String(input.clip_id), accountId: String(input.account_id), platform, fields });
    return { ok: true, data: { draft_id: d.id, platform }, untrusted: { fields } };
  },
};

function whenOf(input: Record<string, unknown>): { when: 'at' | 'queue'; scheduledAt?: string } | { error: string } {
  if (input.when === 'queue') return { when: 'queue' };
  const at = new Date(str(input.scheduled_at));
  if (input.when !== 'at' || Number.isNaN(at.getTime())) return { error: 'when must be "queue" (the next free posting time) or "at" with scheduled_at as an ISO date. Posting right now is not offered.' };
  if (at.getTime() < Date.now() + 5 * 60_000) return { error: 'scheduled_at must be at least 5 minutes from now, so there is time to cancel.' };
  return { when: 'at', scheduledAt: at.toISOString() };
}

const postsSchedule: CatalogTool = {
  name: 'posts_schedule',
  description: 'Prepare scheduling a drafted post (from posts_draft). This does NOT post: the person sees a preview and must press Approve in Cue; until then nothing is scheduled. `when`: "queue" (next free posting time) or "at" with scheduled_at (ISO date, 5+ minutes ahead; "" with queue). Never posts right now.',
  tier: 3, minRole: 'edit', writes: true,
  input: schema({ draft_id: { type: 'string' }, when: { type: 'string', enum: ['queue', 'at'] }, scheduled_at: { type: 'string' } }),
  routes: [{ method: 'POST', path: '/api/social/posts' }],
  async prepare(ctx, input): Promise<PreparedAction | { error: string }> {
    const d = await ctx.drafts.get(str(input.draft_id));
    if (!d) return { error: 'No draft with that draft_id on this run. Make one with posts_draft first.' };
    const w = whenOf(input);
    if ('error' in w) return w;
    return {
      summary: `Schedule a ${d.platform} post of clip ${d.clipId} ${w.when === 'queue' ? 'at the next free posting time' : `at ${w.scheduledAt}`}`,
      preview: { platform: d.platform, account_id: d.accountId, clip_id: d.clipId, when: w.when, scheduled_at: w.scheduledAt ?? null, fields: d.fields },
      call: { method: 'POST', path: '/api/social/posts', body: { source: { kind: 'clip', id: d.clipId }, when: w.when, ...(w.scheduledAt ? { scheduledAt: w.scheduledAt } : {}), targets: [{ accountId: d.accountId, [d.platform]: d.fields }] } },
    };
  },
};

const approveDraft: CatalogTool = {
  name: 'publisher_approve_draft',
  description: 'Prepare approving a Publisher draft (from publisher_drafts_list). This does NOT approve: the person must press Approve in Cue; then the Publisher schedules it at its proposed time.',
  tier: 3, minRole: 'edit', writes: true,
  input: schema({ draft_id: { type: 'string' } }),
  routes: [{ method: 'GET', path: '/api/social/publisher/drafts' }, { method: 'POST', path: '/api/social/publisher/drafts/:id/approve' }],
  async prepare(ctx, input): Promise<PreparedAction | { error: string }> {
    if (!isId(input.draft_id)) return { error: 'draft_id must be an id from publisher_drafts_list.' };
    const r = await ask(ctx, 'GET', '/api/social/publisher/drafts', { query: { status: 'pending' } });
    if (!r.ok) return { error: r.error };
    const d = list(r.body.drafts).find((x) => x.id === input.draft_id);
    if (!d) return { error: 'No pending Publisher draft with that id.' };
    return {
      summary: `Approve the Publisher's ${str(d.platform)} draft for clip ${draftClip(d).id}`,
      preview: { platform: str(d.platform), account_id: str(d.accountId), proposed_at: isoOf(d.proposedAt), fields: d.fields && typeof d.fields === 'object' ? d.fields : {} },
      call: { method: 'POST', path: `/api/social/publisher/drafts/${input.draft_id}/approve`, body: {} },
    };
  },
};

export const WRITE_TOOLS: CatalogTool[] = [clipsFind, clipCreate, clipRender, postsDraft, postsSchedule, approveDraft];
