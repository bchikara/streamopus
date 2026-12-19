import { logger } from '../../utils/logger';
import { shownText, type ChatHub } from './hub';
import { setChatAir, streamChatAirOf } from './chatAir';
import { TIMEOUT_S, type StreamChatAction } from './actions';
import type { ChatSink } from './persist';
import type { ModAction, Removed } from './types';

/**
 * One crew action on the leading instance's hub (registry.ts decides where
 * it runs): hide or unhide, show on stream or take off, the mask, a reply to
 * the platform the viewer wrote from, and moderation on that platform
 * (delete the message, time out or ban its author) where the platform allows.
 * What the crew did is pushed to the crew room and written to the saved
 * copy of the message when it was saved with a take.
 */

export type Emit = (room: string, event: string, payload: unknown) => void;
export type ActResult = { ok: true; air?: boolean } | { ok: false; message: string };

export interface ActContext {
  /** Emits to the session's crew room. */
  emit: (event: string, payload: unknown) => void;
  hub: ChatHub;
  sink: ChatSink;
  sessionId: string;
  /** A watch page line hidden or shown here is hidden or shown on the watch page too (the same stored line). */
  cueHidden?: (lineId: string, hidden: boolean) => Promise<void>;
}

const REMOVED: Record<ModAction, Removed> = { delete: 'deleted', timeout: 'timeout', ban: 'ban' };

const mark = (c: ActContext, mid: string, patch: Parameters<ChatSink['mark']>[2]): void => {
  c.sink.mark(c.sessionId, mid, patch).catch((error: Error) => logger.warn('Saved stream chat not updated', { sessionId: c.sessionId, error: error.message }));
};

async function setMask(c: ActContext, on: boolean): Promise<ActResult> {
  c.hub.mask = on;
  c.emit('streamchat:mask', { sessionId: c.sessionId, on });
  // The card on stream follows the mask too.
  const current = await streamChatAirOf(c.sessionId);
  const shown = current ? c.hub.find(current.id) : undefined;
  if (!current || !shown || shownText(shown, on) === current.text) return { ok: true };
  await setChatAir(c.sessionId, { ...current, text: shownText(shown, on) });
  return { ok: true, air: true };
}

/** Delete, timeout or ban on the platform; a message that was on stream comes off. */
async function moderate(c: ActContext, id: string, action: ModAction): Promise<ActResult> {
  const m = c.hub.find(id);
  if (!m) return { ok: false, message: 'That message is no longer in the chat.' };
  const adapter = c.hub.adapter(m.platform);
  if (!adapter?.moderate) return { ok: false, message: adapter?.current().mod.reason || 'That chat cannot be moderated from Cue.' };
  const done = await adapter.moderate(m, action, TIMEOUT_S);
  if (!done.ok) return done;
  const removed = REMOVED[action];
  c.hub.setRemoved(id, removed);
  c.emit('streamchat:removed', { sessionId: c.sessionId, id, removed });
  mark(c, id, { removed });
  if ((await streamChatAirOf(c.sessionId))?.id === id) { await setChatAir(c.sessionId, null); return { ok: true, air: true }; }
  return { ok: true };
}

export async function applyAction(c: ActContext, a: StreamChatAction): Promise<ActResult> {
  const { hub, sessionId } = c;
  if (a.type === 'mask') return setMask(c, a.on);
  if (a.type === 'air-off') { await setChatAir(sessionId, null); return { ok: true, air: true }; }
  if (a.type === 'delete' || a.type === 'timeout' || a.type === 'ban') return moderate(c, a.id, a.type);
  const m = hub.find(a.id);
  if (!m) return { ok: false, message: 'That message is no longer in the chat.' };
  if (a.type === 'hide' || a.type === 'unhide') {
    hub.setHidden(a.id, a.type === 'hide');
    c.emit('streamchat:hidden', { sessionId, id: a.id, hidden: a.type === 'hide' });
    mark(c, a.id, { hidden: a.type === 'hide' });
    if (m.platform === 'cue' && m.externalId && c.cueHidden) {
      await c.cueHidden(m.externalId, a.type === 'hide').catch((error: Error) => logger.warn('Watch page line not hidden there', { sessionId, error: error.message }));
    }
    const current = await streamChatAirOf(sessionId);
    if (a.type === 'hide' && current?.id === a.id) { await setChatAir(sessionId, null); return { ok: true, air: true }; }
    return { ok: true };
  }
  if (a.type === 'air') {
    if (m.hidden || m.removed) return { ok: false, message: m.removed ? 'That message was removed on the platform.' : 'Unhide the message before showing it.' };
    await setChatAir(sessionId, { id: m.id, platform: m.platform, author: m.author, text: shownText(m, hub.mask), at: Date.now() });
    return { ok: true, air: true };
  }
  if (a.type !== 'reply') return { ok: false, message: 'That request was not understood.' };
  const adapter = hub.adapter(m.platform);
  if (!adapter) return { ok: false, message: 'That chat is not connected.' };
  const sent = await adapter.send(`@${m.author} ${a.text}`);
  return sent.ok ? { ok: true } : sent;
}
