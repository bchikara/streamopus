import { Request, Response } from 'express';
import { env } from '../config/env';
import { findSessionRole } from '../services/sessionAccess';
import { hubOf, pushStreamChat } from '../services/streamChat/registry';
import { streamChatAirOf } from '../services/streamChat/chatAir';
import { isChatPlatform } from '../services/streamChat/actions';
import { HIGHLIGHT_KINDS, type HighlightKind, type IncomingChat } from '../services/streamChat/types';

const isHighlightKind = (v: unknown): v is HighlightKind => typeof v === 'string' && (HIGHLIGHT_KINDS as readonly string[]).includes(v);

/**
 * REST side of the combined stream chat (the live feed is the socket,
 * socket/handlers/streamChatHandlers.ts):
 * - GET /api/stream-chat/:sessionId: the snapshot for the host or a
 *   producer (messages in memory, platform statuses, what is on stream).
 * - POST /api/dev/stream-chat/:sessionId/inject (never in production, and
 *   refused here too if it ever were mounted): fake platform messages for
 *   browser tests, so no test ever reads a real platform.
 */

async function crewSession(req: Request, res: Response): Promise<string | null> {
  const sessionId = String(req.params.sessionId);
  const access = await findSessionRole(sessionId, req.user?.userId ? String(req.user.userId) : undefined);
  if (!access || (access.role !== 'host' && access.role !== 'producer')) {
    res.status(404).json({ success: false, message: 'Session not found' });
    return null;
  }
  return sessionId;
}

export async function getStreamChat(req: Request, res: Response): Promise<void> {
  const sessionId = await crewSession(req, res);
  if (!sessionId) return;
  const hub = hubOf(sessionId);
  const snap = hub ? hub.snapshot() : { messages: [], highlights: [], statuses: [], mask: true };
  res.json({ success: true, open: Boolean(hub), ...snap, air: await streamChatAirOf(sessionId) });
}

const MAX_INJECT = 200;

function readInjected(body: unknown): IncomingChat[] | null {
  const list = (body as { messages?: unknown })?.messages;
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_INJECT) return null;
  const out: IncomingChat[] = [];
  for (const raw of list) {
    const m = raw as Record<string, unknown>;
    if (!m || typeof m !== 'object' || !isChatPlatform(m.platform) || typeof m.text !== 'string') return null;
    // A fake highlight (Super Chat, Bits...) for testing the lane; the hub checks and cleans it.
    const h = m.highlight as Record<string, unknown> | undefined;
    const highlight = h && typeof h === 'object' && isHighlightKind(h.kind) && typeof h.label === 'string'
      ? { kind: h.kind, label: h.label, ...(typeof h.amount === 'number' ? { amount: h.amount } : {}), ...(typeof h.currency === 'string' ? { currency: h.currency } : {}) }
      : undefined;
    out.push({
      platform: m.platform, author: typeof m.author === 'string' ? m.author : '', text: m.text, externalId: typeof m.externalId === 'string' ? m.externalId.slice(0, 64) : undefined,
      ...(typeof m.authorId === 'string' ? { authorId: m.authorId.slice(0, 64) } : {}), ...(highlight ? { highlight } : {}),
    });
  }
  return out;
}

export async function injectStreamChat(req: Request, res: Response): Promise<void> {
  if (env.NODE_ENV === 'production') { res.status(404).end(); return; }
  const sessionId = await crewSession(req, res);
  if (!sessionId) return;
  const items = readInjected(req.body);
  if (!items) { res.status(400).json({ success: false, message: `Send messages: 1 to ${MAX_INJECT} of {platform, author, text}.` }); return; }
  if (!hubOf(sessionId)) { res.status(409).json({ success: false, message: 'Open the Stream chat panel in the studio first.' }); return; }
  res.json({ success: true, accepted: pushStreamChat(sessionId, items) });
}
