import mongoose from 'mongoose';
import { PublisherDraft, type DraftStatus, type IPublisherDraft } from '../../models/PublisherDraft';
import { Clip } from '../../models/Clip';
import { SocialAccount } from '../../models/SocialAccount';
import { addClipRenderJob } from '../../queues/clipRenderQueue';
import { effectiveClip } from '../clipAdjustService';
import { aspectsFor } from '../clipFormatService';
import { currentWorkspace, loadWorkspace, workspaceRole } from '../workspaceAccess';
import { can } from '../../utils/workspaceRoles';
import { createPosts, PostError } from '../social/posts';
import { socialConfig } from '../social/config';
import { platforms } from '../social/platformRegistry';
import type { PublishSource } from '../social/sources';
import { applyDisclosure, markBuilt } from '../social/aiDisclosure';
import { takeIsAiMade } from '../social/provenance';
import { sponsorTagFor } from '../money/sponsors';
import { applySponsor } from '../../utils/payments/sponsorRules';
import { formatWhen } from './when';
import { logDecision } from './log';
import { placeFor } from './placement';
import { accountSettings, loadSettings, mayEdit, PublisherError } from './settings';
import { onClipFinished } from './clipEvents';

/**
 * Drafts in the approval list: a person approves (optionally with edited
 * words), edits or rejects each; autopilot approves by its rules. An
 * approved draft becomes a post in the queue once its clip has a file (the
 * Publisher starts the render when it has none). Request key `pub-<draft>`
 * makes that step safe to repeat after a restart.
 */

type Id = mongoose.Types.ObjectId;
const KEEP_MS = 400 * 86_400_000;
const MIN_LEAD_MS = 2 * 60_000;

export interface DraftView {
  id: string; platform: string; accountId: string; accountName: string;
  clip: { id: string; title: string; score: number }; recordingId: string;
  fields: Record<string, unknown>; copyBy: 'ai' | 'rules'; proposedAt: string | null; why: { clip: string; time: string };
  status: DraftStatus; auto: boolean; edited: boolean; error?: string; postId?: string; createdAt: string; decidedAt?: string;
}

export function draftView(d: IPublisherDraft): DraftView {
  return {
    id: String(d._id), platform: d.platform, accountId: String(d.accountId), accountName: d.accountName,
    clip: { id: String(d.clipId), title: d.clipTitle, score: d.score }, recordingId: String(d.recordingId),
    fields: d.fields, copyBy: d.copyBy, proposedAt: d.proposedAt ? d.proposedAt.toISOString() : null, why: d.why,
    status: d.status, auto: d.auto, edited: d.edited, ...(d.error ? { error: d.error } : {}), ...(d.postId ? { postId: String(d.postId) } : {}),
    createdAt: d.createdAt.toISOString(), ...(d.decidedAt ? { decidedAt: d.decidedAt.toISOString() } : {}),
  };
}

const STATUSES: DraftStatus[] = ['pending', 'approved', 'queued', 'rejected', 'failed'];

/** GET /api/social/publisher/drafts?status=pending (any member of the current workspace). */
export async function listDrafts(userId: string, status: unknown): Promise<DraftView[]> {
  const { ws } = await currentWorkspace(userId);
  const filter: Record<string, unknown> = { workspaceId: ws._id };
  if (typeof status === 'string' && STATUSES.includes(status as DraftStatus)) filter.status = status;
  const rows = await PublisherDraft.find(filter).sort({ status: 1, proposedAt: 1, createdAt: -1 }).limit(200);
  return rows.map(draftView);
}

/** A draft the caller may see (any member) or change (editors and up). */
export async function draftFor(userId: string, id: unknown, change: boolean): Promise<IPublisherDraft> {
  const d = typeof id === 'string' && mongoose.Types.ObjectId.isValid(id) ? await PublisherDraft.findById(id) : null;
  const ws = d ? await loadWorkspace(d.workspaceId) : null;
  const role = ws ? await workspaceRole(ws, userId) : null;
  if (!d || !role) throw new PublisherError(404, 'That draft was not found.');
  if (change && !can(role, 'edit')) throw new PublisherError(403, 'Viewers cannot approve or change drafts. Ask an admin for Editor access.');
  return d;
}

/** The clip as a stand-in file for the platform's field check (no file is read). */
async function clipSource(d: IPublisherDraft): Promise<PublishSource> {
  const clip = await Clip.findById(d.clipId).select('startSec endSec adjustedStartSec adjustedEndSec title size').lean<{ startSec: number; endSec: number; adjustedStartSec?: number; adjustedEndSec?: number; title?: string; size?: number }>();
  if (!clip) throw new PublisherError(404, 'The clip of this draft was deleted.');
  const start = clip.adjustedStartSec ?? clip.startSec;
  const end = clip.adjustedEndSec ?? clip.endSec;
  return { kind: 'clip', id: String(d.clipId), projectId: d.projectId, recordingId: d.recordingId, name: clip.title || 'Clip', key: '', size: clip.size ?? 0, contentType: 'video/mp4', durationSec: Math.max(0, end - start), aspect: '9:16', chapters: [],
    aiGenerated: await takeIsAiMade(d.recordingId), sponsor: await sponsorTagFor(d.recordingId),
  };
}

/** The platform's own check of the words (lengths, hashtags, required answers), with the AI label kept on an avatar take's draft. */
async function checkedFields(d: IPublisherDraft, fields: unknown): Promise<Record<string, unknown>> {
  const adapter = platforms.get(d.platform);
  if (!adapter) throw new PublisherError(409, `Publishing to ${d.platform} is not available yet.`, 'not-available');
  const src = await clipSource(d);
  const disc = applyDisclosure(adapter.disclosure, applySponsor(d.platform, fields, src.sponsor), src.aiGenerated);
  const c = adapter.build(disc.input, { src, at: d.proposedAt ?? null, cfg: socialConfig() });
  if (!c.ok) throw new PublisherError(400, c.errors.join(' '));
  const built = markBuilt(c.value.doc, d.platform, disc.disclosure)[d.platform];
  const out = { ...(built && typeof built === 'object' ? (built as Record<string, unknown>) : {}) };
  delete out.publishAt;
  return out;
}

/** PATCH /api/social/publisher/drafts/:id {fields}. */
export async function editDraft(userId: string, id: string, body: unknown): Promise<DraftView> {
  const d = await draftFor(userId, id, true);
  if (d.status !== 'pending') throw new PublisherError(409, 'Only a draft waiting for approval can be changed.');
  const b = (body && typeof body === 'object' ? body : {}) as { fields?: unknown };
  const fields = await checkedFields(d, b.fields);
  const saved = await PublisherDraft.findOneAndUpdate({ _id: d._id, status: 'pending' }, { $set: { fields, edited: true } }, { new: true });
  if (!saved) throw new PublisherError(409, 'It was decided meanwhile, so it was not changed.');
  await logDecision({ workspaceId: d.workspaceId, kind: 'edit', userId, draftId: d._id as Id, clipId: d.clipId, accountId: d.accountId, message: `Words of "${d.clipTitle}" for ${d.accountName} edited.` });
  return draftView(saved);
}

/** POST /api/social/publisher/drafts/:id/reject: it is never drafted for this account again. */
export async function rejectDraft(userId: string, id: string): Promise<DraftView> {
  const d = await draftFor(userId, id, true);
  const saved = await PublisherDraft.findOneAndUpdate({ _id: d._id, status: 'pending' }, { $set: { status: 'rejected', decidedBy: new mongoose.Types.ObjectId(userId), decidedAt: new Date(), purgeAt: new Date(Date.now() + KEEP_MS) } }, { new: true });
  if (!saved) throw new PublisherError(409, 'Only a draft waiting for approval can be rejected.');
  await logDecision({ workspaceId: d.workspaceId, kind: 'reject', userId, draftId: d._id as Id, clipId: d.clipId, accountId: d.accountId, message: `Rejected "${d.clipTitle}" for ${d.accountName}. It will not be drafted for this account again.` });
  return draftView(saved);
}

/** POST /api/social/publisher/drafts/:id/approve {fields?}: a person's approval. */
export async function approveDraft(userId: string, id: string, body: unknown): Promise<DraftView> {
  const d = await draftFor(userId, id, true);
  if (d.status !== 'pending') throw new PublisherError(409, 'Only a draft waiting for approval can be approved.');
  const b = (body && typeof body === 'object' ? body : {}) as { fields?: unknown };
  const fields = b.fields !== undefined ? await checkedFields(d, b.fields) : null;
  const acc = await SocialAccount.findById(d.accountId).select('status').lean<{ status: string }>();
  if (!acc) throw new PublisherError(409, 'That account was disconnected.');
  await approve(d, userId, false, fields);
  return draftView((await PublisherDraft.findById(d._id)) as IPublisherDraft);
}

/** Marks it approved (once: a second approval of the same draft does nothing) and sends it on. */
export async function approve(d: IPublisherDraft, actor: string, auto: boolean, fields: Record<string, unknown> | null = null): Promise<boolean> {
  const set: Record<string, unknown> = { status: 'approved', auto, decidedBy: new mongoose.Types.ObjectId(actor), decidedAt: new Date() };
  if (fields) Object.assign(set, { fields, edited: true });
  const claimed = await PublisherDraft.findOneAndUpdate({ _id: d._id, status: 'pending' }, { $set: set }, { new: true });
  if (!claimed) return false;
  if (!auto) await logDecision({ workspaceId: d.workspaceId, kind: 'approve', userId: actor, draftId: d._id as Id, clipId: d.clipId, accountId: d.accountId, message: `Approved "${d.clipTitle}" for ${d.accountName}.` });
  await deliver(claimed);
  return true;
}

async function failDraft(d: IPublisherDraft, message: string): Promise<void> {
  await PublisherDraft.updateOne({ _id: d._id, status: 'approved' }, { $set: { status: 'failed', error: message, purgeAt: new Date(Date.now() + KEEP_MS) } });
  await logDecision({ workspaceId: d.workspaceId, kind: 'fail', draftId: d._id as Id, clipId: d.clipId, accountId: d.accountId, message: `"${d.clipTitle}" for ${d.accountName} did not go into the queue: ${message}` });
}

/** An approved draft: into the queue when its clip has a file, else the clip's file is made first. */
export async function deliver(d: IPublisherDraft): Promise<void> {
  const clip = await Clip.findById(d.clipId);
  if (!clip) return failDraft(d, 'the clip was deleted.');
  if (clip.status === 'ready') return queuePost(d);
  if (clip.status === 'rendering') return;
  if (clip.status === 'discarded') return failDraft(d, 'the clip was discarded.');
  const flipped = await Clip.findOneAndUpdate({ _id: clip._id, status: { $in: ['suggested', 'error'] } }, { $set: { status: 'rendering' }, $unset: { error: 1 } }, { new: true });
  if (!flipped) return deliver(d);
  try {
    const cut = effectiveClip(flipped);
    await addClipRenderJob(String(clip._id), String(d.decidedBy ?? clip.userId), { lengthSec: cut.endSec - cut.startSec, shapes: aspectsFor(flipped).length });
    await logDecision({ workspaceId: d.workspaceId, kind: 'queued', draftId: d._id as Id, clipId: d.clipId, accountId: d.accountId, message: `Making the file of "${d.clipTitle}" first; it goes into the queue when it is ready.` });
  } catch (error) {
    await Clip.updateOne({ _id: clip._id, status: 'rendering' }, { $set: { status: clip.status } });
    await failDraft(d, `the clip file could not be started (${(error as Error).message}).`);
  }
}

/** The time it goes at: its proposed time while still ahead, else the next allowed one. */
async function timeFor(d: IPublisherDraft): Promise<{ at: Date | null; why: string }> {
  if (d.proposedAt && d.proposedAt.getTime() > Date.now() + MIN_LEAD_MS) return { at: d.proposedAt, why: d.why.time };
  const s = await loadSettings(d.workspaceId);
  const cfg = accountSettings(s, d.accountId);
  const placed = await placeFor({ workspaceId: d.workspaceId, accountId: d.accountId, dailyCap: cfg.dailyCap, weeklyCap: cfg.weeklyCap, quiet: s.quietHours, excludeDraft: d._id as Id });
  return { at: placed.at === null ? null : new Date(placed.at), why: placed.why };
}

async function queuePost(d: IPublisherDraft): Promise<void> {
  const by = String(d.decidedBy ?? '');
  if (!(await mayEdit(d.workspaceId, by))) return failDraft(d, 'the person who approved it can no longer publish in this workspace.');
  const when = await timeFor(d);
  if (!when.at) return failDraft(d, when.why);
  try {
    const [post] = await createPosts(by, {
      source: { kind: 'clip', id: String(d.clipId) }, when: 'at', scheduledAt: when.at.toISOString(), requestKey: `pub-${String(d._id)}`,
      targets: [{ accountId: String(d.accountId), [d.platform]: d.fields }],
    }, { publisher: { draftId: d._id as Id, auto: d.auto } });
    await PublisherDraft.updateOne({ _id: d._id }, { $set: { status: 'queued', postId: new mongoose.Types.ObjectId(post.id), proposedAt: when.at, 'why.time': when.why, purgeAt: new Date(Date.now() + KEEP_MS) } });
    const label = await formatWhen(d.workspaceId, when.at);
    await logDecision({ workspaceId: d.workspaceId, kind: 'queued', draftId: d._id as Id, clipId: d.clipId, accountId: d.accountId, message: `"${d.clipTitle}" is in the queue for ${d.accountName} at ${label}. Why this time: ${when.why}` });
  } catch (error) {
    if (error instanceof PostError) return failDraft(d, error.message);
    throw error;
  }
}

/** Render finished or gave up: approved drafts of that clip go on or fail. */
async function onClip(clipId: string, ok: boolean, message?: string): Promise<void> {
  const waiting = await PublisherDraft.find({ clipId: new mongoose.Types.ObjectId(clipId), status: 'approved' });
  for (const d of waiting) {
    if (ok) await deliver(d);
    else await failDraft(d, `the clip file could not be made (${message ?? 'unknown error'}).`);
  }
}
onClipFinished(onClip);

/** After a restart: approved drafts not yet in the queue are sent on (each once, by its request key). */
export async function recoverPublisherDrafts(): Promise<number> {
  const rows = await PublisherDraft.find({ status: 'approved' });
  for (const d of rows) await deliver(d);
  return rows.length;
}
