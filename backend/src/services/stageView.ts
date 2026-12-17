import type { Server, Socket } from 'socket.io';
import { OUT_GRACE_MS, type ShowState } from '../utils/showState';
import type { LiveScene, StageState, Talk } from './stageState';
import type { Talkback } from './talkback';
import type { NextScene } from '../utils/nextScene';
import { crewRoomOf, isCrewIn } from './crewRoom';
import { DEFAULT_MIX, mirrorMix } from '../utils/programMix';
import { skipFor } from '../utils/recordSelection';

/**
 * Who gets which copy of the stage state (docs/research/reports "Cue studio
 * roles and flow", "What syncs to whom"). The crew (host and producers, the
 * room studio:<id>:control) get everything. A guest gets only what their
 * screen and their audio routing need:
 *
 * - who is on stage, their seats and framing, who runs the show (ids only;
 *   names come from the people list), the guest rules;
 * - the scene that is on air now and its brand (viewers see it anyway), never
 *   the setup's other scenes, its name, or whether there are unsent edits;
 * - the show graphics that are on air, never the Show panel's prepared text;
 * - their own private talk in full. Someone else's talk keeps only who
 *   started it (`with` is blank): that person is off the stage's audio, so
 *   every client must stop playing them (lib/studio/routing.ts canHear), but
 *   who they are talking to is nobody else's business;
 * - push-to-talk only when it reaches them (to them, or to everyone);
 * - whether they themselves were asked to unmute, not the list of others;
 * - never the crew's lined-up next scene (Studio Mode, utils/nextScene.ts);
 * - whether they themselves still have to agree to be recorded, not who else does.
 *
 * Pure (types only), so a check can run it with nothing started
 * (services/__checks__/stage-view.check.ts).
 */

/** Same shape as the crew's, so every client reads it with the same code; the fields just carry less. */
export type GuestStageState = StageState;

/** A talk the viewer is not in: who started it, nothing about whom with. */
const hiddenTalk = (t: Talk): Talk => ({ by: t.by, with: '' });

/** Talks as `me` may see them: mine in full, the rest as "someone is in a talk". */
export function talksFor(talks: Talk[], me: string): Talk[] {
  return talks.map((t) => (t.by === me || t.with === me ? t : hiddenTalk(t)));
}

/** Push-to-talk that reaches a guest: aimed at them or at everyone. 'host' never reaches a guest. */
export function guestTalkback(talkback: Talkback[], me: string): Talkback[] {
  return talkback.filter((t) => t.by !== me && (t.to === 'all' || t.to === me));
}

/**
 * The show as viewers see it: graphics that are off carry no text. The
 * countdown stays (its numbers are on screen whenever the scene has one).
 */
export function onAirShow(show: ShowState, now: number = Date.now()): ShowState {
  // Taken off air a moment ago: still on screen while its out animation plays, so it keeps its text until then.
  const leaving = (at: number | null | undefined) => typeof at === 'number' && at > 0 && now < at + OUT_GRACE_MS;
  const lt = show.lowerThird;
  return {
    ...show,
    goal: show.goal.on || leaving(show.goal.at) ? show.goal : { on: false, label: '', current: 0, target: 0, at: show.goal.at },
    ticker: show.ticker.on || leaving(show.ticker.at) ? show.ticker : { on: false, text: '', at: show.ticker.at },
    lowerThird: lt && (lt.on || leaving(lt.hiddenAt ?? lt.until)) ? lt : null,
    lastMoment: '',
    // People's banner titles are prepared text: only the crew's copy carries them.
    titles: {},
  };
}

/** Only the on-air scene: no setup name or id, no other scenes, no "edited, not sent" flag. */
function onAirScene(scene: LiveScene | null): LiveScene | null {
  if (!scene) return null;
  return { setupId: '', setupName: '', sceneId: scene.sceneId, scenes: [], active: scene.active, brand: scene.brand };
}

/** The stage state one guest receives. */
export function guestStageView(state: StageState, me: string): GuestStageState {
  return {
    sessionId: state.sessionId,
    hostId: state.hostId,
    stage: state.stage,
    order: state.order,
    looks: state.looks,
    producers: state.producers,
    talks: talksFor(state.talks, me),
    talkback: guestTalkback(state.talkback, me),
    scene: onAirScene(state.scene),
    guestCan: state.guestCan,
    mayUnmute: state.mayUnmute.filter((id) => id === me),
    show: onAirShow(state.show, state.serverNow),
    serverNow: state.serverNow,
    next: null,
    needConsent: state.needConsent.filter((id) => id === me),
    // Everyone sees the rehearsal, the hand queue (names are public in People), the spotlight and who presents.
    rehearsal: state.rehearsal,
    hands: state.hands,
    spotlight: state.spotlight,
    presenters: state.presenters,
    // What is left out of this guest's own recording, never anyone else's; and whether they hear the mix-minus.
    recordSkip: skipFor(state.recordSkip, me),
    mixMinus: state.mixMinus,
    // Voice-effect labels and whether guests may use one; never anyone's processing report.
    liveAudio: { guestsFx: state.liveAudio?.guestsFx === true, fx: state.liveAudio?.fx ?? {} },
    // With mix-minus on, the levels of the people on stage (the same as the room metadata, which every participant can read).
    ...(state.mixMinus ? { mix: mirrorMix(state.mix ?? DEFAULT_MIX, state.stage) } : {}),
  };
}

/**
 * What the stream renderer reads from the LiveKit room metadata. Every
 * participant (guests too) can read room metadata, so it carries only what is
 * on air: the on-air scene, the on-air show, and who is off air in a talk.
 */
export function roomMirror(state: StageState, scene: unknown, brand: unknown) {
  // An ended session draws nothing: no people, no scene, no show (studio roles audit #4).
  if (state.ended) return { v: 3, ended: true, stage: [], host: state.hostId, order: [], looks: {}, scene: null, brand: null, show: null, talks: [], spotlight: null, at: Date.now() };
  return {
    v: 3, stage: state.stage, host: state.hostId, order: state.order, looks: state.looks,
    scene, brand, show: onAirShow(state.show, state.serverNow), talks: state.talks.map(hiddenTalk), spotlight: state.spotlight,
    // The program mix for people on stage (utils/programMix.ts): levels only, applied by the renderer.
    mix: mirrorMix(state.mix ?? DEFAULT_MIX, state.stage), at: Date.now(),
  };
}

const userOf = (data: unknown): string => String((data as { userId?: string } | undefined)?.userId ?? '');
type Role = 'host' | 'producer' | 'guest';

/** One socket's copy: the crew's in full, a guest's projected. */
export function sendStage(socket: Pick<Socket, 'emit' | 'data'>, state: StageState, role: Role): void {
  socket.emit('stage-state', role === 'guest' ? guestStageView(state, userOf(socket.data)) : state);
}

/**
 * Everyone in the studio: the control room in full (one broadcast), each guest
 * their own projection. The full copy also needs the person to be the host or
 * a producer in this very state (a cheap re-check, services/crewRoom.ts): a
 * socket still in the control room after a demotion is left out of the
 * broadcast (socket ids are rooms) and gets the guest's copy. It is not made to
 * leave here: a state read just before a promotion would evict a new producer;
 * role changes and removals move rooms themselves (services/roleChange.ts).
 */
export async function emitStage(io: Server, state: StageState): Promise<void> {
  const control = crewRoomOf(state.sessionId);
  const sockets = await io.in([`studio:${state.sessionId}`, control]).fetchSockets();
  const stale = sockets.filter((s) => s.rooms.has(control) && !isCrewIn(state, userOf(s.data)));
  (stale.length ? io.to(control).except(stale.map((s) => s.id)) : io.to(control)).emit('stage-state', state);
  for (const s of sockets) if (!s.rooms.has(control) || stale.includes(s)) s.emit('stage-state', guestStageView(state, userOf(s.data)));
}

/** Push-to-talk changes: the control room sees every producer's, a guest only what reaches them. */
export async function emitTalkbackTo(io: Server, sessionId: string, talkback: Talkback[]): Promise<void> {
  const control = `studio:${sessionId}:control`;
  io.to(control).emit('talkback-state', { sessionId, talkback });
  const sockets = await io.in(`studio:${sessionId}`).fetchSockets();
  for (const s of sockets) if (!s.rooms.has(control)) s.emit('talkback-state', { sessionId, talkback: guestTalkback(talkback, userOf(s.data)) });
}

/** The crew's lined-up scene changed: only the control room hears it (a guest's projection never carries it). */
export function emitNextScene(io: Pick<Server, 'to'>, sessionId: string, next: NextScene | null): void {
  io.to(`studio:${sessionId}:control`).emit('next-scene', { sessionId, next });
}
