import { Server, Socket } from 'socket.io';
import mongoose from 'mongoose';
import Session from '../../models/Session';
import Setup from '../../models/Setup';
import { logger } from '../../utils/logger';
import { MAX_SLIDES, withNested } from '../../utils/sceneSchema';
import { findSessionRole } from '../../services/sessionAccess';
import { broadcastStage, endTalksOf, presentUserIds, readStageState, startTalk } from '../../services/stageState';
import { sendStage } from '../../services/stageView';
import { handOver, staleSeatFor } from '../../utils/seatHandoff';
import { splitForStage } from '../../utils/recordingConsent';
import { consentedAmong } from '../../services/recordingConsent';
import { ensureBackupCopy } from '../../services/backupCopy';
import { hasDeck, maySlide } from '../../utils/presenter';
import { presentationStopped, slideChanged } from '../../services/annotationStore';
import { sendAnnotation } from './presenterHandlers';
import { keepUploadReport } from '../../services/recap/uploadReports';
import { setCameraOnStage } from '../../services/phoneCamera';
import { isMeetingSession, sendStageNumbered } from '../../services/stagePatches';
import { ownerOfPhone } from '../../utils/phoneCameraToken';

/**
 * Backstage: bring guests on stage, send them back, talk privately, and relay
 * each guest's device status to the people running the show. Only the host
 * and producers move people or start talks; the server checks every request.
 * See docs/BACKSTAGE_RESEARCH.md for the research and rules.
 */

const me = (socket: Socket): string | undefined => (socket.data as { userId?: string }).userId;

async function runner(socket: Socket, sessionId: string) {
  const access = await findSessionRole(sessionId, me(socket));
  if (!access || (access.role !== 'host' && access.role !== 'producer')) return null;
  return access;
}

function deny(socket: Socket, message: string): void {
  socket.emit('stage-error', { message });
}

async function isGuestOnCrew(sessionId: string, userId: string): Promise<boolean> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return false;
  const found = await Session.exists({ _id: sessionId, crew: { $elemMatch: { userId, role: 'guest' } } });
  return Boolean(found);
}

const UPLOAD_PHASES = new Set(['none', 'recording', 'uploading', 'finishing', 'saved', 'failed']);
const MAX_SECONDS_LEFT = 86_400;

interface UploadReport { phase: string; percent: number | null; secondsLeft: number | null; offline?: boolean }

/** Only the fields the People panel reads, bounded; anything else is dropped. */
function parseUploadReport(value: unknown): UploadReport | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (typeof v.phase !== 'string' || !UPLOAD_PHASES.has(v.phase)) return null;
  const num = (n: unknown, max: number): number | null => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.min(max, Math.round(n)) : null);
  return { phase: v.phase, percent: num(v.percent, 100), secondsLeft: num(v.secondsLeft, MAX_SECONDS_LEFT), ...(v.offline === true ? { offline: true } : {}) };
}

export function registerStageHandlers(io: Server, socket: Socket): void {
  socket.on('stage:get', async ({ sessionId }: { sessionId: string }) => {
    const access = await findSessionRole(sessionId, me(socket));
    if (!access) return;
    const state = await readStageState(sessionId);
    if (!state) return;
    // A meeting's numbered copy (services/stagePatches.ts): also how a client whose number did not match catches up.
    if (await isMeetingSession(sessionId)) await sendStageNumbered(io, socket, state, access.role, broadcastStage);
    else sendStage(socket, state, access.role);
  });

  socket.on('stage:set', async ({ sessionId, userId, on }: { sessionId: string; userId: string; on: boolean }) => {
    try {
      if (!(await runner(socket, sessionId))) return deny(socket, 'Only the host or a producer can move people.');
      if (!(await isGuestOnCrew(sessionId, userId))) return deny(socket, 'That person is not a guest on this session.');
      // A guest who has not agreed to be recorded is asked first and stays backstage until they do (utils/recordingConsent.ts).
      const agreed = on && (await consentedAmong(sessionId, [userId])).has(userId);
      const change = !on ? { $pull: { stage: userId, stageAsk: userId } } : agreed ? { $addToSet: { stage: userId }, $pull: { stageAsk: userId } } : { $addToSet: { stageAsk: userId } };
      await Session.updateOne({ _id: sessionId }, change);
      // Going on air ends a backstage check-in (StreamYard does the same).
      if (agreed) await endTalksOf(sessionId, userId);
      await broadcastStage(io, sessionId);
      // Brought on stage mid-take: their backup copy starts too.
      if (agreed) void ensureBackupCopy(sessionId, String(userId));
    } catch (error) {
      logger.error('stage:set failed', { sessionId, error: (error as Error).message });
    }
  });

  // A connected phone camera on or off stage (services/phoneCamera.ts): the crew's call, like a person.
  socket.on('stage:phone', async ({ sessionId, userId, on }: { sessionId: string; userId: unknown; on: unknown }) => {
    try {
      if (!(await runner(socket, sessionId))) return deny(socket, 'Only the host or a producer can put a phone camera on stage.');
      if (typeof userId !== 'string' || !(await setCameraOnStage(sessionId, userId, on === true))) return deny(socket, 'That phone camera is not connected.');
      await broadcastStage(io, sessionId);
    } catch (error) {
      logger.error('stage:phone failed', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('stage:all-on', async ({ sessionId }: { sessionId: string }) => {
    try {
      if (!(await runner(socket, sessionId))) return deny(socket, 'Only the host or a producer can move people.');
      const present = await presentUserIds(io, sessionId);
      const session = await Session.findById(sessionId).select('crew');
      const guests = (session?.crew ?? []).filter((c) => c.role === 'guest' && present.has(String(c.userId))).map((c) => String(c.userId));
      const { on, ask } = splitForStage(guests, await consentedAmong(sessionId, guests));
      if (on.length || ask.length) await Session.updateOne({ _id: sessionId }, { $addToSet: { stage: { $each: on }, stageAsk: { $each: ask } } });
      if (on.length) await Session.updateOne({ _id: sessionId }, { $pull: { stageAsk: { $in: on } } });
      for (const g of on) await endTalksOf(sessionId, g);
      await broadcastStage(io, sessionId);
      for (const g of on) void ensureBackupCopy(sessionId, g);
    } catch (error) {
      logger.error('stage:all-on failed', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('talk:start', async ({ sessionId, userId }: { sessionId: string; userId: string }) => {
    try {
      const access = await runner(socket, sessionId);
      if (!access) return deny(socket, 'Only the host or a producer can start a private talk.');
      // The host's mic is recording whenever a recording runs, so a private talk would be on tape.
      if (access.role === 'host' && access.session.recordingActive) {
        return deny(socket, 'Your mic is recording. Ask your producer to talk, or stop recording first.');
      }
      const present = await presentUserIds(io, sessionId);
      if (!present.has(userId) || userId === me(socket)) return deny(socket, 'That person is not in the room.');
      if (!(await startTalk(sessionId, String(me(socket)), userId))) return deny(socket, 'They are already talking with someone.');
      await broadcastStage(io, sessionId);
    } catch (error) {
      logger.error('talk:start failed', { sessionId, error: (error as Error).message });
    }
  });

  socket.on('talk:end', async ({ sessionId }: { sessionId: string }) => {
    const id = me(socket);
    if (!id || !(await findSessionRole(sessionId, id))) return;
    if (await endTalksOf(sessionId, id)) await broadcastStage(io, sessionId);
  });

  // Swap two people's seats in the stream (StreamYard: drag one feed onto another).
  socket.on('stage:swap', async ({ sessionId, a, b }: { sessionId: string; a: string; b: string }) => {
    try {
      if (!(await runner(socket, sessionId))) return deny(socket, 'Only the host or a producer can move people.');
      const state = await readStageState(sessionId);
      const order = state?.order ?? [];
      const i = order.indexOf(String(a)), j = order.indexOf(String(b));
      if (i < 0 || j < 0 || i === j) return deny(socket, 'Both people need to be on stage to swap seats.');
      [order[i], order[j]] = [order[j], order[i]];
      // Phone cameras always sit right after their owner (readStageState), so only people are saved.
      await Session.updateOne({ _id: sessionId }, { $set: { 'seats.order': order.filter((id) => !ownerOfPhone(id)) } });
      await broadcastStage(io, sessionId);
    } catch (error) {
      logger.error('stage:swap failed', { sessionId, error: (error as Error).message });
    }
  });

  // How one person is framed: Fill or Fit, where the crop centres, and mirrored or not.
  socket.on('stage:look', async ({ sessionId, userId, fit, fx, fy, flip }: { sessionId: string; userId: string; fit: unknown; fx: unknown; fy: unknown; flip?: unknown }) => {
    try {
      if (!(await runner(socket, sessionId))) return deny(socket, 'Only the host or a producer can change how people are framed.');
      const state = await readStageState(sessionId);
      if (!state?.stage.includes(String(userId)) || ownerOfPhone(userId)) return deny(socket, 'That person is not on stage.');
      const pct = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(100, Math.max(0, Math.round(v))) : 50);
      const look = { userId, fit: fit === 'fit' ? 'fit' : 'fill', fx: pct(fx), fy: pct(fy), flip: flip === true };
      // One atomic write (pipeline update), so two quick changes can never leave two entries for one person.
      const uid = new mongoose.Types.ObjectId(String(userId));
      await Session.updateOne({ _id: sessionId }, [{
        $set: { 'seats.look': { $concatArrays: [{ $filter: { input: { $ifNull: ['$seats.look', []] }, cond: { $ne: ['$$this.userId', uid] } } }, [{ ...look, userId: uid }]] } },
      }]);
      await broadcastStage(io, sessionId);
    } catch (error) {
      logger.error('stage:look failed', { sessionId, error: (error as Error).message });
    }
  });

  // Switch what the stream shows. The setup must belong to the session's host.
  // Send the edited version of the on-air scene to viewers (off-air editing, services/stageState.ts).
  socket.on('scene:publish', async ({ sessionId }: { sessionId: string }) => {
    try {
      if (!(await runner(socket, sessionId))) return deny(socket, 'Only the host or a producer can change what is on air.');
      await Session.updateOne({ _id: sessionId }, { $unset: { 'live.pinned': 1 } });
      await broadcastStage(io, sessionId);
    } catch (error) {
      logger.error('scene:publish failed', { sessionId, error: (error as Error).message });
    }
  });

  // Without a scene id it chooses the setup for the session (Go live, Plan the stream): its first scene, or the one on air if it is already in use.
  socket.on('scene:set', async ({ sessionId, setupId, sceneId: asked }: { sessionId: string; setupId?: string; sceneId?: string }) => {
    try {
      const access = await runner(socket, sessionId);
      if (!access) return deny(socket, 'Only the host or a producer can switch scenes.');
      const ownerSetup = setupId ?? (access.session.live?.setupId ? String(access.session.live.setupId) : undefined);
      const setup = ownerSetup && mongoose.Types.ObjectId.isValid(ownerSetup)
        ? await Setup.findOne({ _id: ownerSetup, userId: access.session.userId }).select('scenes').lean()
        : await Setup.findOne({ userId: access.session.userId, isDefault: true }).select('scenes').lean();
      const sceneId = asked ?? (setup && String(access.session.live?.setupId ?? '') === String(setup._id) ? access.session.live?.sceneId : undefined) ?? setup?.scenes[0]?.id;
      const next = setup?.scenes.find((x) => x.id === sceneId);
      if (!setup || !next || !sceneId) return deny(socket, setup && !setup.scenes.length ? 'That setup has no scenes yet.' : 'That scene is not in this setup.');
      const before = access.session.live?.sceneId;
      await Session.updateOne({ _id: sessionId }, { $set: { live: { setupId: setup._id, sceneId, at: Date.now() } } });
      await broadcastStage(io, sessionId);
      // Marks belong to what was on screen (services/annotationStore.ts): a new scene clears them unless
      // kept; a scene with no deck means the presentation stopped, so everything resets.
      if (before !== sceneId) sendAnnotation(io, null, sessionId, hasDeck(withNested(next, setup.scenes)) ? slideChanged(sessionId) : presentationStopped(sessionId));
    } catch (error) {
      logger.error('scene:set failed', { sessionId, error: (error as Error).message });
    }
  });

  // Next or previous slide of a click-to-advance slideshow on air (host, producer or a guest presenter; a clicker sends Page Down/Up).
  socket.on('slide:set', async ({ sessionId, layerId, index }: { sessionId: string; layerId: unknown; index: unknown }) => {
    try {
      const access = await findSessionRole(sessionId, me(socket));
      if (!access || !maySlide(access.role, me(socket), (access.session.presenters ?? []).map(String))) return deny(socket, 'Only the host, a producer or a presenter can change slides.');
      if (typeof layerId !== 'string' || !/^[\w-]{1,40}$/.test(layerId) || typeof index !== 'number' || !Number.isFinite(index)) return;
      await Session.updateOne({ _id: sessionId }, { $set: { [`slides.${layerId}`]: Math.max(0, Math.min(MAX_SLIDES - 1, Math.round(index))) } });
      await broadcastStage(io, sessionId);
      // Marks drawn on the old slide go with it, unless the presenter keeps them (services/annotationStore.ts).
      sendAnnotation(io, null, sessionId, slideChanged(sessionId));
    } catch (error) {
      logger.error('slide:set failed', { sessionId, error: (error as Error).message });
    }
  });

  // A returning guest on a new device (a new guest account) takes back their empty seat (utils/seatHandoff.ts).
  socket.on('stage:take-seat', async ({ sessionId, userId }: { sessionId: string; userId: string }) => {
    try {
      const access = await runner(socket, sessionId);
      if (!access) return deny(socket, 'Only the host or a producer can move people.');
      const present = await presentUserIds(io, sessionId);
      if (!present.has(String(userId))) return deny(socket, 'That person is not in the room.');
      const s = access.session;
      const ids = (xs: unknown[] | undefined) => (xs ?? []).map(String);
      const crew = (s.crew ?? []).map((c) => ({ userId: String(c.userId), name: c.name ?? '', role: c.role }));
      const from = staleSeatFor(String(userId), crew, ids(s.stage), present);
      if (!from) return deny(socket, 'There is no empty seat for them to take back.');
      // A new device is a new guest account: it agrees to be recorded before taking the seat.
      if (!(await consentedAmong(sessionId, [String(userId)])).has(String(userId))) {
        await Session.updateOne({ _id: sessionId }, { $addToSet: { stageAsk: String(userId) } });
        return broadcastStage(io, sessionId);
      }
      const looks = (s.seats?.look ?? []).map((l) => ({ userId: String(l.userId), fit: l.fit, fx: l.fx, fy: l.fy, flip: Boolean(l.flip) }));
      const next = handOver({ stage: ids(s.stage), order: ids(s.seats?.order), looks }, from, String(userId));
      const oid = (id: string) => new mongoose.Types.ObjectId(id);
      // Only if the old seat is still there: a second click, or the old device coming back, changes nothing.
      await Session.updateOne({ _id: sessionId, stage: oid(from) }, { $set: {
        stage: next.stage.map(oid), 'seats.order': next.order.map(oid), 'seats.look': next.looks.map((l) => ({ ...l, userId: oid(l.userId) })),
      } });
      await endTalksOf(sessionId, String(userId));
      await broadcastStage(io, sessionId);
    } catch (error) {
      logger.error('stage:take-seat failed', { sessionId, error: (error as Error).message });
    }
  });

  // A guest's own device report, passed only to the people running the show.
  socket.on('backstage:status', async ({ sessionId, status }: { sessionId: string; status: Record<string, unknown> }) => {
    const id = me(socket);
    if (!id || !socket.rooms.has(`studio:${sessionId}`)) return;
    io.to(`studio:${sessionId}:control`).emit('backstage-status', { userId: id, status, at: Date.now() });
  });

  // Each recorded person's own upload (host and guests), so the people running the show see who is still saving.
  socket.on('upload:status', ({ sessionId, report }: { sessionId: string; report: unknown }) => {
    const id = me(socket);
    if (!id || typeof sessionId !== 'string' || !socket.rooms.has(`studio:${sessionId}`)) return;
    const parsed = parseUploadReport(report);
    if (!parsed) return;
    const at = Date.now();
    io.to(`studio:${sessionId}:control`).emit('upload-status', { userId: id, report: parsed, at });
    // The last one stays a few minutes for the host's recap after the show (services/recap/recapParts.ts).
    keepUploadReport(sessionId, id, parsed, at);
  });

  // 'disconnecting', not 'disconnect': rooms are still known at this point.
  socket.on('disconnecting', async () => {
    const id = me(socket);
    if (!id) return;
    for (const room of Array.from(socket.rooms)) {
      const m = /^studio:([0-9a-f]{24})$/.exec(room);
      if (m && (await endTalksOf(m[1], id))) await broadcastStage(io, m[1]);
    }
  });
}
