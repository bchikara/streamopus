import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { Clip } from '../models/Clip';
import { Edit, Export, Recording } from '../models/Project';
import { isGuestOnly } from '../services/access/guestRole';
import { extractToken } from './authMiddleware';
import { verifyAccessToken } from '../utils/jwt';
import { logger } from '../utils/logger';

/**
 * Show guests never use AI features on the show they were added to (owner
 * default, as Descript; services/access/guests.ts). ONE gate for every AI
 * route, mounted once in server.ts before the routers, so a route cannot be
 * forgotten: every POST that starts AI work on a show's take, clip, edit or
 * export is listed in AI_ROUTES with how to find its show, and a caller who
 * is only a guest on that show gets 403 `guest-no-ai` before any handler,
 * plan gate or queue runs. `services/__checks__/guest-ai-db.check.ts` walks
 * this list against the real routers AND fails when a route file gains an
 * AI route (requireActive('ai'), or one of the AI handlers named in
 * AI_HANDLER_NAMES) that is missing here.
 *
 * Routes on the caller's own account (their voices, avatars, Engager and
 * Publisher of their current workspace, stock voice previews) are not about
 * a shared show: a guest is not a member there, so those refuse them anyway.
 * Studio and meeting AI (live transcript, read-aloud, meeting assistant) go by
 * studio roles and meeting readers, not show guests.
 * Ask Cue (`/api/agent/*`, another branch) must refuse a guest on the show it
 * acts on: add its routes to AI_ROUTES when it merges (backend/CLAUDE.md).
 */

type Id = mongoose.Types.ObjectId;
type ShowOf = (req: Request, m: RegExpMatchArray) => Promise<unknown>;
const valid = (v: unknown): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);
const body = (req: Request): Record<string, unknown> => (req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {});

async function showOfModel(model: 'rec' | 'clip' | 'edit' | 'export', id: unknown): Promise<unknown> {
  if (!valid(id)) return null;
  const pick = { rec: Recording, clip: Clip, edit: Edit, export: Export }[model] as unknown as { findById: (v: string) => { select: (f: string) => { lean: <T>() => Promise<T | null> } } };
  return (await pick.findById(id).select('projectId').lean<{ projectId?: Id }>())?.projectId ?? null;
}

const recParam: ShowOf = (_req, m) => showOfModel('rec', m[1]);
const editParam: ShowOf = (_req, m) => showOfModel('edit', m[1]);
const clipParam: ShowOf = (_req, m) => showOfModel('clip', m[1]);
const recBody: ShowOf = (req) => showOfModel('rec', body(req).recordingId);
const sourceBody: ShowOf = (req) => {
  const s = body(req).source as { kind?: unknown; id?: unknown } | undefined;
  return s?.kind === 'clip' ? showOfModel('clip', s.id) : s?.kind === 'export' ? showOfModel('export', s.id) : Promise.resolve(null);
};
const projectBody: ShowOf = async (req) => body(req).projectId;

export interface AiRoute { method: 'POST' | 'GET'; path: RegExp; showOf: ShowOf; label: string }

const ID = '([0-9a-fA-F]{24})';
export const AI_ROUTES: readonly AiRoute[] = [
  { method: 'POST', path: new RegExp(`^/api/recordings/${ID}/transcript$`), showOf: recParam, label: 'transcribe' },
  { method: 'POST', path: new RegExp(`^/api/recordings/${ID}/transcript/translations$`), showOf: recParam, label: 'translate transcript' },
  { method: 'POST', path: new RegExp(`^/api/recordings/${ID}/translate$`), showOf: recParam, label: 'dub' },
  { method: 'POST', path: new RegExp(`^/api/recordings/${ID}/enhance-audio$`), showOf: recParam, label: 'audio enhance' },
  { method: 'POST', path: new RegExp(`^/api/recordings/${ID}/tools/[a-z-]+$`), showOf: recParam, label: 'one-press tools' },
  { method: 'POST', path: new RegExp(`^/api/recordings/${ID}/chapters/generate$`), showOf: recParam, label: 'chapters' },
  { method: 'POST', path: new RegExp(`^/api/recordings/${ID}/music/mute$`), showOf: recParam, label: 'music mute' },
  { method: 'POST', path: new RegExp(`^/api/recordings/${ID}/metadata/generate$`), showOf: recParam, label: 'titles and description' },
  { method: 'POST', path: new RegExp(`^/api/recordings/${ID}/repurpose/[a-z-]+/generate$`), showOf: recParam, label: 'repurpose writing' },
  { method: 'POST', path: /^\/api\/clips\/detect$/, showOf: recBody, label: 'clip detection' },
  { method: 'POST', path: /^\/api\/clips\/direct$/, showOf: recBody, label: 'directed clips' },
  { method: 'POST', path: /^\/api\/clips\/selection$/, showOf: recBody, label: 'clip from selection' },
  { method: 'POST', path: /^\/api\/clips\/moments\/score$/, showOf: recBody, label: 'moment scoring' },
  { method: 'POST', path: new RegExp(`^/api/clips/${ID}/auto-frame$`), showOf: clipParam, label: 'auto-frame' },
  { method: 'POST', path: /^\/api\/quotes\/ai-rank$/, showOf: recBody, label: 'quote ranking' },
  { method: 'POST', path: new RegExp(`^/api/edits/${ID}/assist$`), showOf: editParam, label: 'edit assistant' },
  { method: 'POST', path: new RegExp(`^/api/edits/${ID}/retakes/refine$`), showOf: editParam, label: 'retake refine' },
  { method: 'POST', path: /^\/api\/seo\/(score|fix)$/, showOf: sourceBody, label: 'SEO' },
  { method: 'POST', path: /^\/api\/voices\/generate$/, showOf: projectBody, label: 'AI voice' },
];

/** AI handlers by name: a route file using one must have its route listed above (the check reads the route files). */
export const AI_HANDLER_NAMES = ['aiRank', 'postSeoFix', 'postSeoScore', 'generateVoice'] as const;

function userOf(req: Request): string | null {
  try {
    const token = extractToken(req);
    return token ? String(verifyAccessToken(token).userId) : null;
  } catch {
    // Not signed in or a bad token: the route's own protect answers it.
    return null;
  }
}

export async function guestAiGate(req: Request, res: Response, next: NextFunction): Promise<void> {
  const route = AI_ROUTES.find((r) => r.method === req.method && r.path.test(req.path));
  if (!route) { next(); return; }
  try {
    const userId = userOf(req);
    const showId = userId ? await route.showOf(req, req.path.match(route.path) as RegExpMatchArray) : null;
    if (userId && showId && (await isGuestOnly(userId, showId))) {
      res.status(403).json({ success: false, code: 'guest-no-ai', message: 'Guests on a show cannot use AI features. Ask whoever shared it to run this.' });
      return;
    }
    next();
  } catch (error) {
    // Fail closed: an AI route whose show cannot be checked does not run.
    logger.error('Guest AI gate failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not check access' });
  }
}
