import Session, { ISession } from '../models/Session';
import Setup from '../models/Setup';
import Webinar, { IWebinar } from '../models/Webinar';
import Registrant, { IRegistrant } from '../models/Registrant';
import { Track } from '../models/Track';
import { Export, Recording } from '../models/Project';
import { StreamRun } from '../models/Usage';
import Certificate from '../models/Certificate';
import { getPresignedDownloadUrl, getSmallObject } from './r2Service';
import { brandOf, hostNameOf, slotOf, webinarHome } from './webinarService';
import { onAirIfEndedEarly } from './sessionIdle';
import { hashWatchToken, looksLikeToken } from '../utils/watchToken';
import { replayAccess, watchState, type WatchState } from '../utils/webinarRules';
import { liveView, type LiveView } from '../utils/watchEmbed';
import { audienceFeedConfigured, audienceSettingsOf } from './audience/feed';
import { hasAccess } from '../utils/payments/ticketRules';
import { recordingPolicyOf } from '../utils/recordingPolicy';
import { audienceChatOpen, waitingOpen, waitingOpensAt, waitingRoomOf, type WaitingMusic } from '../utils/waitingRoomRules';
import { NOT_TRASHED } from '../utils/trashRules';
import { trashedAny } from './trash/links';
import { holdOf } from './trust/holds';
import { NOT_TAKEN_DOWN } from '../models/takedown';
import { pageOf, type PageTheme } from '../utils/webinarPageRules';
import type { PageBrand } from './webinarService';
import { embedViewerAllowed } from './embed/embedStore';
import type { Badge } from './growth/profile';
import { badgeForHome } from './whiteLabel/badge';
import { publicWhiteLabel, whiteLabelOfHome } from './whiteLabel/whiteLabel';
import { memberOpens } from './money/memberAccess';
import { tipLinkFor } from './money/creatorMoney';

/**
 * The personal watch page: before the show a countdown, while live the stream
 * (embedded when it is on YouTube, else a link), after it the replay streamed
 * from R2 through a short signed link, until access ends. Registrants only:
 * the token in the link is the only key, looked up by its hash.
 */

/** How long one signed replay link works; the page asks for a new one on each play. */
const REPLAY_LINK_SEC = 3 * 3600;

export interface Opened { w: IWebinar; session: ISession; r: IRegistrant }

/**
 * The registrant, webinar and session behind a watch link. A webinar taken
 * down by staff, or one whose host is suspended, opens nothing (services/trust/holds.ts);
 * `held: true` returns it anyway, for the pages that answer 410 and for reports.
 */
export async function openByToken(token: unknown, opts: { held?: boolean } = {}): Promise<Opened | null> {
  if (!looksLikeToken(token)) return null;
  const h = hashWatchToken(token);
  // Either secret during a WATCH_TOKEN_SECRET transition (services/watchTokenMigration.ts).
  const r = await Registrant.findOne({ $or: [{ tokenHash: h }, { tokenHashAlt: h }] });
  // A paid ticket opens nothing until paid, and nothing again once refunded or disputed.
  if (!r || !hasAccess(r.payment)) return null;
  const [w, session] = await Promise.all([Webinar.findById(r.webinarId), Session.findById(r.sessionId)]);
  if (!w || !session) return null;
  if (!opts.held && await holdOf({ ownerId: w.userId, takedown: w.takedown })) return null;
  // An embed viewer's link works only while the embed stays public (services/embed/embedStore.ts).
  if (r.source === 'embed' && !(await embedViewerAllowed(r.sessionId, w))) return null;
  // Members-only: only a member's own registration, while their membership of this host grants access (services/money/memberAccess.ts).
  if (!(await memberOpens(w, r))) return null;
  return { w, session, r };
}

export const isStreaming = async (sessionId: string): Promise<boolean> =>
  Boolean(await StreamRun.exists({ sessionId, endedAt: { $exists: false } }));

export interface ReplayFile { key: string; name: string }

/** The export the host chose, else the newest finished-show (program) recording of this session. */
export async function replayFile(w: IWebinar, session: ISession): Promise<ReplayFile | null> {
  if (w.replay.exportId) {
    const ex = await Export.findOne({ _id: w.replay.exportId, userId: w.userId, status: { $in: ['ready', 'completed'] } }).select('files name recordingId editId').lean<{ name: string; recordingId?: unknown; editId?: unknown; files?: Array<{ key: string; name: string; contentType?: string }> }>();
    const f = ex?.files?.find((x) => !x.contentType || /^(video|audio)\//.test(x.contentType));
    if (f && !(await trashedAny(ex?.recordingId, ex?.editId))) return { key: f.key, name: f.name };
  }
  const takes = await Recording.find({ sessionId: session._id, ...NOT_TRASHED, ...NOT_TAKEN_DOWN }).select('_id').lean<Array<{ _id: unknown }>>();
  if (!takes.length) return null;
  const t = await Track.findOne({ recordingId: { $in: takes.map((x) => x._id) }, sourceType: 'program', s3Key: { $exists: true, $ne: '' } })
    .sort({ createdAt: -1 }).select('s3Key name').lean<{ s3Key: string; name?: string }>();
  return t ? { key: t.s3Key, name: t.name || `${session.name}.mp4` } : null;
}

export const endedAtOf = (session: ISession): number => (session.endedAt ? new Date(session.endedAt).getTime() : slotOf(session).end);

async function liveOf(w: IWebinar, session: ISession): Promise<LiveView | null> {
  const platforms = session.live?.setupId
    ? ((await Setup.findOne({ _id: session.live.setupId, userId: w.userId }).select('destinations.platform').lean<{ destinations?: Array<{ platform: string }> }>())?.destinations ?? []).map((d) => d.platform)
    : [];
  return liveView(w.watchUrl || undefined, platforms);
}

export interface WatchView {
  title: string; description: string; host: string; name: string;
  start: number; end: number; timezone: string; state: WatchState;
  brand: PageBrand;
  /** The host's page theme (utils/webinarPageRules.ts), so the watch and replay page look like the registration page. */
  theme: PageTheme;
  live: LiveView | null; replay: { expiresAt: number | null } | null; unsubscribed: boolean;
  /** Attendance certificates are on: the page sends watch heartbeats. */
  certificates: boolean;
  /** This registrant's certificate code, once issued and not revoked. */
  certificate: string | null;
  /** View-only audience mode (services/audience/feed.ts): the page plays Cue's own feed and opens chat, Q&A, polls and hands. */
  audience: { on: boolean; chat: boolean };
  /** The audience chat takes lines now (pre-show chat in the waiting room, or the live show). */
  chatOpen: boolean;
  /** The waiting room: when it opens, whether it is open now, pre-show chat and the music (utils/waitingRoomRules.ts). */
  waiting: { opensAt: number; open: boolean; chat: boolean; music: Omit<WaitingMusic, 'soundId'> };
  /** The host turned on the viewer watermark (utils/recordingPolicy.ts): the registrant's own email, drawn over the player and replay. */
  watermark: string | null;
  /** "Made with Cue" on the page (services/whiteLabel/badge.ts): never with white label on. */
  badge: Badge;
  /** White label (services/whiteLabel/whiteLabel.ts): the name, icon and logo shown instead of Cue's; null = Cue's look. */
  whiteLabel: { name: string; favicon: string; logo: string } | null;
  /** The host's tips/membership page when open (services/money/creatorMoney.ts tipLinkFor): the Tip button. */
  money: { publicId: string; tips: boolean; members: boolean } | null;
}

/** The waiting room part of the watch page; the uploaded sound plays from GET /watch/:token/music. */
function waitingOf(w: IWebinar, session: ISession, state: WatchState, live: boolean, now: number): Pick<WatchView, 'chatOpen' | 'waiting'> {
  const slot = slotOf(session);
  const wr = waitingRoomOf(w.waitingRoom);
  const audience = audienceSettingsOf(w);
  const { kind, bed, volume } = wr.music;
  return {
    chatOpen: audienceChatOpen({ chatOn: audience.chat, preShow: wr.chat, streaming: live, cancelled: session.status === 'cancelled', now, start: slot.start, slotEnd: slot.end, settings: wr }),
    waiting: { opensAt: waitingOpensAt(slot.start, wr), open: waitingOpen({ state, start: slot.start, now, settings: wr }), chat: wr.chat, music: { kind, bed, volume } },
  };
}

export async function watchView(o: Opened, now = Date.now()): Promise<WatchView> {
  const { w, session, r } = o;
  const home = await webinarHome(session);
  const slot = slotOf(session);
  const live = await isStreaming(String(session._id));
  const file = w.replay.enabled ? await replayFile(w, session) : null;
  const access = replayAccess({ endedAt: endedAtOf(session), expiresDays: w.replay.expiresDays, now });
  const wentOnAir = await onAirIfEndedEarly(session, slot.start, now);
  const state = watchState({ status: session.status, live, slotStart: slot.start, slotEnd: slot.end, now, wentOnAir, replayEnabled: w.replay.enabled, replayReady: Boolean(file), replayOpen: access.open });
  await Registrant.updateOne({ _id: r._id }, { $set: { lastWatchedAt: new Date(now) } });
  return {
    title: session.name, description: session.description ?? '', host: await hostNameOf(w.userId), name: r.name,
    start: slot.start, end: slot.end, timezone: session.timezone, state, brand: await brandOf(w, session), theme: pageOf(w.page).theme,
    live: state === 'live' ? await liveOf(w, session) : null,
    replay: state === 'replay' ? { expiresAt: access.expiresAt } : null,
    unsubscribed: Boolean(r.unsubscribedAt),
    certificates: Boolean(w.certificate?.enabled),
    audience: { on: audienceFeedConfigured() && audienceSettingsOf(w).enabled, chat: audienceSettingsOf(w).chat },
    ...waitingOf(w, session, state, live, now),
    watermark: recordingPolicyOf(w.recordingPolicy).watermark ? r.email : null,
    certificate: (await Certificate.findOne({ webinarId: w._id, registrantId: r._id, revokedAt: { $exists: false } }).select('code').lean<{ code: string }>())?.code ?? null,
    badge: await badgeForHome(home),
    whiteLabel: publicWhiteLabel(await whiteLabelOfHome(home)),
    money: await tipLinkFor(w.userId),
  };
}

/** A short signed link to the replay, or why there is none. */
export async function replayLink(o: Opened, now = Date.now()): Promise<{ url: string } | { refused: string }> {
  const { w, session } = o;
  if (!w.replay.enabled) return { refused: 'There is no replay for this event.' };
  if (!replayAccess({ endedAt: endedAtOf(session), expiresDays: w.replay.expiresDays, now }).open) return { refused: 'The replay is no longer available.' };
  const file = await replayFile(w, session);
  if (!file) return { refused: 'The replay is not ready yet.' };
  return { url: await getPresignedDownloadUrl(file.key, REPLAY_LINK_SEC) };
}

/** Caption files are small; anything larger is not a caption file. */
const MAX_CAPTIONS_BYTES = 2 * 1024 * 1024;

/**
 * The replay's captions as WebVTT, for the watch page's player to show by
 * default (docs/ACCESSIBILITY.md): the .vtt the export wrote beside the video
 * when captions were exported with it. Null when the replay is closed or has
 * no caption file (a program recording has none).
 */
export async function replayCaptions(o: Opened, now = Date.now()): Promise<string | null> {
  const { w, session } = o;
  if (!w.replay.enabled || !w.replay.exportId) return null;
  if (!replayAccess({ endedAt: endedAtOf(session), expiresDays: w.replay.expiresDays, now }).open) return null;
  const ex = await Export.findOne({ _id: w.replay.exportId, userId: w.userId, status: { $in: ['ready', 'completed'] } }).select('files recordingId editId')
    .lean<{ recordingId?: unknown; editId?: unknown; files?: Array<{ key: string; name: string; contentType?: string }> }>();
  const vtt = ex?.files?.find((f) => f.contentType === 'text/vtt' || f.name.toLowerCase().endsWith('.vtt'));
  if (!vtt || (await trashedAny(ex?.recordingId, ex?.editId))) return null;
  const body = await getSmallObject(vtt.key, MAX_CAPTIONS_BYTES);
  return body ? body.toString('utf8') : null;
}
