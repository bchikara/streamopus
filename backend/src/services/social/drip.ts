import mongoose from 'mongoose';
import { Clip } from '../../models/Clip';
import { DripCampaign, type IDripCampaign } from '../../models/DripCampaign';
import { PostingSchedule } from '../../models/PostingSchedule';
import { SocialPost } from '../../models/SocialPost';
import { Project } from '../../models/Project';
import { workspaceIdOfDoc } from '../activity';
import { currentWorkspace } from '../workspaceAccess';
import { can } from '../../utils/workspaceRoles';
import { logger } from '../../utils/logger';
import { accountForPublish } from './accounts';
import { grants } from './oauth';
import { isPublishPlatform, PLATFORM_NAME, type PublishPlatform } from './types';
import { createPosts, editPost, PostError, removePost } from './posts';
import { platforms } from './platformRegistry';
import { LOOK_AHEAD_DAYS, MIN_LEAD_MS, type Slot } from './slots';
import { MAX_DRIP_DAYS, MAX_DRIP_ITEMS, planDrip, checkDripTimes, type DripAccount } from './dripPlan';
import { platformFields, ruleCopy } from '../publisher/rules';

/**
 * Drips (tracker social-crosspost-drip): a set of clips spread over days
 * or weeks into the workspace's posting times, each clip posted to every
 * chosen account with that platform's own caption. Approve first: Plan
 * shows every time and caption and posts nothing; Schedule makes ordinary
 * scheduled posts (TikTok as inbox drafts, YouTube private until audited,
 * the AI label applied, the same rules as the composer through createPosts).
 * The whole drip can then be moved, re-worded or cancelled in one go;
 * posts already sending or sent are left alone.
 */

type Id = mongoose.Types.ObjectId;
const DAY = 86_400_000;
const WAITING = ['scheduled', 'waiting'];
const COUNTED = ['scheduled', 'waiting', 'uploading', 'processing', 'published', 'inbox'];

/** The field each platform's caption goes into. */
export const CAPTION_FIELD: Record<PublishPlatform, string> = { youtube: 'title', tiktok: 'caption', instagram: 'caption', facebook: 'description', linkedin: 'commentary', x: 'text' };

interface Acc { id: string; platform: PublishPlatform; name: string }
interface ClipRow { _id: Id; projectId: Id; title: string; transcript?: string; status: string }

export interface PlanItem { clipId: string; name: string; at: string; captions: Partial<Record<PublishPlatform, string>> }
export interface DripPlanView { items: PlanItem[]; accounts: Acc[]; timeZone: string; days: number; perDay: number }

const oid = (v: unknown): Id | null => (typeof v === 'string' && mongoose.Types.ObjectId.isValid(v) ? new mongoose.Types.ObjectId(v) : null);

async function editorWorkspace(userId: string): Promise<Id> {
  const { ws, role } = await currentWorkspace(userId);
  if (!can(role, 'edit')) throw new PostError(403, 'Viewers cannot schedule posts. Ask an admin for Editor access.');
  return ws._id as Id;
}

/** The chosen accounts: connected here, allowed to upload, and the caller may post with them. */
async function accountsOf(userId: string, wsId: Id, raw: unknown): Promise<Acc[]> {
  const ids = Array.isArray(raw) ? [...new Set(raw.filter((x): x is string => typeof x === 'string'))].slice(0, 6) : [];
  if (!ids.length) throw new PostError(400, 'Pick at least one account.');
  const out: Acc[] = [];
  for (const id of ids) {
    const acc = await accountForPublish(userId, id);
    if (!acc || String(acc.workspaceId) !== String(wsId) || !isPublishPlatform(acc.platform)) throw new PostError(404, 'That account is not connected to this workspace.');
    if (!grants(acc.platform, acc.scopes ?? [], 'publish')) throw new PostError(409, `Cue may not upload to ${acc.name} yet. Reconnect it and allow uploads.`);
    if (!platforms.get(acc.platform)) throw new PostError(409, `Publishing to ${PLATFORM_NAME[acc.platform]} is not available yet.`, 'not-available');
    out.push({ id: String(acc._id), platform: acc.platform, name: acc.name });
  }
  return out;
}

/** The clips, in the order given, all ready and in shows of this workspace. */
async function clipsOf(wsId: Id, raw: unknown): Promise<ClipRow[]> {
  const ids = Array.isArray(raw) ? raw.map(oid).filter((x): x is Id => Boolean(x)) : [];
  if (!ids.length || ids.length > MAX_DRIP_ITEMS) throw new PostError(400, `Pick 1 to ${MAX_DRIP_ITEMS} clips.`);
  const rows = await Clip.find({ _id: { $in: ids } }).select('projectId title transcript status').lean<ClipRow[]>();
  const shows = await Project.find({ _id: { $in: rows.map((r) => r.projectId) } }).select('userId workspaceId').lean<Array<{ _id: Id; userId?: Id; workspaceId?: Id }>>();
  const home = new Map<string, string | null>();
  for (const s of shows) home.set(String(s._id), String(await workspaceIdOfDoc(s)));
  const byId = new Map(rows.map((r) => [String(r._id), r]));
  return ids.map((id) => {
    const r = byId.get(String(id));
    if (!r || home.get(String(r.projectId)) !== String(wsId)) throw new PostError(404, 'A clip was not found in this workspace.');
    if (r.status !== 'ready') throw new PostError(409, `Make the clip file for "${r.title || 'a clip'}" first.`);
    return r;
  });
}

async function scheduleOf(wsId: Id): Promise<{ slots: Slot[]; timeZone: string }> {
  const s = await PostingSchedule.findOne({ workspaceId: wsId }).lean<{ timeZone: string; slots: Slot[] }>();
  if (!s || !s.slots.length) throw new PostError(409, 'Add posting times in Publish > Posts > Posting times first; a drip fills them.', 'no-slot');
  return s;
}

async function busyTimes(wsId: Id, accounts: Acc[], now: number, excludeDrip?: Id): Promise<{ taken: number[]; perAccount: DripAccount[] }> {
  const ahead = new Date(now + (LOOK_AHEAD_DAYS + 1) * DAY);
  const not = excludeDrip ? { dripId: { $ne: excludeDrip } } : {};
  const ws = await SocialPost.find({ workspaceId: wsId, status: { $in: WAITING }, scheduledAt: { $gte: new Date(now - 60_000), $lte: ahead }, ...not }).select('scheduledAt').lean<Array<{ scheduledAt?: Date }>>();
  const perAccount: DripAccount[] = [];
  for (const a of accounts) {
    const rows = await SocialPost.find({ accountId: a.id, status: { $in: COUNTED }, ...not, $or: [{ scheduledAt: { $gte: new Date(now - DAY), $lte: ahead } }, { scheduledAt: null, createdAt: { $gte: new Date(now - DAY) } }] })
      .select('scheduledAt createdAt').lean<Array<{ scheduledAt?: Date | null; createdAt: Date }>>();
    perAccount.push({ id: a.id, platform: a.platform, times: rows.map((r) => (r.scheduledAt ?? r.createdAt).getTime()) });
  }
  return { taken: ws.flatMap((r) => (r.scheduledAt ? [r.scheduledAt.getTime()] : [])), perAccount };
}

const intIn = (v: unknown, lo: number, hi: number, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);

/** Each platform's starting caption for a clip, from its own words (no AI call here). */
function captionsFor(c: ClipRow, accounts: Acc[]): Partial<Record<PublishPlatform, string>> {
  const copy = ruleCopy(c.title, c.transcript ?? '');
  const out: Partial<Record<PublishPlatform, string>> = {};
  for (const a of accounts) {
    const f = platformFields(a.platform, copy, { madeForKids: false });
    if (f) out[a.platform] = String(f[CAPTION_FIELD[a.platform]] ?? '');
  }
  return out;
}

/** POST /api/social/drips/plan {clips, accountIds, days, perDay, startAt?}: the times and captions; nothing is posted. */
export async function planForDrip(userId: string, body: unknown, now = Date.now()): Promise<DripPlanView> {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const wsId = await editorWorkspace(userId);
  const accounts = await accountsOf(userId, wsId, b.accountIds);
  const clips = await clipsOf(wsId, b.clips);
  const days = intIn(b.days, 1, MAX_DRIP_DAYS, 7);
  const perDay = intIn(b.perDay, 1, 5, 1);
  const sch = await scheduleOf(wsId);
  const from = typeof b.startAt === 'string' && Number.isFinite(Date.parse(b.startAt)) ? Date.parse(b.startAt) : now;
  const busy = await busyTimes(wsId, accounts, now);
  const plan = planDrip({ ...sch, now, from, days, count: clips.length, perDay, taken: busy.taken, accounts: busy.perAccount });
  if (!plan.ok) throw new PostError(409, plan.error, 'no-room');
  return {
    items: clips.map((c, k) => ({ clipId: String(c._id), name: c.title || 'Clip', at: new Date(plan.times[k]).toISOString(), captions: captionsFor(c, accounts) })),
    accounts, timeZone: sch.timeZone, days, perDay,
  };
}

interface ItemIn { clipId: string; at: number; captions: Record<string, string> }

function readItems(raw: unknown): ItemIn[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > MAX_DRIP_ITEMS) throw new PostError(400, `Send 1 to ${MAX_DRIP_ITEMS} clips.`);
  return raw.map((x) => {
    const r = x && typeof x === 'object' ? (x as Record<string, unknown>) : {};
    const at = typeof r.at === 'string' ? Date.parse(r.at) : NaN;
    if (typeof r.clipId !== 'string' || !Number.isFinite(at)) throw new PostError(400, 'Each clip needs a time.');
    const caps = r.captions && typeof r.captions === 'object' ? (r.captions as Record<string, unknown>) : {};
    const captions: Record<string, string> = {};
    for (const [k, v] of Object.entries(caps)) if (isPublishPlatform(k) && typeof v === 'string') captions[k] = v.slice(0, 5000);
    return { clipId: r.clipId, at, captions };
  });
}

/** Fields for one account and clip: the clip's own words, with the person's caption for that platform. */
function targetFor(a: Acc, c: ClipRow, caption: string | undefined): Record<string, unknown> {
  const f = platformFields(a.platform, ruleCopy(c.title, c.transcript ?? ''), { madeForKids: false }) ?? {};
  return { accountId: a.id, [a.platform]: caption !== undefined ? { ...f, [CAPTION_FIELD[a.platform]]: caption } : f };
}

/** Undo a half-made drip: its waiting posts are cancelled, the row goes. */
async function unwind(userId: string, drip: IDripCampaign): Promise<void> {
  const posts = await SocialPost.find({ dripId: drip._id }).select('_id');
  for (const p of posts) await removePost(userId, String(p._id)).catch((e: Error) => logger.warn('Drip post not cancelled', { error: e.message }));
  await DripCampaign.deleteOne({ _id: drip._id });
}

/** POST /api/social/drips {name?, accountIds, days, perDay, items: [{clipId, at, captions}], requestKey}: the reviewed plan, scheduled. */
export async function createDrip(userId: string, body: unknown, now = Date.now()): Promise<DripView> {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const key = typeof b.requestKey === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(b.requestKey) ? b.requestKey : undefined;
  const again = key ? await DripCampaign.findOne({ userId, requestKey: key }) : null;
  if (again) return dripView(again);
  const wsId = await editorWorkspace(userId);
  const accounts = await accountsOf(userId, wsId, b.accountIds);
  const items = readItems(b.items);
  const clips = await clipsOf(wsId, items.map((i) => i.clipId));
  const perDay = intIn(b.perDay, 1, 5, 1);
  const busy = await busyTimes(wsId, accounts, now);
  const bad = checkDripTimes(items.map((i) => i.at), { now, perDay, taken: busy.taken, accounts: busy.perAccount, timeZone: (await scheduleOf(wsId)).timeZone, maxAt: now + LOOK_AHEAD_DAYS * DAY });
  if (bad) throw new PostError(409, bad, 'no-room');
  const name = typeof b.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 80) : `${clips.length} clips`;
  const drip = await DripCampaign.create({
    workspaceId: wsId, userId, name, accountIds: accounts.map((a) => a.id), days: intIn(b.days, 1, MAX_DRIP_DAYS, 7), perDay,
    items: clips.map((c, k) => ({ clipId: c._id, name: c.title || 'Clip', at: new Date(items[k].at), postIds: [] })), ...(key ? { requestKey: key } : {}),
  });
  try {
    for (let k = 0; k < clips.length; k++) {
      const made = await createPosts(userId, {
        source: { kind: 'clip', id: String(clips[k]._id) }, when: 'at', scheduledAt: new Date(items[k].at).toISOString(),
        targets: accounts.map((a) => targetFor(a, clips[k], items[k].captions[a.platform])), requestKey: `drip-${String(drip._id)}-${k}`,
      }, { dripId: drip._id });
      drip.items[k].postIds = made.map((p) => new mongoose.Types.ObjectId(p.id));
    }
    await drip.save();
  } catch (error) {
    await unwind(userId, drip);
    throw error;
  }
  return dripView(drip);
}

export interface DripView {
  id: string; name: string; status: IDripCampaign['status']; days: number; perDay: number; accountIds: string[]; createdAt: string;
  items: Array<{ clipId: string; name: string; at: string; posts: Array<{ id: string; platform: string; status: string; caption: string }> }>;
}

async function dripView(d: IDripCampaign): Promise<DripView> {
  const posts = await SocialPost.find({ dripId: d._id });
  const byId = new Map(posts.map((p) => [String(p._id), p]));
  return {
    id: String(d._id), name: d.name, status: d.status, days: d.days, perDay: d.perDay, accountIds: d.accountIds.map(String), createdAt: d.createdAt.toISOString(),
    items: d.items.map((it) => ({
      clipId: String(it.clipId), name: it.name, at: it.at.toISOString(),
      posts: it.postIds.map((id) => byId.get(String(id))).filter((p): p is NonNullable<typeof p> => Boolean(p)).map((p) => {
        const fields = platforms.get(p.platform)?.summary(p).fields ?? {};
        return { id: String(p._id), platform: p.platform, status: p.status, caption: String(fields[CAPTION_FIELD[p.platform as PublishPlatform]] ?? '') };
      }),
    })),
  };
}

/** GET /api/social/drips: the current workspace's drips, newest first. */
export async function listDrips(userId: string): Promise<DripView[]> {
  const { ws } = await currentWorkspace(userId);
  const rows = await DripCampaign.find({ workspaceId: ws._id, status: { $ne: 'cancelled' } }).sort({ createdAt: -1 }).limit(20);
  return Promise.all(rows.map(dripView));
}

async function ownDrip(userId: string, id: string): Promise<IDripCampaign> {
  const wsId = await editorWorkspace(userId);
  const d = oid(id) ? await DripCampaign.findOne({ _id: id, workspaceId: wsId }) : null;
  if (!d) throw new PostError(404, 'That drip was not found.');
  if (d.status !== 'active') throw new PostError(409, 'That drip was cancelled.');
  return d;
}

/** PATCH /api/social/drips/:id {items: [{clipId, at?, captions?}]}: new times and words for the posts still waiting. */
export async function editDrip(userId: string, id: string, body: unknown, now = Date.now()): Promise<DripView> {
  const d = await ownDrip(userId, id);
  const raw = (body && typeof body === 'object' ? (body as Record<string, unknown>).items : null);
  if (!Array.isArray(raw)) throw new PostError(400, 'Send the clips to change.');
  for (const x of raw.slice(0, MAX_DRIP_ITEMS)) {
    const r = x && typeof x === 'object' ? (x as Record<string, unknown>) : {};
    const item = d.items.find((it) => String(it.clipId) === r.clipId);
    if (!item) continue;
    const at = typeof r.at === 'string' ? Date.parse(r.at) : NaN;
    if (typeof r.at === 'string' && (!Number.isFinite(at) || at < now + MIN_LEAD_MS)) throw new PostError(400, 'Pick a time at least two minutes ahead.');
    const caps = r.captions && typeof r.captions === 'object' ? (r.captions as Record<string, unknown>) : {};
    for (const pid of item.postIds) {
      const post = await SocialPost.findOne({ _id: pid, dripId: d._id });
      if (!post || !WAITING.includes(post.status)) continue;
      const caption = caps[post.platform];
      const fields = typeof caption === 'string' ? { ...(platforms.get(post.platform)?.summary(post).fields ?? {}), [CAPTION_FIELD[post.platform as PublishPlatform]]: caption.slice(0, 5000) } : undefined;
      await editPost(userId, String(pid), { ...(fields ? { fields } : {}), ...(Number.isFinite(at) ? { when: 'at', scheduledAt: new Date(at).toISOString() } : {}) });
    }
    if (Number.isFinite(at)) item.at = new Date(at);
  }
  await d.save();
  return dripView(d);
}

/** DELETE /api/social/drips/:id: every post still waiting is cancelled; sent ones stay where they are. */
export async function cancelDrip(userId: string, id: string): Promise<{ cancelled: number }> {
  const d = await ownDrip(userId, id);
  const posts = await SocialPost.find({ dripId: d._id, status: { $in: WAITING } }).select('_id');
  let cancelled = 0;
  for (const p of posts) {
    try { if ((await removePost(userId, String(p._id))) === 'cancelled') cancelled++; } catch (e) { logger.warn('Drip post not cancelled', { error: (e as Error).message }); }
  }
  await DripCampaign.updateOne({ _id: d._id }, { $set: { status: 'cancelled', cancelledAt: new Date(), purgeAt: new Date(Date.now() + 30 * DAY) } });
  return { cancelled };
}
