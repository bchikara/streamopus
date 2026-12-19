import mongoose from 'mongoose';
import { env } from '../../config/env';
import { EngageSettings, type IEngageSettings } from '../../models/EngageComment';
import { SocialAccount } from '../../models/SocialAccount';
import { logger } from '../../utils/logger';
import { runTick } from '../monitoring/jobs';
import { getLlm } from '../llm';
import { fetchHttp } from '../social/accounts';
import { isSetUp, socialConfig } from '../social/config';
import { YT_FORCE_SSL } from '../social/oauth';
import { META_ENGAGE_SCOPES } from '../social/metaOAuth';
import { mongoQuotaStore } from '../social/quotaStore';
import { autopilotOn, runAutopilot } from './autopilot';
import { makeBudget, mongoEngageStore, type EngageBudget } from './budget';
import { draftContext, syncAccount, type SyncDeps } from './sync';
import { ADAPTERS } from './platforms';
import { autopilotAllowed } from '../billing/entitlements';
import { workspaceOwner } from '../billing/payers';

/**
 * The Engager's timed loop (WORKER_SPECS 'engage-poll', every minute):
 * makes sure every account that granted comment access has a settings row,
 * then polls the accounts that are due (a few per pass), and runs autopilot
 * for those that turned it on. Each account's next poll is set by sync.ts
 * (ENGAGE_POLL_MIN while it has a post from the last week, else 4x).
 */

const EVERY_MS = 60_000;
const PER_PASS = 10;

export function engageBudget(): EngageBudget {
  const yt = socialConfig().youtube;
  return makeBudget(mongoQuotaStore, mongoEngageStore, { limit: yt.dailyQuota, uploadUnits: yt.uploadUnits, engageShare: env.ENGAGE_YT_SHARE, reserveUploads: env.ENGAGE_RESERVE_UPLOADS });
}

export const syncDeps = (): SyncDeps => ({ http: fetchHttp, budget: engageBudget(), keepDays: env.ENGAGE_KEEP_DAYS, pollMin: env.ENGAGE_POLL_MIN });

/** A settings row for every account that may read comments (YouTube with force-ssl or the full youtube scope; Instagram/Facebook connected for comments). */
export async function ensureSettings(): Promise<number> {
  const accs = await SocialAccount.find({
    platform: { $in: Object.keys(ADAPTERS) },
    $or: [
      { platform: 'youtube', scopes: { $in: [YT_FORCE_SSL, 'https://www.googleapis.com/auth/youtube'] } },
      { platform: 'instagram', scopes: { $all: META_ENGAGE_SCOPES.instagram } },
      { platform: 'facebook', scopes: { $all: META_ENGAGE_SCOPES.facebook } },
    ],
  })
    .select('_id workspaceId').lean<Array<{ _id: mongoose.Types.ObjectId; workspaceId: mongoose.Types.ObjectId }>>();
  let made = 0;
  for (const a of accs) {
    const r = await EngageSettings.updateOne({ accountId: a._id }, { $setOnInsert: { accountId: a._id, workspaceId: a.workspaceId, nextPollAt: new Date() } }, { upsert: true });
    made += r.upsertedCount;
  }
  return made;
}

/** One account: poll, then autopilot. */
export async function engageAccount(s: IEngageSettings): Promise<{ added: number; autoSent: number }> {
  const deps = syncDeps();
  const r = await syncAccount(s, deps);
  const fresh = await EngageSettings.findOne({ accountId: s.accountId });
  if (!fresh || !autopilotOn(fresh)) return { added: r.added, autoSent: 0 };
  const acc = await SocialAccount.findById(s.accountId).select('userId workspaceId').lean<{ userId: mongoose.Types.ObjectId; workspaceId?: mongoose.Types.ObjectId }>();
  // A plan without autopilot (Creator, or a trial that ended) leaves the replies for a person.
  // Fail closed: no payer found (no workspace, or it was deleted) means no autopilot.
  const payer = (await workspaceOwner(acc?.workspaceId)) ?? (acc?.userId ? String(acc.userId) : null);
  if (!(await autopilotAllowed(payer))) return { added: r.added, autoSent: 0 };
  const autoSent = await runAutopilot(fresh, { ...deps, llm: getLlm(), connectorId: String(acc?.userId ?? ''), context: draftContext });
  return { added: r.added, autoSent };
}

export async function engagePass(now = Date.now()): Promise<number> {
  const cfg = socialConfig();
  if (!isSetUp(cfg, 'youtube') && !isSetUp(cfg, 'instagram') && !isSetUp(cfg, 'facebook')) return 0;
  await ensureSettings();
  const due = await EngageSettings.find({ nextPollAt: { $lte: new Date(now) } }).sort({ nextPollAt: 1 }).limit(PER_PASS);
  for (const s of due) {
    // Claim the turn first so two servers never poll the same account at once.
    const claimed = await EngageSettings.updateOne({ _id: s._id, nextPollAt: s.nextPollAt }, { $set: { nextPollAt: new Date(now + 10 * 60_000) } });
    if (!claimed.modifiedCount) continue;
    await engageAccount(s).catch((e: Error) => logger.warn('Engager pass failed for an account', { error: e.message }));
  }
  return due.length;
}

export function startEngager(): void {
  const tick = () => void runTick('engage-poll', () => engagePass());
  setInterval(tick, EVERY_MS).unref();
  setTimeout(tick, 45_000).unref();
}

/** "Check now": polls one account at once unless it was polled in the last minute. */
export async function checkNow(accountId: mongoose.Types.ObjectId): Promise<{ added: number; autoSent: number } | null> {
  const s = await EngageSettings.findOneAndUpdate(
    { accountId, $or: [{ lastPolledAt: { $exists: false } }, { lastPolledAt: { $lt: new Date(Date.now() - 60_000) } }] },
    { $set: { lastPolledAt: new Date() } },
  );
  if (!s) return null;
  return engageAccount(s);
}
