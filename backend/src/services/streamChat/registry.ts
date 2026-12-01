import { logger } from '../../utils/logger';
import { ChatHub, shownText, type HubTimers } from './hub';
import { buildAdapters } from './connections';
import { setChatAir, streamChatAirOf } from './chatAir';
import type { StreamChatAction } from './actions';
import type { ChatAdapter, IncomingChat } from './types';

/**
 * The live combined chats on this server, one hub per session. A hub opens
 * when the host or a producer opens the Stream chat panel and closes
 * IDLE_MS after the last of them left (a refresh keeps it), which stops
 * every adapter and drops the buffer: nothing is kept after the show.
 *
 * Pushes go to the session's crew room only (`studio:<id>:control`): guests
 * and viewers never receive the platform chat through Cue.
 * One server instance holds a session's hub (the first crew socket's);
 * several instances would each poll (tracker follow-up: a Redis lease).
 */

export const IDLE_MS = 10 * 60_000;

export type Emit = (room: string, event: string, payload: unknown) => void;

interface Entry { hub: ChatHub; watchers: Set<string>; idle: (() => void) | null; ready: Promise<void> }

const hubs = new Map<string, Entry>();
let build: (sessionId: string) => Promise<ChatAdapter[]> = (id) => buildAdapters(id);
let timers: HubTimers | undefined;
/** Re-sends the stage state when the hub takes the card off by itself (set by socket/handlers/streamChatHandlers.ts). */
let stageChanged: (sessionId: string) => void = () => undefined;

export function onStreamChatStageChange(run: (sessionId: string) => void): void { stageChanged = run; }

/** Checks swap the adapter builder and the clock; never called by the app. */
export function setStreamChatDepsForChecks(next: { build?: (sessionId: string) => Promise<ChatAdapter[]>; timers?: HubTimers }): void {
  if (next.build) build = next.build;
  if (next.timers) timers = next.timers;
}

const crewRoom = (sessionId: string) => `studio:${sessionId}:control`;

function open(emit: Emit, sessionId: string): Entry {
  const hit = hubs.get(sessionId);
  if (hit) return hit;
  const hub = new ChatHub({
    messages: (batch) => emit(crewRoom(sessionId), 'streamchat:messages', { sessionId, messages: batch }),
    statuses: (statuses) => emit(crewRoom(sessionId), 'streamchat:status', { sessionId, statuses }),
  }, timers);
  const entry: Entry = { hub, watchers: new Set(), idle: null, ready: Promise.resolve() };
  entry.ready = build(sessionId)
    .then((list) => { if (hubs.get(sessionId) === entry) hub.attach(list); else list.forEach((a) => a.stop()); })
    .catch((error: Error) => logger.error('Stream chat adapters failed to start', { sessionId, error: error.message }));
  hubs.set(sessionId, entry);
  return entry;
}

/** A crew socket started watching: the hub opens (or stays open) and its snapshot is returned. */
export async function watchStreamChat(emit: Emit, sessionId: string, socketId: string) {
  const entry = open(emit, sessionId);
  entry.idle?.();
  entry.idle = null;
  entry.watchers.add(socketId);
  await entry.ready;
  return { ...entry.hub.snapshot(), air: await streamChatAirOf(sessionId) };
}

/** A crew socket left (closed the panel for good, or disconnected). */
export function unwatchStreamChat(sessionId: string, socketId: string): void {
  const entry = hubs.get(sessionId);
  if (!entry || !entry.watchers.delete(socketId) || entry.watchers.size) return;
  const later = timers?.later ?? ((ms: number, run: () => void) => { const t = setTimeout(run, ms); t.unref?.(); return () => clearTimeout(t); });
  entry.idle = later(IDLE_MS, () => { closeStreamChat(sessionId); });
}

export function closeStreamChat(sessionId: string): void {
  const entry = hubs.get(sessionId);
  if (!entry) return;
  entry.idle?.();
  entry.hub.stop();
  hubs.delete(sessionId);
  // Nobody is left to take it off: the card leaves the stream with the hub.
  setChatAir(sessionId, null)
    .then(() => { stageChanged(sessionId); })
    .catch((error: Error) => logger.warn('Chat highlight not cleared', { sessionId, error: error.message }));
}

export const hubOf = (sessionId: string): ChatHub | null => hubs.get(sessionId)?.hub ?? null;

/** Messages from Cue's own watch page chat, or injected by the dev test route. Ignored when nobody watches the combined chat. */
export function pushStreamChat(sessionId: string, items: IncomingChat[]): number {
  const hub = hubOf(sessionId);
  if (!hub) return 0;
  return items.reduce((n, m) => n + (hub.ingest(m) ? 1 : 0), 0);
}

export const pushCueChat = (sessionId: string, author: string, text: string): number => pushStreamChat(sessionId, [{ platform: 'cue', author, text }]);

export type ActResult = { ok: true; air?: boolean } | { ok: false; message: string };

/** Applies one crew action. `air: true` means what is on stream changed. */
export async function actOnStreamChat(emit: Emit, sessionId: string, a: StreamChatAction): Promise<ActResult> {
  const hub = hubOf(sessionId);
  if (!hub) return { ok: false, message: 'Open the stream chat first.' };
  if (a.type === 'mask') {
    hub.mask = a.on;
    emit(crewRoom(sessionId), 'streamchat:mask', { sessionId, on: a.on });
    // The card on stream follows the mask too.
    const current = await streamChatAirOf(sessionId);
    const shown = current ? hub.find(current.id) : undefined;
    if (!current || !shown || shownText(shown, a.on) === current.text) return { ok: true };
    await setChatAir(sessionId, { ...current, text: shownText(shown, a.on) });
    return { ok: true, air: true };
  }
  if (a.type === 'air-off') { await setChatAir(sessionId, null); return { ok: true, air: true }; }
  const m = hub.find(a.id);
  if (!m) return { ok: false, message: 'That message is no longer in the chat.' };
  if (a.type === 'hide' || a.type === 'unhide') {
    hub.setHidden(a.id, a.type === 'hide');
    emit(crewRoom(sessionId), 'streamchat:hidden', { sessionId, id: a.id, hidden: a.type === 'hide' });
    const current = await streamChatAirOf(sessionId);
    if (a.type === 'hide' && current?.id === a.id) { await setChatAir(sessionId, null); return { ok: true, air: true }; }
    return { ok: true };
  }
  if (a.type === 'air') {
    if (m.hidden) return { ok: false, message: 'Unhide the message before showing it.' };
    await setChatAir(sessionId, { id: m.id, platform: m.platform, author: m.author, text: shownText(m, hub.mask), at: Date.now() });
    return { ok: true, air: true };
  }
  const adapter = hub.adapter(m.platform);
  if (!adapter) return { ok: false, message: 'That chat is not connected.' };
  const sent = await adapter.send(`@${m.author} ${a.text}`);
  return sent.ok ? { ok: true } : sent;
}
