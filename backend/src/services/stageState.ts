import { Server } from 'socket.io';
import { liveAudioView, readReports, type LiveAudioView } from '../utils/liveAudio';
import { RoomServiceClient } from 'livekit-server-sdk';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import mongoose from 'mongoose';
import Session from '../models/Session';
import Setup from '../models/Setup';
import { withNested, type Scene } from '../utils/sceneSchema';
import { StreamRun } from '../models/Usage';
import { DEFAULT_BRAND, type BrandKit } from '../utils/brandSchema';
import { kitForSetup, stageKit } from './brandKits';
import { normalizeShow, type ShowState } from '../utils/showState';
import { showClockOf } from '../utils/showClock';
import { normalizeBanners, type SavedBanner } from '../utils/showBanners';
import { talkbacksOf, type Talkback } from './talkback';
import { talksOf, type Talk } from './talkStore';
import { emitStage, roomMirror } from './stageView';
import { emitStagePatched, isMeetingSession } from './stagePatches';
import { liveNextScene } from './nextSceneStore';
import type { NextScene } from '../utils/nextScene';
import { needingConsent } from '../utils/recordingConsent';
import { skipOf, type RecordSkip } from '../utils/recordSelection';
import { consentedAmong } from './recordingConsent';
import { emitOverlayFromStage } from './overlayFeed';
import { interactAirOf } from './interactStore';
import { streamChatAirOf } from './streamChat/chatAir';
import { ATTENDEE_FIELDS, attendeeViewOf, type AttendeeView } from './attendeeState';
import { boardAirOf } from './whiteboardStore';
import { emitPresenterStage } from './presenterFeed';
import { sessionScenes } from './sceneOverlayStore';
import { phonesOnStage } from './phoneCamera';
import { withPhones } from '../utils/phoneCameraToken';
import { normalizeMix, type ProgramMix } from '../utils/programMix';
import { forgetMirror, markMirrored, mirroredHash, mirrorHash } from './stageMirrorStore';

export { endTalksOf, startTalk, talksOf, type Talk } from './talkStore';

/**
 * Who is on stage, who is backstage, and who is talking privately, for one
 * session. The host is always on stage. Producers are never on stage (they
 * run the show and are not recorded). Every other crew member is a guest who
 * is either on stage or backstage.
 *
 * Private talks live in the studio store (Redis, services/talkStore.ts): they
 * are momentary (a check-in before going on, a cue) and end when either side
 * leaves, but a backend restart or a second server must not drop them.
 * A talk is directional: `by` (host or producer) talks to `with`. Its rules
 * for who hears whom are applied by every client (lib/studio/routing.ts).
 */

export interface LiveScene {
  setupId: string;
  setupName: string;
  sceneId: string;
  /** All scenes of the setup, for the studio's scene strip. */
  /** Every scene of the setup in full, so Studio Mode can preview the next one and hotkeys can find theirs. */
  scenes: Scene[];
  /** The active scene's layers, so the studio preview draws what the stream draws. */
  active: Scene;
  /** The setup's brand kit (colours, fonts, name tags, frames) that the scene's tokens resolve to. */
  brand: BrandKit;
  /** The on-air scene was edited while on air; viewers still see the pinned version until it is sent to air. */
  pending?: boolean;
  /** On air (a stream, or the finished show being made): edits to the on-air scene wait for Send to air. */
  held?: boolean;
  /** The host picked this setup for the session (session.live), i.e. a stream is being prepared; false when it is only the default setup. */
  chosen?: boolean;
  /** The setup's saved Show panel banners (utils/showBanners.ts). */
  banners?: SavedBanner[];
}

/** How one person is framed in the stream: Fill (crop) or Fit (whole video), and the crop's focus in percent. */
export interface SeatLook { fit: 'fill' | 'fit'; fx: number; fy: number; flip?: boolean }

export interface StageState {
  sessionId: string;
  hostId: string;
  /** Everyone on stage, the host first. */
  stage: string[];
  /** The same people in the order they sit in the stream (the host can be moved too). */
  order: string[];
  /** Per-person framing; people not listed use the grid's own fit, centred. */
  looks: Record<string, SeatLook>;
  producers: string[];
  talks: Talk[];
  /** Each producer's push-to-talk target and whether they are talking (services/talkback.ts). */
  talkback: Talkback[];
  scene: LiveScene | null;
  /** What guests may do: share a screen, chat, unmute themselves (services/guestPermissions.ts). */
  guestCan: GuestCan;
  /** Guests the host asked to unmute, who may while `guestCan.unmute` is off. */
  mayUnmute: string[];
  /** The live show (utils/showState.ts) and the server clock when this was sent, so clients can correct their own clock for the countdown. */
  show: ShowState;
  serverNow: number;
  /** The session has ended: the stream renderer is sent an empty stage (services/stageView.ts roomMirror). */
  ended?: boolean;
  /** Studio Mode's lined-up scene, shared by the crew (utils/nextScene.ts). Never sent to guests. */
  next: NextScene | null;
  /**
   * Guests who have to agree to be recorded first (utils/recordingConsent.ts):
   * asked onto the stage and held backstage until they agree, or on stage
   * without a record, which stops a take from starting. A guest sees only themselves.
   */
  needConsent: string[];
  /** Rehearsal, raised hands, spotlight and presenters (services/attendeeState.ts). */
  rehearsal: AttendeeView['rehearsal'];
  hands: AttendeeView['hands'];
  spotlight: AttendeeView['spotlight'];
  presenters: AttendeeView['presenters'];
  /** The program mix (utils/programMix.ts); the crew's copy in full, a guest the on-stage levels only with mix-minus on (services/stageView.ts). */
  mix?: ProgramMix;
  /** What is left out of each person's own tracks (utils/recordSelection.ts); a guest gets only their own entry. */
  recordSkip: RecordSkip;
  /** Mix-minus: guests hear the program mix without themselves. */
  mixMinus: boolean;
  /** Live mic processing and voice effects (utils/liveAudio.ts): the crew's copy has every report, a guest's only the labels. */
  liveAudio?: LiveAudioView;
}

export interface GuestCan { screen: boolean; chat: boolean; unmute: boolean }

export const guestCanOf = (s: { guestCan?: Partial<GuestCan> | null }): GuestCan => ({ screen: s.guestCan?.screen !== false, chat: s.guestCan?.chat !== false, unmute: s.guestCan?.unmute !== false });

export async function readStageState(sessionId: string): Promise<StageState | null> {
  if (!mongoose.Types.ObjectId.isValid(sessionId)) return null;
  const s = await Session.findById(sessionId).select('userId status stage stageAsk crew live sceneOverlay seats recordingActive recordingStartTime recordingPausedAt recordingPauses recordProgram audioOnly guestCan mayUnmute slides show mix recordSkip mixMinus audioReports voiceFx ' + ATTENDEE_FIELDS);
  if (!s) return null;
  const hostId = String(s.userId);
  // An ended session shows no setup (not even the host's default one).
  const live = s.status === 'ended' ? null : await liveSetup(hostId, s.live?.setupId ? String(s.live.setupId) : undefined);
  // A producer's session-only edits laid over the setup (services/sceneOverlayStore.ts).
  const scenes: Scene[] = live ? sessionScenes(s, String(live._id), live.scenes as Scene[]) : [];
  const picked = live ? (scenes.find((x) => x.id === s.live?.sceneId) ?? scenes[0]) : null;
  // Scene sources inside it travel with it, so the preview and the stream can draw them.
  const current = picked && live ? withNested(picked, scenes) : null;
  const onAir = await onAirVersion(sessionId, s, current);
  const active = onAir.active ? withSlides(onAir.active, s.slides) : null;
  const { pending, held } = onAir;
  keepActive(activeScenes, sessionId, active ?? null, s.status === 'ended');
  const stage = [hostId, ...(s.stage ?? []).map(String).filter((id) => id !== hostId)];
  const asked = (s.stageAsk ?? []).map(String);
  // Independent reads at once (Mongo and Redis round trips; load test 2026-12-10, studio signalling).
  const [kit, interact, chat, board, consented, next, talks, talkback, phones, liveAt] = await Promise.all([
    live ? kitForSetup(live) : null,
    interactAirOf(sessionId), streamChatAirOf(sessionId), boardAirOf(sessionId),
    consentedAmong(sessionId, [...asked, ...stage].filter((id) => id !== hostId)),
    liveNextScene(sessionId, live && active ? { setupId: String(live._id), sceneId: active.id, scenes } : null),
    talksOf(sessionId), talkbacksOf(sessionId),
    // Phone cameras the crew put on stage sit right after their owner (services/phoneCamera.ts); people-only rules use `stage`.
    s.status === 'ended' ? [] : phonesOnStage(sessionId),
    // The timer source's "since we went live" (utils/showClock.ts): the earliest stream still going out.
    s.status === 'ended' ? null : liveSince(sessionId),
  ]);
  // The setup's own kit, else its workspace's default kit (services/brandKits.ts), never another workspace's.
  const brand = stageKit(kit) ?? DEFAULT_BRAND;
  keepActive(activeBrands, sessionId, brand, s.status === 'ended');
  // The poll or question on stream (services/interactStore.ts) rides with the show to the studio and the stream renderer;
  // the on-air scene and when it went on air travel with it too, so in animations start together everywhere.
  const show: ShowState = { ...normalizeShow(s.show), interact, chat, board, scene: { id: active?.id ?? '', at: typeof s.live?.at === 'number' ? s.live.at : 0 }, clock: showClockOf({ liveAt, recordingActive: s.recordingActive, recordingStartTime: s.recordingStartTime, recordingPausedAt: s.recordingPausedAt, recordingPauses: s.recordingPauses }) };
  const looks: Record<string, SeatLook> = {};
  for (const l of s.seats?.look ?? []) if (stage.includes(String(l.userId))) looks[String(l.userId)] = { fit: l.fit, fx: l.fx, fy: l.fy, flip: Boolean(l.flip) };
  const guests = (s.crew ?? []).filter((c) => c.role === 'guest').map((c) => String(c.userId));
  const needConsent = needingConsent({ hostId, stage, asked, guests, consented });
  const producers = (s.crew ?? []).filter((c) => c.role === 'producer').map((c) => String(c.userId));
  return {
    sessionId,
    hostId,
    ...(s.status === 'ended' ? { ended: true } : {}),
    stage: withPhones(stage, phones, producers),
    order: withPhones(seatOrder(stage, (s.seats?.order ?? []).map(String)), phones, producers),
    looks,
    producers,
    talks,
    talkback,
    guestCan: guestCanOf(s),
    mayUnmute: (s.mayUnmute ?? []).map(String),
    show,
    serverNow: Date.now(),
    next,
    needConsent,
    mix: normalizeMix(s.mix),
    recordSkip: skipOf(s.recordSkip),
    mixMinus: s.mixMinus === true,
    liveAudio: liveAudioView(readReports(s.audioReports), s.voiceFx?.guests === true, true),
    ...attendeeViewOf(s, hostId, stage),
    scene: live && active ? { setupId: String(live._id), setupName: live.name, sceneId: active.id, scenes: scenes.map((x) => withNested(x, scenes)), active, brand, pending, held, chosen: Boolean(s.live?.setupId), banners: normalizeBanners(live.banners) } : null,
  };
}

/**
 * Off-air editing (OBS Studio Mode, Restream's preview/edit mode): while a
 * session is on air (the finished-show recording, or a stream going out) the scene viewers see
 * is pinned at the version they first saw. Editing it in the scene editor
 * changes the setup but not what goes out; `pending` tells the studio, and
 * "Send to air" (socket scene:publish) clears the pin so the edited version
 * is pinned instead. Off air, edits show at once and the pin is dropped.
 */
async function onAirVersion(sessionId: string, s: { recordingActive?: boolean; recordProgram?: boolean; audioOnly?: boolean; live?: { pinned?: { sceneId: string; scene: unknown } } }, current: Scene | null): Promise<{ active: Scene | null; pending: boolean; held: boolean }> {
  if (!current) return { active: null, pending: false, held: false };
  const onAir = await sessionOnAir(sessionId, s);
  const pin = s.live?.pinned;
  if (!onAir) {
    if (pin) await Session.updateOne({ _id: sessionId }, { $unset: { 'live.pinned': 1 } });
    return { active: current, pending: false, held: false };
  }
  if (pin && pin.sceneId === current.id && pin.scene) {
    const pinned = pin.scene as Scene;
    return { active: pinned, pending: JSON.stringify(pinned) !== JSON.stringify(current), held: true };
  }
  // Just went on air, or switched scenes on air: what is on screen now is what goes out.
  await Session.updateOne({ _id: sessionId }, { $set: { 'live.pinned': { sceneId: current.id, scene: JSON.parse(JSON.stringify(current)), at: new Date() } } });
  return { active: current, pending: false, held: true };
}

/** A scene is on air: a stream is going out, or the finished-show recording is composing it. A plain take records each person's own tracks, not the scene. */
/** Server time the earliest stream of this session still going out started; null when none is. */
async function liveSince(sessionId: string): Promise<Date | null> {
  const run = await StreamRun.findOne({ sessionId, endedAt: { $exists: false } }).sort({ startedAt: 1 }).select('startedAt').lean<{ startedAt?: Date } | null>();
  return run?.startedAt ?? null;
}

export async function sessionOnAir(sessionId: string, s: { recordingActive?: boolean; recordProgram?: boolean; audioOnly?: boolean }): Promise<boolean> {
  const composing = Boolean(s.recordingActive) && Boolean(s.recordProgram) && !s.audioOnly;
  return composing || Boolean(await StreamRun.exists({ sessionId, endedAt: { $exists: false } }));
}

/**
 * The host's live slide position (socket slide:set) written into each
 * click-to-advance slideshow of the on-air scene and the scenes inside it, so
 * the studio preview and the stream draw the same picture with no extra
 * channel. The setup itself keeps the starting picture.
 */
export function withSlides(scene: Scene, slides: Record<string, number> | undefined): Scene {
  if (!slides || !Object.keys(slides).length) return scene;
  const set = (x: Scene): Scene => ({
    ...x,
    layers: x.layers.map((l) => (l.type === 'slideshow' && l.props.advance === 'click' && typeof slides[l.id] === 'number' ? { ...l, props: { ...l.props, index: slides[l.id] } } : l)),
    ...(x.nested ? { nested: x.nested.map(set) } : {}),
  });
  return set(scene);
}

/** People on stage in their saved seats; anyone without a seat yet (just brought on) sits after them. */
export function seatOrder(stage: string[], saved: string[]): string[] {
  const seated = saved.filter((id, i) => stage.includes(id) && saved.indexOf(id) === i);
  return [...seated, ...stage.filter((id) => !seated.includes(id))];
}

/** The setup a session shows: the one chosen for it, else the host's default. */
export async function liveSetup(hostId: string, setupId?: string) {
  const query = setupId && mongoose.Types.ObjectId.isValid(setupId) ? { _id: setupId, userId: hostId } : { userId: hostId, isDefault: true };
  // Plain objects: the scenes are read, never saved through this document (hydrating them cost CPU on every stage change).
  const setup = await Setup.findOne(query).select('name scenes brandId banners userId workspaceId')
    .lean<{ _id: mongoose.Types.ObjectId; name: string; scenes: Scene[]; brandId?: mongoose.Types.ObjectId; banners?: SavedBanner[]; userId?: mongoose.Types.ObjectId; workspaceId?: mongoose.Types.ObjectId }>();
  if (!setup || !Array.isArray(setup.scenes) || setup.scenes.length === 0) return null;
  return setup;
}

/** Full definition of each session's active scene and its brand, for the room metadata mirror (read just before, in this process). */
const activeScenes = new Map<string, Scene | null>();
const activeBrands = new Map<string, BrandKit>();
const ACTIVE_KEEP = 5000;

/** Keeps the newest ACTIVE_KEEP sessions; an ended session is dropped. */
function keepActive<T>(map: Map<string, T>, sessionId: string, value: T, ended: boolean): void {
  map.delete(sessionId);
  if (ended) return;
  if (map.size >= ACTIVE_KEEP) map.delete(map.keys().next().value as string);
  map.set(sessionId, value);
}

/**
 * The stream renderer (LiveKit egress template) has no Cue account, so it
 * learns who is on stage from the room's metadata. Mirroring the stage here is
 * what keeps backstage guests and producers out of the stream. Private talks
 * go too, as who started one only: that person is off air (frontend
 * lib/studio/routing.ts heardOnAir); whom they talk to stays in the control room.
 */
let roomService: RoomServiceClient | null = null;

/**
 * Mirrors the on-air view to the room's metadata. A write that would leave it
 * as it is costs no LiveKit call: the last written hash is shared by every API
 * process (services/stageMirrorStore.ts), so a change made by another process
 * in between is never skipped. `force` writes anyway: on join and before an
 * egress starts, where the LiveKit room may be new (an emptied room is closed
 * and a later one starts with no metadata).
 */
export async function mirrorStageToRoom(state: StageState, opts: { force?: boolean } = {}): Promise<void> {
  const { sessionId } = state;
  try {
    roomService ??= new RoomServiceClient(env.LIVEKIT_WS_URL.replace(/^ws(s?):\/\//, 'http$1://'), env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET);
    // Every participant can read room metadata, guests too: only what is on air goes in (services/stageView.ts roomMirror).
    const mirror = roomMirror(state, activeScenes.get(sessionId) ?? null, activeBrands.get(sessionId) ?? DEFAULT_BRAND);
    const hash = mirrorHash(mirror);
    if (!opts.force && !state.ended && (await mirroredHash(sessionId)) === hash) return;
    await roomService.updateRoomMetadata(sessionId, JSON.stringify(mirror));
    // An ended session keeps nothing: its next mirror (if any) writes again.
    if (state.ended) await forgetMirror(sessionId);
    else await markMirrored(sessionId, hash);
  } catch (error) {
    // The room may not exist yet (nobody has joined LiveKit); the next change mirrors it.
    await forgetMirror(sessionId).catch(() => undefined);
    logger.debug('Stage not mirrored to room', { sessionId, error: (error as Error).message });
  }
}

interface Lane { running: Promise<void> | null; pending: Promise<void> | null }
const lanes = new Map<string, Lane>();

/**
 * Sends the session's stage to everyone. At most one broadcast per session
 * runs at a time in this process: changes made while one runs share a single
 * follow-up broadcast that starts after it (it reads the newest state, so no
 * change is lost), instead of each reading and sending everything again.
 */
export function broadcastStage(io: Server, sessionId: string): Promise<void> {
  const lane = lanes.get(sessionId) ?? { running: null, pending: null };
  lanes.set(sessionId, lane);
  if (lane.pending) return lane.pending;
  const start = async (): Promise<void> => {
    lane.pending = null;
    const run = broadcastNow(io, sessionId);
    lane.running = run;
    try {
      await run;
    } finally {
      if (lane.running === run) lane.running = null;
      if (!lane.running && !lane.pending) lanes.delete(sessionId);
    }
  };
  if (!lane.running) return start();
  lane.pending = lane.running.catch(() => undefined).then(start);
  return lane.pending;
}

async function broadcastNow(io: Server, sessionId: string): Promise<void> {
  const state = await readStageState(sessionId);
  if (!state) return;
  // Independent sends, at once: the crew get it all and each guest a projection (services/stageView.ts), the
  // stream renderer the room metadata, the setup's overlay pages (OBS) and presenter windows the same change.
  // A meeting's people get numbered copies and small changes (services/stagePatches.ts); a show's the whole state.
  const toPeople = (await isMeetingSession(sessionId)) ? emitStagePatched(io, state) : emitStage(io, state);
  await Promise.all([toPeople, mirrorStageToRoom(state), emitOverlayFromStage(io, state), emitPresenterStage(io, state)]);
}

/** People whose sockets are in the room right now (user ids). */
export async function presentUserIds(io: Server, sessionId: string): Promise<Set<string>> {
  const sockets = await io.in(`studio:${sessionId}`).fetchSockets();
  return new Set(sockets.map((s) => String((s.data as { userId?: string }).userId ?? '')).filter(Boolean));
}
