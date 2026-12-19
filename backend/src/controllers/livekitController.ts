import { Request, Response } from 'express';
import { notifyWebinarLive } from '../services/webinarReminders';
import { logger } from '../utils/logger';
import { bump } from '../services/monitoring/signals';
import { recordActivity } from '../services/activity';
import { env } from '../config/env';
import { findSessionRole } from '../services/sessionAccess';
import { egressClient, livekitConfig, syncStageToRoom } from '../services/livekitServer';
import { openStreamRun, refuseStream, settleStreams } from '../services/usage';
import { getIOSafe } from '../services/socketService';
import { broadcastStage } from '../services/stageState';
import { acceptableStreamUrl, streamTargets } from '../utils/streamUrl';
import { guestSources } from '../services/guestPermissions';
import { endRehearsalFor } from '../services/attendeeState';
import { guestCanOf } from '../services/stageState';
import { guestLiveView } from '../services/liveView';
import { hostConnected } from '../services/hostPresence';
import { hostSetupGroups, type CanvasGroup, type GoLiveWith } from '../services/hostSetups';
import { mayStartStream } from '../utils/producerControl';
import { listLiveStreams, liveStreamsOf, pushLiveState } from '../services/liveStreams';
import { alertSourcesCheck, alertSourcesLive } from '../services/alerts/sources/wiring';
import User from '../models/User';
import { participantMetadata } from '../utils/tilePhoto';
import { noteStreamUpdate, watchStream } from '../services/streamHealth/monitor';
import { noteStoppedOnPurpose } from '../services/streamHealth/persist';
import { refuseForSession } from '../services/billing/sessionGate';
import { sendRefusal } from '../services/billing/entitlements';
import { ensureViewerRun } from '../services/viewers/collector';
import { tokenRoom } from '../services/breakouts';
import { holdOf } from '../services/trust/holds';
import { refuseMeetingSeat } from '../services/billing/meetingSeats';
import { parseBreakoutRoomName } from '../utils/breakouts';
import { canvasEncoding, isStreamQuality, type StreamCanvas, type StreamQuality } from '../utils/egressEncoding';
import { audiencePushFor } from '../services/audience/feed';
import { pushRefresh } from '../services/audience/push';
import { withAudienceTarget } from '../utils/audienceRules';
import { LIVEKIT_TOKEN_TTL_SECONDS, wasRemoved } from '../services/livekitKick';
import { endBroadcastsOf } from '../services/social/liveConnect';
import { forgetTargets, parseRefs, rememberTargets, resolveTargets, targetsOnEgress } from '../services/liveTargets';
import { encodingForGroup, planLimitsFor } from '../services/streamEncoding';
import type { SharedEncoding } from '../utils/streamPresets';
import type { BackupMode } from '../utils/streamHealth/backup';
import { dropRelays, plainMetas, planDelivery, type Delivery } from '../services/streamDelivery';
import { attachRelays, relayIdOfUrl, stopRelay, stopRelaysOf } from '../services/streamDelay';

export const generateToken = async (req: Request, res: Response): Promise<void> => {
  try {
    const { AccessToken, TrackSource } = await import('livekit-server-sdk');
    const { roomName, participantName, name } = req.body;
    if (!roomName) {
      res.status(400).json({ error: 'roomName is required' });
      return;
    }

    // A room is a session. Only its host and crew may join, and identity is
    // always the caller's own user id so nobody can appear as someone else.
    // The main room is the session's id; a breakout room (services/breakouts.ts) only for the people in it.
    const target = await tokenRoom(String(roomName), req.user?.userId);
    const access = target ? await findSessionRole(target.sessionId, req.user?.userId) : null;
    if (!target || !access || wasRemoved(access.session, String(req.user?.userId))) {
      res.status(403).json({ error: 'You are not on this session' });
      return;
    }
    // The host suspended: nobody gets into the room, crew included (services/trust/holds.ts).
    const hold = await holdOf({ ownerId: access.session.userId });
    if (hold) { res.status(hold.status).json({ error: hold.message, code: 'removed' }); return; }
    // The meeting's main room at its plan's size: someone new gets no token (services/billing/meetingSeats.ts).
    const full = target.room === target.sessionId ? await refuseMeetingSeat(access.session, String(req.user?.userId), access.role) : null;
    if (full) { res.status(full.status).json({ error: full.message, message: full.message, code: full.code }); return; }
    const resolvedIdentity = String(req.user?.userId);
    const given = typeof name === 'string' && name.trim() ? name : typeof participantName === 'string' ? participantName : '';
    const resolvedName = given.trim().slice(0, 80) || resolvedIdentity;
    // The room is always derived on the server, never the caller's spelling of it.
    const room = target.room;

    const { apiKey, apiSecret, wsUrl } = livekitConfig();
    // The tile photo comes from the account (Settings, or a guest's green room), never from the caller's request.
    const me = await User.findById(resolvedIdentity).select('picture').lean<{ picture?: string | null }>().catch(() => null);
    const at = new AccessToken(apiKey, apiSecret, {
      identity: resolvedIdentity,
      name: resolvedName,
      metadata: participantMetadata(access.role, me?.picture),
      // Short: LiveKit refreshes connected clients itself, a dropped one rejoins with a new token (services/livekitKick.ts).
      ttl: LIVEKIT_TOKEN_TTL_SECONDS,
    });
    // A guest's grant leaves out the screen while the host has screen sharing off for guests, unless they were made a presenter.
    // Producers publish only the push-to-talk mic: never a camera or a screen (owner decision 2026-11-24).
    // In a meeting a producer is a co-host who takes part on camera like anyone else (live-large-meetings).
    const showProducer = access.role === 'producer' && access.session.kind !== 'meeting';
    const canPublishSources = access.role === 'guest' ? guestSources(guestCanOf(access.session), (access.session.presenters ?? []).map(String).includes(String(resolvedIdentity))) : showProducer ? [TrackSource.MICROPHONE] : [];
    at.addGrant({ roomJoin: true, room, canPublish: true, canSubscribe: true, canPublishData: true, ...(canPublishSources.length ? { canPublishSources } : {}) });
    const token = await at.toJwt();

    // The identity goes back too: a studio tab that joined as someone else sees
    // the browser's account changed under it and stops instead of rejoining.
    // Two tabs of one account: LiveKit keeps the newer join and disconnects the
    // older with DUPLICATE_IDENTITY, which that client shows without retrying.
    res.json({ token, wsUrl, identity: resolvedIdentity });
  } catch (error) {
    bump('livekit-join-failure');
    logger.error('LiveKit token generation failed', error as Error);
    res.status(500).json({ error: 'Failed to generate token' });
  }
};

type Canvas = StreamCanvas;

/** One egress for one canvas. Cue's own renderer (stage only, branded) when configured; LiveKit's grid otherwise.
 * Every canvas, landscape included, gets explicit encoding: the setup's 720p/1080p for landscape, 1080 lines for the others. */
export async function startCanvasEgress(room: string, format: Canvas, streamUrls: string[], hostId: string, quality?: StreamQuality, preset?: SharedEncoding): Promise<{ egressId: string; status: unknown }> {
  const { StreamOutput, EncodingOptions } = await import('livekit-server-sdk');
  const enc = canvasEncoding(format, quality, preset);
  const info = await (await egressClient()).startRoomCompositeEgress(room, new StreamOutput({ urls: streamUrls }), {
    layout: enc.layout,
    ...(env.EGRESS_TEMPLATE_URL ? { customBaseUrl: env.EGRESS_TEMPLATE_URL } : {}),
    encodingOptions: new EncodingOptions({ width: enc.width, height: enc.height, framerate: enc.framerate, videoBitrate: enc.videoBitrate, audioBitrate: enc.audioBitrate, audioFrequency: enc.audioFrequency, keyFrameInterval: enc.keyFrameInterval }),
  });
  logger.info('LiveKit egress started', { roomName: room, egressId: info.egressId, format, width: enc.width, height: enc.height });
  await openStreamRun(info.egressId, room, hostId).catch((e: Error) => logger.warn('Stream usage not opened', { error: e.message }));
  return { egressId: info.egressId, status: info.status };
}

type StartBody = { roomName?: string; targets?: unknown; format?: string; setupId?: unknown; quality?: unknown; audienceOnly?: unknown };

/**
 * Destinations named by reference (host: setup destinations, handles from
 * the Go live dialog; services/liveTargets.ts) or one of the host's saved
 * setups (host or producer), as push targets per canvas. Addresses and keys
 * are only ever read here, on the server.
 */
async function canvasGroups(body: StartBody, hostId: string, live: GoLiveWith): Promise<CanvasGroup[] | string> {
  // Only the webinar watch page (services/audience/feed.ts adds it below).
  if (body.audienceOnly === true) return [];
  if (typeof body.setupId === 'string' && body.setupId) {
    const found = await hostSetupGroups(hostId, body.setupId, live);
    if (!found) return 'That setup has no destinations, or it is not the host’s.';
    // Signed-in destinations that cannot go live are left out; with none left, say why.
    if (found.groups.length === 0) return found.problems[0] ?? 'That setup has no destinations that can go live.';
    if (found.problems.length) logger.warn('Some signed-in destinations left out', { room: live.sessionId, problems: found.problems.length });
    return found.groups;
  }
  const refs = parseRefs(body.targets);
  if (!refs) return 'Pick up to 10 destinations to go live on.';
  const resolved = await resolveTargets(live.userId, live.sessionId, refs);
  if (typeof resolved === 'string') return resolved;
  const format: Canvas = body.format === 'portrait' || body.format === 'square' ? body.format : 'landscape';
  const encoding = encodingForGroup(format, resolved.map((r) => ({ platform: r.platform ?? 'custom', preset: r.preset })), body.quality, await planLimitsFor(live.userId));
  return [{
    format, destinations: resolved.map((r) => ({ url: r.url, streamKey: '' })), refs: resolved.map((r) => r.ref),
    extras: resolved.map((r) => ({ delaySec: r.delaySec, backupUrl: r.backupUrl, backupMode: r.backupMode })),
    ...(isStreamQuality(body.quality) ? { quality: body.quality } : {}), ...(encoding ? { encoding } : {}),
  }];
}

/** Going live and ending, in the activity log of the show's workspace (or the host's own when the session has no show). */
function logLive(userId: string | undefined, action: 'live.started' | 'live.ended', session: { _id: unknown; name?: string; userId?: unknown; projectId?: unknown }, detail?: string): void {
  const where = session.projectId ? { projectId: session.projectId } : { doc: { userId: session.userId } };
  void recordActivity({ actorId: userId ?? null, action, target: { kind: 'session', id: session._id, name: session.name ?? 'Session' }, where, ...(detail ? { detail } : {}) });
}

type PlanTarget = { urls: string[] | null; extras?: Array<{ delaySec?: number; backupUrl?: string | null; backupMode?: BackupMode }> };

/** Each canvas's outputs; a plain reason (and no relay left open) when a delayed destination cannot be relayed. */
async function planCanvases(room: string, targets: ReadonlyArray<PlanTarget>): Promise<Delivery[] | string> {
  const plans: Delivery[] = [];
  for (const t of targets) {
    const urls = t.urls ?? [];
    const plan = t.extras ? await planDelivery(room, urls.map((url, i) => ({ url, ...t.extras?.[i] }))) : { urls, metas: plainMetas(urls), perInput: urls.map((u) => [u]), relays: [] };
    if (typeof plan === 'string') { await dropRelays(plans.flatMap((p) => p.relays)); return plan; }
    plans.push(plan);
  }
  return plans;
}

export const startEgress = async (req: Request, res: Response): Promise<void> => {
  try {
    const body = req.body as StartBody;
    if (!body.roomName) { res.status(400).json({ error: 'roomName and targets are required' }); return; }
    if (parseBreakoutRoomName(body.roomName)) { res.status(403).json({ error: 'Breakout rooms are never streamed.' }); return; }
    const access = await findSessionRole(String(body.roomName), req.user?.userId);
    const role = access?.role ?? null;
    const room = access ? String(access.session._id) : '';
    // Producers go live only with the host's saved setups and only while the host is in the studio (utils/producerControl.ts).
    const verdict = mayStartStream({ role, hostPresent: role === 'producer' ? await hostConnected(room) : true, usesHostSetup: typeof body.setupId === 'string' && Boolean(body.setupId) });
    if (!verdict.ok || !access) { res.status(verdict.ok ? 403 : verdict.status).json({ error: verdict.ok ? 'Only the host or a producer can start a stream' : verdict.message }); return; }
    if (access.session.kind === 'meeting') { res.status(409).json({ error: 'A meeting is not streamed or recorded' }); return; }

    // Streams are billed to the session's host; a read-only show (its payer's trial ended) does not go live.
    const locked = await refuseForSession(access.session, 'live');
    if (locked) { sendRefusal(res, locked); return; }
    const hostId = String(access.session.userId);
    const refused = await refuseStream(hostId);
    if (refused) { res.status(402).json({ error: refused, limit: 'stream' }); return; }

    const groups = await canvasGroups(body, hostId, { sessionId: room, userId: String(req.user?.userId), title: access.session.name });
    if (typeof groups === 'string') { res.status(400).json({ error: groups }); return; }
    const typed = groups.map((g) => ({ format: g.format, quality: g.quality, encoding: g.encoding, refs: g.refs, urls: streamTargets(g.destinations), extras: g.extras }));
    if (typed.some((t) => !t.urls)) {
      res.status(400).json({ error: 'Each destination needs an rtmp, rtmps or srt address on the internet (up to 10).' });
      return;
    }
    // A webinar's view-only audience watches the same program on its watch page (Cue's own media server).
    const targets = withAudienceTarget(typed, await audiencePushFor(room), (url) => ({ format: 'landscape' as Canvas, quality: undefined, encoding: undefined, refs: [] as string[], urls: [url], extras: undefined }));
    if (!targets.length) { res.status(400).json({ error: 'The watch page feed is off for this session.' }); return; }

    // Delay relays and backup servers (services/streamDelivery.ts), planned for every canvas before any starts.
    const plans = await planCanvases(room, targets);
    if (typeof plans === 'string') { res.status(400).json({ error: plans }); return; }

    await syncStageToRoom(room);
    const started: Array<{ format: Canvas; egressId: string; status: unknown }> = [];
    try {
      for (const [n, t] of targets.entries()) {
        const one = await startCanvasEgress(room, t.format, plans[n].urls, hostId, t.quality, t.encoding);
        started.push({ format: t.format, ...one });
        attachRelays(plans[n].relays, one.egressId);
        await rememberTargets(one.egressId, t.refs.map((ref, i) => ({ ref, urls: plans[n].perInput[i] ?? [] })));
      }
    } catch (error) {
      await dropRelays(plans.slice(started.length).flatMap((p) => p.relays));
      if (!started.length) throw error;
      logger.warn('A stream canvas did not start', { error: (error as Error).message });
    }
    // Go live from a rehearsal: the run-through ends and the real show starts in the same room (utils/rehearsal.ts).
    await endRehearsalFor(room);
    // Stream health watches each destination from here on (services/streamHealth/monitor.ts).
    started.forEach((one, i) => watchStream(room, one.egressId, targets[i].format, plans[i].urls, targets[i].quality, plans[i].metas));
    // Viewer numbers per destination from here on (services/viewers/collector.ts).
    void ensureViewerRun(room, hostId).catch((e: Error) => logger.warn('Viewer count not started', { error: e.message }));
    // Now on air: the studio's scene chip and editor learn it.
    const io = getIOSafe();
    if (io) {
      await broadcastStage(io, room).catch(() => undefined);
      // Everyone's live chip and the Go live panel (also a producer's, or after a refresh) learn it now, not at the next poll.
      void pushLiveState(io, room);
    }
    // Registrants hear "We're live" now, not at the next reminder tick; open watch pages switch to the player.
    void notifyWebinarLive(room);
    pushRefresh(io, room);
    // The host's alert sources (Twitch, YouTube, Streamlabs, StreamElements, Ko-fi) start listening.
    alertSourcesLive(room, hostId);
    logLive(req.user?.userId, 'live.started', access.session, `${started.length} stream${started.length === 1 ? '' : 's'}`);
    res.json({ egressId: started[0].egressId, status: started[0].status, egresses: started.map(({ format, egressId }) => ({ format, egressId })) });
  } catch (error) {
    bump('egress-failure');
    logger.error('LiveKit egress start failed', error as Error);
    res.status(500).json({ error: 'The stream could not start. Try again in a minute.' });
  }
};

/**
 * Stop and update act on an egress by id, so the room it streams must be a
 * session the caller runs; otherwise anyone holding an id could end someone's
 * stream or copy it to their own server.
 */
/** The session (room) the egress streams, when the caller runs it; null otherwise. */
async function egressYouRun(egressId: unknown, userId: string | undefined): Promise<string | null> {
  if (typeof egressId !== 'string' || !egressId) return null;
  const [info] = await (await egressClient()).listEgress({ egressId }).catch(() => []);
  if (!info?.roomName) return null;
  const access = await findSessionRole(info.roomName, userId);
  return access?.role === 'host' || access?.role === 'producer' ? info.roomName : null;
}

function pushLive(room: string): void {
  const io = getIOSafe();
  if (io) void pushLiveState(io, room);
}

/**
 * Nothing left going out from the room: end the YouTube broadcasts Cue opened
 * for it (services/social/liveConnect.ts). Checked a few seconds later, so
 * stopping several canvases at once is seen as one stop, not each seeing the
 * others still running.
 */
async function endBroadcastsWhenOff(room: string): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 3000));
  try {
    const left = (await listLiveStreams(room)).filter((s) => s.active || s.starting);
    if (left.length === 0) await endBroadcastsOf(room);
  } catch (error) {
    logger.warn('Signed-in broadcasts not ended after the stream stopped', { room, error: (error as Error).message });
  }
}

export const stopEgress = async (req: Request, res: Response): Promise<void> => {
  try {
    const { egressId } = req.body as { egressId: string };
    const room = await egressYouRun(egressId, req.user?.userId);
    if (!room) {
      res.status(403).json({ error: 'Only the host or a producer of this session can change its stream' });
      return;
    }

    const client = await egressClient();

    // Stopped on purpose: stream health reads its end as ended, not failed; delayed destinations play out their delay.
    await noteStoppedOnPurpose(egressId);
    const info = await client.stopEgress(egressId);
    void stopRelaysOf(egressId).catch((e: Error) => logger.warn('Stream delay relays not stopped', { error: e.message }));
    // Once the run is closed, a "since we went live" timer stops in every renderer (utils/showClock.ts).
    void settleStreams().then(() => { const io = getIOSafe(); return io ? broadcastStage(io, room) : undefined; }).catch(() => undefined);
    logger.info('LiveKit egress stopped', { egressId });
    pushLive(room);
    pushRefresh(getIOSafe(), room);
    void endBroadcastsWhenOff(room);
    void alertSourcesCheck(room).catch(() => undefined);
    const ended = await findSessionRole(room, req.user?.userId);
    if (ended) logLive(req.user?.userId, 'live.ended', ended.session);
    res.json({ egressId: info.egressId, status: info.status });
  } catch (error) {
    logger.error('LiveKit egress stop failed', error as Error);
    res.status(500).json({ error: 'The stream could not be stopped. Try again.' });
  }
};

/**
 * POST /api/livekit/egress/update {egressId, add?: refs, remove?: refs}: a
 * destination switched on or off while live, named by reference
 * (services/liveTargets.ts). The server finds its address: never the browser.
 */
export const updateEgress = async (req: Request, res: Response): Promise<void> => {
  try {
    const body = req.body as { egressId?: unknown; add?: unknown; remove?: unknown };
    const userId = String(req.user?.userId);
    const room = await egressYouRun(body.egressId, userId);
    if (!room) {
      res.status(403).json({ error: 'Only the host or a producer of this session can change its stream' });
      return;
    }
    const egressId = String(body.egressId);
    const addRefs = parseRefs(body.add ?? [], true);
    const removeRefs = parseRefs(body.remove ?? [], true);
    if (!addRefs || !removeRefs || addRefs.length + removeRefs.length === 0 || addRefs.length + removeRefs.length > 10) {
      res.status(400).json({ error: 'Say which destinations to add or remove (up to 10).' });
      return;
    }
    const added = await resolveTargets(userId, room, addRefs);
    const removed = typeof added === 'string' ? added : await targetsOnEgress(egressId, userId, room, removeRefs);
    if (typeof added === 'string' || typeof removed === 'string') { res.status(400).json({ error: typeof added === 'string' ? added : removed }); return; }
    if (!added.every((r) => acceptableStreamUrl(r.url))) { res.status(400).json({ error: 'Stream addresses must be rtmp, rtmps or srt links' }); return; }
    // An added destination keeps its delay and backup server (services/streamDelivery.ts); a removed one takes all its outputs off.
    const plan = await planDelivery(room, added.map((r) => ({ url: r.url, delaySec: r.delaySec, backupUrl: r.backupUrl, backupMode: r.backupMode })));
    if (typeof plan === 'string') { res.status(400).json({ error: plan }); return; }
    const removeUrls = removed.flatMap((r) => r.egressUrls ?? [r.url]);

    const info = await (await egressClient()).updateStream(egressId, plan.urls, removeUrls)
      .catch(async (error: unknown) => { await dropRelays(plan.relays); throw error; });
    logger.info('LiveKit egress updated', { egressId, added: plan.urls.length, removed: removeUrls.length });
    noteStreamUpdate(egressId, plan.urls, removeUrls, plan.metas);
    attachRelays(plan.relays, egressId);
    for (const u of removeUrls) { const relay = relayIdOfUrl(u); if (relay) await stopRelay(relay); }
    await rememberTargets(egressId, added.map((r, i) => ({ ref: r.ref, urls: plan.perInput[i] ?? [] })));
    await forgetTargets(egressId, removed.map((r) => r.ref));
    pushLive(room);
    res.json({ egressId: info.egressId, status: info.status });
  } catch (error) {
    logger.error('LiveKit egress update failed', error as Error);
    res.status(500).json({ error: 'The stream could not be changed. Try again.' });
  }
};

/**
 * GET /api/livekit/egress/list?roomName= — what is actually going out from this
 * session right now (services/liveStreams.ts), for the studio's honest live chip
 * and the Go live panel. A compact summary: raw EgressInfo carries BigInt fields that JSON cannot hold.
 */
export const listEgress = async (req: Request, res: Response): Promise<void> => {
  try {
    const roomName = String((req.query as { roomName?: string }).roomName ?? '');
    const access = await findSessionRole(roomName, req.user?.userId);
    if (!access) {
      res.status(403).json({ error: 'You are not on this session' });
      return;
    }
    // No egress worker in LiveKit answers 200 with no streams and `egress: 'unavailable'` (services/liveStreams.ts), never a 500 every poll.
    const { streams, egress } = await liveStreamsOf(roomName);
    // After a server restart the studio's poll picks the viewer count up again (no-op while it runs).
    if (streams.some((s) => s.active)) void ensureViewerRun(String(access.session._id), String(access.session.userId)).catch(() => undefined);
    // Guests learn only whether the show is live (services/liveView.ts); stream details stay with the crew.
    if (access.role !== 'host' && access.role !== 'producer') { res.json(guestLiveView(streams)); return; }
    res.json({ streams, egress });
  } catch (error) {
    logger.error('LiveKit egress list failed', error as Error);
    res.status(500).json({ error: 'Could not check the stream.' });
  }
};
