import { logger } from '../../utils/logger';
import { readJson, studioStore } from '../studioStore';
import { ChatHub, type HubSnapshot, type HubTimers } from './hub';
import { buildAdapters, maskerOfSession } from './connections';
import { setChatAir, streamChatAirOf } from './chatAir';
import { INSTANCE_ID, LEASE_TTL_MS, leadKey, memoryLeaseStore, redisLeaseStore, RENEW_MS, watchKey, type LeaseStore } from './lease';
import { mongoSink, type ChatSink } from './persist';
import { applyAction, type ActResult, type Emit } from './act';
import { maskProfanity } from './sanitize';
import type { StreamChatAction } from './actions';
import type { ChatAdapter, IncomingChat } from './types';

export type { ActResult, Emit } from './act';

/**
 * The live combined chats, one hub per session per server instance. A hub
 * opens when the host or a producer opens the Stream chat panel and closes
 * IDLE_MS after the last of them left (a refresh keeps it), which stops every
 * adapter and drops the buffer; what arrived during a take stays saved with
 * it (persist.ts).
 *
 * Several instances (lease.ts): only the one holding the session's lease
 * runs the adapters, saves messages and keeps the state; it shares a
 * snapshot in the studio store (Redis) for the others, and pushes go to the
 * crew room, which the Socket.IO Redis adapter delivers on every instance.
 * Another instance answers a watch from that snapshot, forwards actions to
 * the leader (`forward`, Socket.IO serverSideEmit), keeps the "crew is
 * watching" mark fresh so the leader does not close while people watch
 * elsewhere, and takes over the lease if the leader goes away.
 *
 * Pushes go to the session's crew room only (`studio:<id>:control`): guests
 * and viewers never receive the platform chat through Cue.
 */

export const IDLE_MS = 10 * 60_000;
const SHARE_MS = 2_000;
const SHARED_TTL_S = 60;
const SHARED_MESSAGES = 200;

interface Entry {
  hub: ChatHub;
  watchers: Set<string>;
  idle: (() => void) | null;
  ready: Promise<void>;
  lead: boolean;
  tick: (() => void) | null;
  share: (() => void) | null;
}

export interface RegistryDeps {
  build: (sessionId: string) => Promise<ChatAdapter[]>;
  timers?: HubTimers;
  leases: LeaseStore;
  sink: ChatSink;
  /** The blocked-words mask for the session's workspace. */
  masker: (sessionId: string) => Promise<(text: string) => string>;
  /** Hands an action to the instance that leads the session; null when none answered. */
  forward: (sessionId: string, action: StreamChatAction) => Promise<ActResult | null>;
  instance: string;
}

const hubs = new Map<string, Entry>();
let deps: RegistryDeps = {
  build: (id) => buildAdapters(id),
  leases: redisLeaseStore(),
  sink: mongoSink,
  masker: maskerOfSession,
  forward: async () => null,
  instance: INSTANCE_ID,
};
/** Re-sends the stage state when the hub takes the card off by itself (set by socket/handlers/streamChatHandlers.ts). */
let stageChanged: (sessionId: string) => void = () => undefined;

export function onStreamChatStageChange(run: (sessionId: string) => void): void { stageChanged = run; }

/** The socket layer passes how to reach the leader on another instance. */
export function setStreamChatForward(forward: RegistryDeps['forward']): void { deps = { ...deps, forward }; }

/** Checks swap the adapter builder, clock, lease store, sink and forwarder; never called by the app. */
export function setStreamChatDepsForChecks(next: Partial<RegistryDeps>): void {
  deps = { ...deps, leases: memoryLeaseStore(next.timers?.now), sink: { save: async () => 0, mark: async () => undefined }, masker: async () => maskProfanity, ...next };
}

const crewRoom = (sessionId: string) => `studio:${sessionId}:control`;
const sharedKey = (sessionId: string) => `studio:streamchat-snap:${sessionId}`;
const later = (ms: number, run: () => void): (() => void) => {
  if (deps.timers) return deps.timers.later(ms, run);
  const t = setTimeout(run, ms);
  t.unref?.();
  return () => clearTimeout(t);
};

/** The leader's view for the other instances, written at most every SHARE_MS. */
function scheduleShare(sessionId: string, entry: Entry): void {
  if (!entry.lead || entry.share) return;
  entry.share = later(SHARE_MS, () => {
    entry.share = null;
    if (hubs.get(sessionId) !== entry || !entry.lead) return;
    const snap = entry.hub.snapshot();
    const shared: HubSnapshot = { ...snap, messages: snap.messages.slice(-SHARED_MESSAGES) };
    studioStore().set(sharedKey(sessionId), JSON.stringify(shared), SHARED_TTL_S)
      .catch((error: Error) => logger.warn('Stream chat snapshot not shared', { sessionId, error: error.message }));
  });
}

async function sharedSnapshot(sessionId: string): Promise<HubSnapshot | null> {
  const raw = await readJson<HubSnapshot | null>(sharedKey(sessionId), null);
  return raw && Array.isArray(raw.messages) && Array.isArray(raw.statuses) ? { ...raw, highlights: Array.isArray(raw.highlights) ? raw.highlights : [] } : null;
}

async function lead(sessionId: string, entry: Entry): Promise<void> {
  entry.lead = true;
  entry.hub.setMasker(await deps.masker(sessionId).catch(() => maskProfanity));
  const list = await deps.build(sessionId);
  if (hubs.get(sessionId) !== entry || !entry.lead) { list.forEach((a) => a.stop()); return; }
  entry.hub.attach(list);
  scheduleShare(sessionId, entry);
}

/** Every RENEW_MS: the leader keeps its lease (or steps down); a follower marks the crew watching and tries to take over. */
function heartbeat(sessionId: string, entry: Entry): void {
  entry.tick = later(RENEW_MS, () => {
    entry.tick = null;
    if (hubs.get(sessionId) !== entry) return;
    void (async () => {
      if (entry.watchers.size) await deps.leases.touch(watchKey(sessionId), LEASE_TTL_MS);
      const held = await deps.leases.claim(leadKey(sessionId), deps.instance, LEASE_TTL_MS);
      if (hubs.get(sessionId) !== entry) return;
      if (entry.lead && !held) {
        logger.warn('Stream chat: another instance leads this session now', { sessionId });
        entry.lead = false;
        entry.hub.detach();
      } else if (!entry.lead && held) {
        await lead(sessionId, entry);
      } else if (!entry.lead) {
        const snap = await sharedSnapshot(sessionId);
        if (snap) entry.hub.adopt(snap);
      }
    })().catch((error: Error) => logger.warn('Stream chat heartbeat failed', { sessionId, error: error.message })).finally(() => {
      if (hubs.get(sessionId) === entry) heartbeat(sessionId, entry);
    });
  });
}

function open(emit: Emit, sessionId: string): Entry {
  const hit = hubs.get(sessionId);
  if (hit) return hit;
  let entry: Entry | null = null;
  const hub = new ChatHub({
    messages: (batch) => { emit(crewRoom(sessionId), 'streamchat:messages', { sessionId, messages: batch }); if (entry) scheduleShare(sessionId, entry); },
    statuses: (statuses) => { emit(crewRoom(sessionId), 'streamchat:status', { sessionId, statuses }); if (entry) scheduleShare(sessionId, entry); },
    keep: (all) => { if (entry?.lead) deps.sink.save(sessionId, all).catch((error: Error) => logger.warn('Stream chat not saved', { sessionId, error: error.message })); },
  }, deps.timers);
  entry = { hub, watchers: new Set(), idle: null, ready: Promise.resolve(), lead: false, tick: null, share: null };
  const e = entry;
  e.ready = deps.leases.claim(leadKey(sessionId), deps.instance, LEASE_TTL_MS)
    .then(async (won) => {
      if (hubs.get(sessionId) !== e) return;
      if (won) await lead(sessionId, e);
      else { const snap = await sharedSnapshot(sessionId); if (snap) e.hub.adopt(snap); }
    })
    .catch((error: Error) => logger.error('Stream chat adapters failed to start', { sessionId, error: error.message }))
    .finally(() => { if (hubs.get(sessionId) === e && !e.tick) heartbeat(sessionId, e); });
  hubs.set(sessionId, e);
  return e;
}

/** A crew socket started watching: the hub opens (or stays open) and its snapshot is returned. */
export async function watchStreamChat(emit: Emit, sessionId: string, socketId: string) {
  const entry = open(emit, sessionId);
  entry.idle?.();
  entry.idle = null;
  entry.watchers.add(socketId);
  await entry.ready;
  await deps.leases.touch(watchKey(sessionId), LEASE_TTL_MS);
  const snap = entry.lead ? entry.hub.snapshot() : (await sharedSnapshot(sessionId)) ?? entry.hub.snapshot();
  return { ...snap, air: await streamChatAirOf(sessionId) };
}

/** The last local watcher has been gone IDLE_MS: close, unless the crew still watches on another instance. */
function armIdle(sessionId: string, entry: Entry): void {
  entry.idle = later(IDLE_MS, () => {
    entry.idle = null;
    if (!entry.lead) { closeStreamChat(sessionId); return; }
    deps.leases.exists(watchKey(sessionId))
      .then((elsewhere) => { if (hubs.get(sessionId) !== entry || entry.watchers.size) return; if (elsewhere) armIdle(sessionId, entry); else closeStreamChat(sessionId); })
      .catch(() => closeStreamChat(sessionId));
  });
}

/** A crew socket left (closed the panel for good, or disconnected). */
export function unwatchStreamChat(sessionId: string, socketId: string): void {
  const entry = hubs.get(sessionId);
  if (!entry || !entry.watchers.delete(socketId) || entry.watchers.size) return;
  armIdle(sessionId, entry);
}

export function closeStreamChat(sessionId: string): void {
  const entry = hubs.get(sessionId);
  if (!entry) return;
  entry.idle?.();
  entry.tick?.();
  entry.share?.();
  entry.hub.stop();
  hubs.delete(sessionId);
  if (!entry.lead) return;
  void deps.leases.release(leadKey(sessionId), deps.instance);
  // Nobody is left to take it off: the card leaves the stream with the hub.
  setChatAir(sessionId, null)
    .then(() => { stageChanged(sessionId); })
    .catch((error: Error) => logger.warn('Chat highlight not cleared', { sessionId, error: error.message }));
}

export const hubOf = (sessionId: string): ChatHub | null => hubs.get(sessionId)?.hub ?? null;
/** Whether this instance runs the session's adapters. */
export const leadsStreamChat = (sessionId: string): boolean => hubs.get(sessionId)?.lead === true;

/** Messages from Cue's own watch page chat, or injected by the dev test route. Only the leading instance takes them (others: 0). */
export function pushStreamChat(sessionId: string, items: IncomingChat[]): number {
  const entry = hubs.get(sessionId);
  if (!entry?.lead) return 0;
  return items.reduce((n, m) => n + (entry.hub.ingest(m) ? 1 : 0), 0);
}

export const pushCueChat = (sessionId: string, author: string, text: string): number => pushStreamChat(sessionId, [{ platform: 'cue', author, text }]);

/** Applies one crew action here when this instance leads the session, else on the instance that does. `air: true` means what is on stream changed. */
export async function actOnStreamChat(emit: Emit, sessionId: string, a: StreamChatAction): Promise<ActResult> {
  const entry = hubs.get(sessionId);
  if (entry?.lead) {
    const out = await applyAction({ emit: (event, payload) => emit(crewRoom(sessionId), event, payload), hub: entry.hub, sink: deps.sink, sessionId }, a);
    scheduleShare(sessionId, entry);
    return out;
  }
  return (await deps.forward(sessionId, a)) ?? { ok: false, message: 'Open the stream chat first.' };
}
