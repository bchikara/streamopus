import { ScheduledStream, type IScheduledStream } from '../../models/ScheduledStream';
import { logger } from '../../utils/logger';
import Setup from '../../models/Setup';
import { accountForPublish, tokenDepsFor } from './accounts';
import { setupWorkspaceId } from '../setupDestinations';
import { isSetUp } from './config';
import type { LiveDeps } from './liveConnect';
import { canAfford, pacificDay } from './quota';
import { withToken } from './tokens';
import { SocialError } from './types';
import { TWITCH_SCHEDULE_SCOPE, createSegment, deleteSegment, updateSegment } from './twitchSchedule';
import { deleteScheduled, insertScheduled, SCHEDULE_UNITS, setThumbnail, updateScheduled, type ScheduleInput } from './youtubeSchedule';

/**
 * Sending a show's listing (models/ScheduledStream.ts) to its platform:
 * make the upcoming stream, change it, or remove it. Each call says what
 * happened in plain words on the row (`error`, `note`) and never throws, so
 * a booking change never fails because a platform did not answer.
 */

type Row = IScheduledStream;
type Acc = NonNullable<Awaited<ReturnType<typeof accountForPublish>>>;

const DAY = 86_400_000;
const ytInput = (r: Row): ScheduleInput => ({ title: r.title, description: r.description, privacy: r.privacy, madeForKids: r.madeForKids, startAt: r.startAt });

async function spend(deps: LiveDeps, units: number): Promise<void> {
  const ok = await canAfford(deps.quota, deps.cfg.youtube.dailyQuota, units, deps.now());
  if (!ok.ok) throw new SocialError('quota', "YouTube's daily limit for Cue is used up. The upcoming stream is set after midnight Pacific time, or set it in YouTube Studio.");
}

async function youtubeSend(r: Row, acc: Acc, deps: LiveDeps): Promise<Partial<Row>> {
  const units = (r.remoteId ? SCHEDULE_UNITS.update : SCHEDULE_UNITS.insert) + (r.thumbnailType && !r.thumbnailSent ? SCHEDULE_UNITS.thumbnail : 0);
  await spend(deps, units);
  const day = pacificDay(deps.now());
  return withToken(acc, tokenDepsFor(acc, deps.http, deps.cfg), async (t) => {
    let remoteId = r.remoteId;
    let watchUrl = r.watchUrl;
    if (remoteId && (await updateScheduled(deps.http, t, remoteId, ytInput(r))) === 'gone') remoteId = undefined;
    if (!remoteId) ({ broadcastId: remoteId, watchUrl } = await insertScheduled(deps.http, t, ytInput(r)));
    await deps.quota.add(day, r.remoteId ? SCHEDULE_UNITS.update : SCHEDULE_UNITS.insert);
    let note: string | undefined;
    let thumbnailSent = r.thumbnailSent;
    if (r.thumbnailType && (!r.thumbnailSent || remoteId !== r.remoteId)) {
      const full = await ScheduledStream.findById(r._id).select('+thumbnail').lean<{ thumbnail?: Buffer }>();
      if (full?.thumbnail) {
        try {
          await setThumbnail(deps.http, t, remoteId as string, Buffer.from(full.thumbnail), r.thumbnailType);
          thumbnailSent = true;
        } catch (error) {
          if (!(error instanceof SocialError) || error.kind === 'auth') throw error;
          note = error.message;
        }
        await deps.quota.add(day, SCHEDULE_UNITS.thumbnail);
      }
    }
    return { remoteId, watchUrl, thumbnailSent, note };
  });
}

async function twitchSend(r: Row, acc: Acc, deps: LiveDeps): Promise<Partial<Row>> {
  if (!(acc.scopes ?? []).includes(TWITCH_SCHEDULE_SCOPE)) {
    throw new SocialError('reconnect', 'Cue needs permission to edit your Twitch schedule. Reconnect Twitch in Settings > Publishing accounts and allow it.');
  }
  const clientId = deps.cfg.twitch.clientId;
  const input = { title: r.title, startAt: r.startAt, minutes: r.minutes };
  return withToken(acc, tokenDepsFor(acc, deps.http, deps.cfg), async (t) => {
    let remoteId = r.remoteId;
    if (remoteId && (await updateSegment(deps.http, clientId, t, acc.externalId, remoteId, input)) === 'gone') remoteId = undefined;
    if (!remoteId) remoteId = await createSegment(deps.http, clientId, t, acc.externalId, input);
    const extra = r.description || r.thumbnailType ? 'Twitch schedules carry a title and time only; the description and thumbnail are for YouTube.' : undefined;
    return { remoteId, watchUrl: acc.handle ? `https://www.twitch.tv/${acc.handle}/schedule` : undefined, note: extra };
  });
}

/**
 * The row's account, only while `actorId` may still use it (security review
 * 2026-12-10): editor or up in the account's workspace (accountForPublish),
 * the setup destination still names that account, and the account is
 * connected to the setup's own workspace. `actorId` is the person acting
 * (save, thumbnail, remove) or the session's host when a booking change
 * moves or cancels listings. Anything else stops before a token is used.
 */
async function usableAccount(r: Row, actorId: string, deps: LiveDeps): Promise<Acc> {
  const name = r.platform === 'youtube' ? 'YouTube' : 'Twitch';
  if (!isSetUp(deps.cfg, r.platform)) throw new SocialError('fatal', `Scheduling on ${name} is coming soon to Cue.`);
  const lost = new SocialError('reconnect', `The ${name} account for this listing is no longer one you can use here. Pick it again in Setups, or change it on ${name} yourself.`);
  const acc = await accountForPublish(actorId, String(r.accountId));
  if (!acc || acc.platform !== r.platform) throw lost;
  const setup = await Setup.findById(r.setupId);
  const dest = setup?.destinations.find((d) => String((d as typeof d & { _id: unknown })._id) === String(r.destinationId));
  if (!setup || !dest || String(dest.accountId) !== String(r.accountId)) throw lost;
  if (String(acc.workspaceId) !== (await setupWorkspaceId(setup))) throw lost;
  if (acc.status === 'reconnect') throw new SocialError('reconnect', `Reconnect ${acc.name} in Settings > Publishing accounts.`);
  return acc;
}

const plain = (error: unknown, platform: string): string => (error instanceof SocialError ? error.message : `${platform === 'youtube' ? 'YouTube' : 'Twitch'} did not take the change. Try again.`);

/** Make or update the upcoming stream on the platform; the row says how it went. */
export async function pushListing(r: Row, actorId: string, deps: LiveDeps): Promise<Row> {
  try {
    const acc = await usableAccount(r, actorId, deps);
    const done = r.platform === 'youtube' ? await youtubeSend(r, acc, deps) : await twitchSend(r, acc, deps);
    const set: Record<string, unknown> = { ...done, state: 'scheduled' };
    const unset: Record<string, 1> = { error: 1 };
    if (!done.note) { delete set.note; unset.note = 1; }
    const next = await ScheduledStream.findByIdAndUpdate(r._id, { $set: set, $unset: unset }, { new: true });
    return next ?? r;
  } catch (error) {
    if (error instanceof SocialError && error.kind === 'quota' && r.platform === 'youtube') await deps.quota.exhaust(pacificDay(deps.now()), deps.cfg.youtube.dailyQuota);
    logger.warn('Stream listing not sent', { platform: r.platform, error: (error as Error).message });
    const next = await ScheduledStream.findByIdAndUpdate(r._id, { $set: { error: plain(error, r.platform), ...(r.remoteId ? {} : { state: 'failed' }) } }, { new: true });
    return next ?? r;
  }
}

/** Remove the upcoming stream on the platform (cancelled booking or listing removed); the row is kept 30 days as `cancelled`. */
export async function pullListing(r: Row, actorId: string, deps: LiveDeps): Promise<Row> {
  let error: string | undefined;
  if (r.remoteId) {
    try {
      const acc = await usableAccount(r, actorId, deps);
      if (r.platform === 'youtube') {
        await spend(deps, SCHEDULE_UNITS.remove);
        await withToken(acc, tokenDepsFor(acc, deps.http, deps.cfg), (t) => deleteScheduled(deps.http, t, r.remoteId as string));
        await deps.quota.add(pacificDay(deps.now()), SCHEDULE_UNITS.remove);
      } else {
        await withToken(acc, tokenDepsFor(acc, deps.http, deps.cfg), (t) => deleteSegment(deps.http, deps.cfg.twitch.clientId, t, acc.externalId, r.remoteId as string));
      }
    } catch (e) {
      error = `${plain(e, r.platform)} Remove the upcoming stream on ${r.platform === 'youtube' ? 'YouTube' : 'Twitch'} yourself.`;
      logger.warn('Stream listing not removed', { platform: r.platform, error: (e as Error).message });
    }
  }
  const next = await ScheduledStream.findByIdAndUpdate(r._id, {
    $set: { state: 'cancelled', purgeAt: new Date(deps.now() + 30 * DAY), ...(error ? { error } : {}) }, ...(error ? {} : { $unset: { error: 1 } }),
  }, { new: true });
  return next ?? r;
}
