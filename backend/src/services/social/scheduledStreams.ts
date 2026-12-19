import mongoose from 'mongoose';
import Setup, { type ISetup, type ISetupDestination } from '../../models/Setup';
import { ScheduledStream, type IScheduledStream } from '../../models/ScheduledStream';
import { SocialAccount } from '../../models/SocialAccount';
import Session, { type ISession } from '../../models/Session';
import { bookingSlot } from '../inviteEmail';
import { findSessionRole } from '../sessionAccess';
import { canOnDoc } from '../workspaceAccess';
import { setupWorkspaceId } from '../setupDestinations';
import { accountForPublish } from './accounts';
import { grants } from './oauth';
import { liveDeps, type LiveDeps } from './liveConnect';
import { pullListing, pushListing } from './scheduledPush';
import { isSetUp } from './config';
import { pacificDay } from './quota';
import { QUOTA_LOW_UNITS, SCHEDULE_UNITS } from './youtubeSchedule';
import { PLATFORM_NAME } from './types';
import { logger } from '../../utils/logger';

/**
 * Titles and scheduled streams (tracker stream-titles-schedule). Pattern
 * from YouTube Studio's scheduled streams and Restream Events: before the
 * show, each signed-in destination gets its own title, description,
 * thumbnail and privacy, and the upcoming stream appears on the platform
 * ahead of time (viewers can set a reminder). The booking stays the one
 * source of time: moving it moves every listing, cancelling it removes them
 * (services/bookingChanges.ts), going live uses them (liveConnect.ts).
 * Host only. YouTube and Twitch, through the accounts already connected for
 * going live; Facebook has no live adapter in Cue yet (a stream key still works).
 */

export class ListingError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

type Dest = ISetupDestination & { _id: mongoose.Types.ObjectId };
const SCHEDULABLE = new Set(['youtube', 'twitch']);
const THUMB_MAX = 2 * 1024 * 1024;

export interface ListingView {
  setupId: string; destinationId: string; platform: 'youtube' | 'twitch'; title: string; description: string;
  privacy: 'public' | 'unlisted' | 'private'; madeForKids: boolean; hasThumbnail: boolean; state: IScheduledStream['state'];
  startAt: string; watchUrl: string | null; error: string | null; note: string | null; onPlatform: boolean;
}

const view = (r: IScheduledStream): ListingView => ({
  setupId: String(r.setupId), destinationId: String(r.destinationId), platform: r.platform, title: r.title, description: r.description,
  privacy: r.privacy, madeForKids: r.madeForKids, hasThumbnail: Boolean(r.thumbnailType), state: r.state, startAt: r.startAt.toISOString(),
  watchUrl: r.watchUrl ?? null, error: r.error ?? null, note: r.note ?? null, onPlatform: Boolean(r.remoteId),
});

/** When the booking starts and how long it is, from its day, times and zone. */
export function sessionWindow(s: Pick<ISession, 'date' | 'startTime' | 'endTime' | 'timezone'>): { startAt: Date; minutes: number } | null {
  const slot = bookingSlot(s.date, s.startTime, s.endTime, s.timezone || 'UTC');
  return slot ? { startAt: new Date(slot.start), minutes: Math.round((slot.end - slot.start) / 60_000) } : null;
}

async function hostSession(userId: string, sessionId: string): Promise<ISession> {
  const access = await findSessionRole(sessionId, userId);
  if (!access || access.role !== 'host') throw new ListingError(404, 'That session was not found.');
  if (access.session.kind === 'meeting') throw new ListingError(409, 'A meeting is not streamed.');
  return access.session;
}

export interface Candidate { setupId: string; setupName: string; destinationId: string; platform: 'youtube' | 'twitch'; label: string | null; accountName: string | null; setUp: boolean }

/** The host's signed-in YouTube and Twitch destinations that can carry a listing. */
async function candidatesOf(hostId: string, deps: LiveDeps): Promise<Candidate[]> {
  const setups = await Setup.find({ userId: hostId }).sort({ isDefault: -1, lastUsedAt: -1 }).limit(20);
  const ids = setups.flatMap((s) => s.destinations.flatMap((d) => (d.accountId && SCHEDULABLE.has(d.platform) ? [d.accountId] : [])));
  const names = new Map((await SocialAccount.find({ _id: { $in: ids } }).select('name').lean<Array<{ _id: unknown; name: string }>>()).map((a) => [String(a._id), a.name]));
  return setups.flatMap((s) => (s.destinations as Dest[]).filter((d) => d.accountId && SCHEDULABLE.has(d.platform)).map((d) => ({
    setupId: String(s._id), setupName: s.name, destinationId: String(d._id), platform: d.platform as 'youtube' | 'twitch', label: d.label ?? null,
    accountName: names.get(String(d.accountId)) ?? null, setUp: isSetUp(deps.cfg, d.platform as 'youtube' | 'twitch'),
  })));
}

export interface QuotaNote { left: number; low: boolean; message: string | null }

async function quotaNote(deps: LiveDeps): Promise<QuotaNote> {
  const left = Math.max(0, deps.cfg.youtube.dailyQuota - (await deps.quota.used(pacificDay(deps.now()))));
  const low = left < QUOTA_LOW_UNITS;
  const listings = Math.floor(left / SCHEDULE_UNITS.insert);
  const message = left < SCHEDULE_UNITS.insert
    ? "YouTube's daily limit for Cue is used up. Listings wait until after midnight Pacific time."
    : low ? `YouTube's daily limit for Cue is running low: about ${listings} more listing change${listings === 1 ? '' : 's'} today. Uploads share it.` : null;
  return { left, low, message };
}

export async function listingsFor(userId: string, sessionId: string, deps: LiveDeps = liveDeps()) {
  const session = await hostSession(userId, sessionId);
  const rows = await ScheduledStream.find({ sessionId: session._id, state: { $ne: 'cancelled' } }).sort({ createdAt: 1 });
  const w = sessionWindow(session);
  return {
    session: { id: String(session._id), name: session.name, status: session.status, startAt: w?.startAt.toISOString() ?? null },
    candidates: await candidatesOf(String(session.userId), deps), listings: rows.map(view), quota: await quotaNote(deps),
  };
}

interface Fields { title: string; description: string; privacy: 'public' | 'unlisted' | 'private'; madeForKids: boolean }

function readFields(raw: unknown, fallbackTitle: string): Fields {
  const b = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const title = (typeof b.title === 'string' && b.title.trim() ? b.title : fallbackTitle).replace(/[<>]/g, '').trim().slice(0, 100);
  if (!title) throw new ListingError(400, 'Give the stream a title.');
  const description = typeof b.description === 'string' ? b.description.replace(/[<>]/g, '').trim().slice(0, 5000) : '';
  const privacy = b.privacy === 'unlisted' || b.privacy === 'private' ? b.privacy : 'public';
  return { title, description, privacy, madeForKids: b.madeForKids === true };
}

/** The destination in one of the host's setups the caller may edit, with its account usable by the caller in the setup's workspace. */
async function destinationFor(userId: string, hostId: string, setupId: unknown, destinationId: string): Promise<{ setup: ISetup; dest: Dest }> {
  if (typeof setupId !== 'string' || !mongoose.Types.ObjectId.isValid(setupId) || !mongoose.Types.ObjectId.isValid(destinationId)) throw new ListingError(400, 'Pick a destination from your setups.');
  const setup = await Setup.findOne({ _id: setupId, userId: hostId });
  if (!setup || !(await canOnDoc(userId, setup, 'edit'))) throw new ListingError(404, 'That setup was not found.');
  const dest = (setup.destinations as Dest[]).find((d) => String(d._id) === destinationId);
  if (!dest || !dest.accountId || !SCHEDULABLE.has(dest.platform)) throw new ListingError(400, 'Only signed-in YouTube and Twitch destinations can be listed ahead of time.');
  const acc = await accountForPublish(userId, String(dest.accountId));
  if (!acc || acc.platform !== dest.platform || String(acc.workspaceId) !== (await setupWorkspaceId(setup))) {
    throw new ListingError(409, `The ${PLATFORM_NAME[dest.platform as 'youtube']} account in this setup is not one you can use here. Pick it again in Setups.`);
  }
  if (!grants(acc.platform, acc.scopes ?? [], 'live')) throw new ListingError(409, `Cue may not go live on ${acc.name} yet. Reconnect it and allow live streaming.`);
  return { setup, dest };
}

/** PUT /api/sessions/:id/stream-listings/:destinationId {setupId, title, description, privacy, madeForKids} */
export async function saveListing(userId: string, sessionId: string, destinationId: string, body: unknown, deps: LiveDeps = liveDeps()): Promise<ListingView> {
  const session = await hostSession(userId, sessionId);
  if (session.status !== 'scheduled') throw new ListingError(409, 'Listings are set before the show: this session is not upcoming.');
  const w = sessionWindow(session);
  if (!w || w.startAt.getTime() <= deps.now()) throw new ListingError(409, 'Pick a time in the future for this session first.');
  const { setup, dest } = await destinationFor(userId, String(session.userId), (body as { setupId?: unknown } | null)?.setupId, destinationId);
  const f = readFields(body, session.name);
  const row = await ScheduledStream.findOneAndUpdate(
    { sessionId: session._id, destinationId: dest._id },
    { $set: { ...f, userId: new mongoose.Types.ObjectId(userId), setupId: setup._id, accountId: dest.accountId, platform: dest.platform, startAt: w.startAt, minutes: w.minutes, state: 'scheduled' }, $unset: { purgeAt: 1 } },
    { upsert: true, new: true },
  );
  if (!row) throw new ListingError(500, 'Could not save the listing.');
  return view(await pushListing(row, userId, deps));
}

/** Sniffs JPEG or PNG from the first bytes (the browser's type is not trusted). */
export function imageType(buf: Buffer): 'image/jpeg' | 'image/png' | null {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  return null;
}

/** PUT /api/sessions/:id/stream-listings/:destinationId/thumbnail (raw JPEG or PNG body, at most 2 MB). */
export async function saveThumbnail(userId: string, sessionId: string, destinationId: string, body: unknown, deps: LiveDeps = liveDeps()): Promise<ListingView> {
  const session = await hostSession(userId, sessionId);
  const buf = Buffer.isBuffer(body) ? body : null;
  if (!buf || !buf.length) throw new ListingError(400, 'Choose a JPEG or PNG image.');
  if (buf.length > THUMB_MAX) throw new ListingError(413, 'YouTube takes thumbnails up to 2 MB.');
  const type = imageType(buf);
  if (!type) throw new ListingError(415, 'Choose a JPEG or PNG image.');
  if (!mongoose.Types.ObjectId.isValid(destinationId)) throw new ListingError(404, 'Save the listing first.');
  const row = await ScheduledStream.findOneAndUpdate(
    { sessionId: session._id, destinationId, state: { $in: ['scheduled', 'failed'] } },
    { $set: { thumbnail: buf, thumbnailType: type, thumbnailSent: false } }, { new: true },
  );
  if (!row) throw new ListingError(404, 'Save the listing first.');
  return view(row.platform === 'youtube' && row.remoteId ? await pushListing(row, userId, deps) : row);
}

/** DELETE /api/sessions/:id/stream-listings/:destinationId: the upcoming stream is removed on the platform. */
export async function removeListing(userId: string, sessionId: string, destinationId: string, deps: LiveDeps = liveDeps()): Promise<ListingView> {
  const session = await hostSession(userId, sessionId);
  if (!mongoose.Types.ObjectId.isValid(destinationId)) throw new ListingError(404, 'That listing was not found.');
  const row = await ScheduledStream.findOne({ sessionId: session._id, destinationId, state: { $in: ['scheduled', 'failed'] } });
  if (!row) throw new ListingError(404, 'That listing was not found.');
  return view(await pullListing(row, userId, deps));
}

/** The booking moved: every upcoming listing gets the new start and length. Never throws. */
export async function moveListingsOf(session: ISession, deps: LiveDeps = liveDeps()): Promise<number> {
  const w = sessionWindow(session);
  if (!w) return 0;
  const rows = await ScheduledStream.find({ sessionId: session._id, state: { $in: ['scheduled', 'failed'] } });
  let moved = 0;
  for (const r of rows) {
    if (r.startAt.getTime() === w.startAt.getTime() && r.minutes === w.minutes && r.state === 'scheduled') continue;
    const next = await ScheduledStream.findByIdAndUpdate(r._id, { $set: { startAt: w.startAt, minutes: w.minutes } }, { new: true });
    // A booking change acts with the host's rights, never the stored row's alone.
    if (next) { await pushListing(next, String(session.userId), deps); moved++; }
  }
  return moved;
}

/** The booking was cancelled or deleted: every upcoming listing is removed on its platform. Never throws. */
export async function cancelListingsOf(sessionId: unknown, deps: LiveDeps = liveDeps()): Promise<number> {
  const rows = await ScheduledStream.find({ sessionId, state: { $in: ['scheduled', 'failed'] } });
  if (!rows.length) return 0;
  const session = await Session.findById(sessionId).select('userId').lean<{ userId?: unknown }>();
  // The host's rights decide; a session already deleted falls back to who set the listing (still checked against the account).
  for (const r of rows) await pullListing(r, String(session?.userId ?? r.userId), deps);
  return rows.length;
}

/** For bookingChanges.ts: move or cancel listings after a save, in the background. */
export function afterBookingForListings(session: ISession, slotChanged: boolean): void {
  const run = session.status === 'cancelled' ? cancelListingsOf(session._id) : slotChanged && session.status === 'scheduled' ? moveListingsOf(session) : null;
  if (run) void run.catch((e: Error) => logger.warn('Stream listings not updated', { sessionId: String(session._id), error: e.message }));
}

/** At go-live: this destination's upcoming listing, if any, claimed so it is used once. */
export async function takeListing(sessionId: string, destinationId: string): Promise<IScheduledStream | null> {
  if (!mongoose.Types.ObjectId.isValid(sessionId) || !mongoose.Types.ObjectId.isValid(destinationId)) return null;
  return ScheduledStream.findOneAndUpdate({ sessionId, destinationId, state: 'scheduled' }, { $set: { state: 'used', purgeAt: new Date(Date.now() + 30 * 86_400_000) } }, { new: true });
}

/** Account deletion / session purge: listings go with them (platform copies are left; the account is being disconnected). */
export async function deleteListingsOf(filter: { userId?: unknown; sessionId?: unknown }): Promise<void> {
  if (!filter.userId && !filter.sessionId) return;
  await ScheduledStream.deleteMany(filter);
}
