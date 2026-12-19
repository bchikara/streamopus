import mongoose from 'mongoose';
import { Clip } from '../../models/Clip';
import { Project, Recording } from '../../models/Project';
import { PublisherDraft, type IPublisherDraft } from '../../models/PublisherDraft';
import { PublisherSettings, type IPublisherAccount } from '../../models/PublisherSettings';
import { SocialAccount } from '../../models/SocialAccount';
import { SocialPost } from '../../models/SocialPost';
import { workspaceIdOfDoc } from '../activity';
import { Workspace } from '../../models/Workspace';
import { autopilotAllowed } from '../billing/entitlements';
import { accountForPublish } from '../social/accounts';
import { socialConfig } from '../social/config';
import { platforms } from '../social/platformRegistry';
import { applyDisclosure } from '../social/aiDisclosure';
import { takeIsAiMade } from '../social/provenance';
import { sponsorTagFor } from '../money/sponsors';
import { applySponsor } from '../../utils/payments/sponsorRules';
import { getLlm, type LlmClient } from '../llm';
import { logger } from '../../utils/logger';
import { writeClipCopy } from './copy';
import { logDecision } from './log';
import { placeFor } from './placement';
import { autoVerdict, MAX_DRAFTS_PER_RUN, pickClips, platformFields, type ClipCopy, type ClipFacts } from './rules';
import { accountSettings, loadSettings, mayEdit, publishable, type SettingsLean } from './settings';
import { approve } from './drafts';
import { formatWhen } from './when';
import { rankScores } from '../momentScore/rankScore';

/**
 * One Publisher run over one recording's clips (the Clipper's output): for
 * every account in drafts or autopilot mode, the best clips above the bar
 * get words (AI or rules) and a time (posting times, quiet hours, caps), and
 * land in the approval list; autopilot approves the ones its rules allow.
 * Safe to run twice: one draft per clip and account, ever.
 */

type Id = mongoose.Types.ObjectId;

export interface RunSummary { drafted: number; autoApproved: number; skipped: number; note: string }

interface ClipRow { _id: Id; userId: Id; projectId: Id; recordingId: Id; title: string; transcript: string; score: number; scoreBy?: 'ai' | 'detector'; status: string; kind?: string; reasons?: string[]; hostMarked?: boolean; startSec: number; endSec: number; adjustedStartSec?: number; adjustedEndSec?: number }

interface RunCtx { wsId: Id; s: SettingsLean; recordingId: Id; clips: ClipRow[]; llm: LlmClient | null; copies: Map<string, Promise<{ copy: ClipCopy; by: 'ai' | 'rules' }>>; sum: RunSummary }

const facts = (c: ClipRow): ClipFacts => ({
  id: String(c._id), title: c.title, score: c.score, scoreBy: c.scoreBy, kind: c.kind, status: c.status, reasons: c.reasons ?? [], hostMarked: Boolean(c.hostMarked),
  durationSec: Math.max(0, (c.adjustedEndSec ?? c.endSec) - (c.adjustedStartSec ?? c.startSec)),
});

/** The Publisher ranks by the calibrated clip score (learned weights, the AI read as one signal when current), else Clip.score (momentScore/rankScore.ts). */
export const withMomentScores = (clips: ClipRow[], recordingId: Id): Promise<ClipRow[]> => rankScores(clips, recordingId);

async function alreadyDone(accountId: Id, clipIds: Id[]): Promise<{ done: Set<string>; drafted: number }> {
  const [drafts, posts] = await Promise.all([
    PublisherDraft.find({ accountId, clipId: { $in: clipIds } }).select('clipId').lean<Array<{ clipId: Id }>>(),
    SocialPost.find({ accountId, 'source.kind': 'clip', 'source.id': { $in: clipIds }, status: { $ne: 'cancelled' } }).select('source.id').lean<Array<{ source: { id: Id } }>>(),
  ]);
  return { done: new Set([...drafts.map((d) => String(d.clipId)), ...posts.map((p) => String(p.source.id))]), drafted: drafts.length };
}

function copyOf(ctx: RunCtx, c: ClipRow): Promise<{ copy: ClipCopy; by: 'ai' | 'rules' }> {
  const key = String(c._id);
  let p = ctx.copies.get(key);
  if (!p) { p = writeClipCopy(ctx.llm, String(c.userId), { title: c.title, transcript: c.transcript }, { workspaceId: String(ctx.wsId) }); ctx.copies.set(key, p); }
  return p;
}

/** Whether autopilot's person may still act for this account (editor, may publish with it). */
async function autopilotRights(ctx: RunCtx, cfg: IPublisherAccount): Promise<boolean> {
  if (!cfg.setBy) return false;
  // A plan without autopilot (Creator, or a trial that ended) drafts for a person instead.
  const ws = await Workspace.findById(ctx.wsId).select('ownerId').lean<{ ownerId?: Id }>();
  // Fail closed: a workspace without an owner (or gone) never runs autopilot.
  if (!(await autopilotAllowed(ws?.ownerId ? String(ws.ownerId) : null))) return false;
  return (await mayEdit(ctx.wsId, cfg.setBy)) && Boolean(await accountForPublish(String(cfg.setBy), String(cfg.accountId)));
}

async function draftOne(ctx: RunCtx, acc: { _id: Id; name: string; platform: string }, cfg: IPublisherAccount, c: ClipRow, clipWhy: string): Promise<void> {
  const { copy, by } = await copyOf(ctx, c);
  const words = platformFields(acc.platform, copy, { madeForKids: cfg.madeForKids });
  const adapter = platforms.get(acc.platform);
  if (!words || !adapter) return;
  // An avatar take's drafts carry the AI label from the start, as the composer's do (createPosts applies it again on approval).
  // A sponsored show's drafts carry the paid partnership line and the sponsor's link too (utils/payments/sponsorRules.ts).
  const fields = applyDisclosure(adapter.disclosure, applySponsor(acc.platform, words, await sponsorTagFor(c.recordingId)), await takeIsAiMade(c.recordingId)).input;
  const placed = await placeFor({ workspaceId: ctx.wsId, accountId: acc._id, dailyCap: cfg.dailyCap, weeklyCap: cfg.weeklyCap, quiet: ctx.s.quietHours });
  let draft: IPublisherDraft;
  try {
    draft = await PublisherDraft.create({
      workspaceId: ctx.wsId, userId: c.userId, accountId: acc._id, platform: acc.platform, accountName: acc.name, clipId: c._id, recordingId: c.recordingId, projectId: c.projectId,
      clipTitle: c.title, score: c.score, fields, copyBy: by, proposedAt: placed.at === null ? null : new Date(placed.at), why: { clip: clipWhy, time: placed.why },
    });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return;
    throw error;
  }
  ctx.sum.drafted++;
  const ready = Boolean(platforms.get(acc.platform)?.status(socialConfig()).setUp);
  const rights = cfg.mode === 'auto' ? await autopilotRights(ctx, cfg) : false;
  const v = autoVerdict({ mode: cfg.mode, paused: ctx.s.paused, score: c.score, autoThreshold: cfg.autoThreshold, placed: placed.at !== null, ready });
  const verdict = v.approve && !rights ? { approve: false, why: 'The person who turned on autopilot can no longer publish with this account, so it waits for your approval.' } : v;
  const when = placed.at === null ? 'no time yet' : await formatWhen(ctx.wsId, new Date(placed.at));
  await logDecision({
    workspaceId: ctx.wsId, kind: 'draft', userId: c.userId, recordingId: c.recordingId, clipId: c._id, accountId: acc._id, draftId: draft._id as Id,
    message: `Drafted "${c.title}" for ${acc.name} (${by === 'ai' ? 'words by AI' : 'words by the built-in rules'}), proposed for ${when}. Why this clip: ${clipWhy} Why this time: ${placed.why} ${verdict.why}`,
  });
  if (verdict.approve && cfg.setBy && (await approve(draft, String(cfg.setBy), true))) {
    ctx.sum.autoApproved++;
    await logDecision({ workspaceId: ctx.wsId, kind: 'auto', recordingId: c.recordingId, clipId: c._id, accountId: acc._id, draftId: draft._id as Id, message: `${verdict.why} "${c.title}" for ${acc.name}.` });
  }
}

async function runAccount(ctx: RunCtx, acc: { _id: Id; name: string; platform: string }): Promise<void> {
  const cfg = accountSettings(ctx.s, acc._id);
  if (cfg.mode === 'off') return;
  const adapter = platforms.get(acc.platform);
  if (!adapter) {
    await logDecision({ workspaceId: ctx.wsId, kind: 'skip', accountId: acc._id, recordingId: ctx.recordingId, message: `${acc.name}: publishing to ${acc.platform} is not available yet, so nothing was drafted.` });
    return;
  }
  const { done, drafted } = await alreadyDone(acc._id, ctx.clips.map((c) => c._id));
  // The limit is per take and account, not per run: a second run never adds to a take already drafted in full.
  const max = Math.max(0, MAX_DRAFTS_PER_RUN - drafted);
  const { picks, skips } = pickClips(ctx.clips.map(facts), { threshold: ctx.s.draftThreshold, media: adapter.rules.media, done, platform: adapter.name, max });
  const under = skips.filter((k) => k.clip.score < ctx.s.draftThreshold && !done.has(k.clip.id));
  const other = skips.filter((k) => !under.includes(k));
  ctx.sum.skipped += skips.length;
  if (under.length) await logDecision({ workspaceId: ctx.wsId, kind: 'skip', accountId: acc._id, recordingId: ctx.recordingId, message: `${acc.name}: ${under.length} clip${under.length === 1 ? '' : 's'} scored under your ${ctx.s.draftThreshold} (best ${Math.round(Math.max(...under.map((k) => k.clip.score)))}), not drafted.` });
  for (const k of other) await logDecision({ workspaceId: ctx.wsId, kind: 'skip', accountId: acc._id, recordingId: ctx.recordingId, clipId: new mongoose.Types.ObjectId(k.clip.id), message: `${acc.name}: "${k.clip.title}" not drafted. ${k.why}` });
  const byId = new Map(ctx.clips.map((c) => [String(c._id), c]));
  for (const p of picks) {
    const row = byId.get(p.clip.id);
    if (row) await draftOne(ctx, acc, cfg, row, p.why);
  }
}

/** Runs the Publisher over one recording. Returns null when the Publisher is off for its workspace. */
export async function runForRecording(recordingId: string, llm: LlmClient | null = getLlm()): Promise<RunSummary | null> {
  if (!mongoose.Types.ObjectId.isValid(recordingId)) return null;
  const rec = await Recording.findById(recordingId).select('projectId name').lean<{ _id: Id; projectId: Id; name?: string }>();
  const show = rec ? await Project.findById(rec.projectId).select('userId workspaceId').lean<{ userId?: Id; workspaceId?: Id }>() : null;
  const wsId = show ? await workspaceIdOfDoc(show) : null;
  if (!rec || !wsId) return null;
  const s = await loadSettings(wsId);
  if (!s.enabled) return null;
  const sum: RunSummary = { drafted: 0, autoApproved: 0, skipped: 0, note: '' };
  if (s.paused) {
    sum.note = `Paused: "${rec.name ?? 'Untitled'}" was not drafted.`;
    await logDecision({ workspaceId: wsId, kind: 'skip', recordingId: rec._id, message: `Publisher is paused, so the clips of "${rec.name ?? 'Untitled'}" were not drafted. Run it again after resuming.` });
  } else {
    const rows = await Clip.find({ recordingId: rec._id, status: { $ne: 'discarded' } })
      .select('userId projectId recordingId title transcript score status kind reasons hostMarked startSec endSec adjustedStartSec adjustedEndSec').lean<ClipRow[]>();
    const clips = await withMomentScores(rows, rec._id);
    const accounts = (await SocialAccount.find({ workspaceId: wsId, status: 'connected' }).sort({ connectedAt: 1 })
      .lean<Array<{ _id: Id; name: string; platform: string; scopes?: string[] }>>()).filter(publishable);
    const ctx: RunCtx = { wsId, s, recordingId: rec._id, clips, llm, copies: new Map(), sum };
    for (const acc of accounts) await runAccount(ctx, acc);
    sum.note = `"${rec.name ?? 'Untitled'}": ${clips.length} clip${clips.length === 1 ? '' : 's'} looked at, ${sum.drafted} drafted, ${sum.autoApproved} approved by autopilot.`;
    await logDecision({ workspaceId: wsId, kind: 'run', recordingId: rec._id, message: `Run finished. ${sum.note}` });
  }
  await PublisherSettings.updateOne({ workspaceId: wsId }, { $set: { lastRun: { at: new Date(), ...sum } } });
  logger.info('Publisher run finished', { recordingId, drafted: sum.drafted, autoApproved: sum.autoApproved, skipped: sum.skipped });
  return sum;
}

/** "Run now": the workspace's takes with clips from the last 14 days, newest first (at most 10). */
export async function recentRecordingsWithClips(projectIds: Id[]): Promise<string[]> {
  const since = new Date(Date.now() - 14 * 86_400_000);
  const ids = await Clip.aggregate<{ _id: Id }>([
    { $match: { projectId: { $in: projectIds }, createdAt: { $gte: since }, status: { $ne: 'discarded' } } },
    { $group: { _id: '$recordingId', at: { $max: '$createdAt' } } },
    { $sort: { at: -1 } }, { $limit: 10 },
  ]);
  return ids.map((r) => String(r._id));
}
