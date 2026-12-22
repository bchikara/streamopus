import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { Clip } from '../models/Clip';
import { Edit, Export, Recording } from '../models/Project';
import { isGuestOnly } from '../services/access/guestRole';
import { extractToken } from './authMiddleware';
import { verifyAccessToken } from '../utils/jwt';
import { logger } from '../utils/logger';
import { canonicalPath, routeRegex } from '../utils/routePath';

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

/** `showOf: null`: the route acts on the caller's own workspace; it is listed so the coverage check knows it was looked at. */
export interface AiRoute { method: 'POST' | 'GET'; path: RegExp; showOf: ShowOf | null; label: string }

const ID = '([0-9a-fA-F]{24})';
export const AI_ROUTES: readonly AiRoute[] = [
  { method: 'POST', path: routeRegex(`^/api/recordings/${ID}/transcript$`), showOf: recParam, label: 'transcribe' },
  { method: 'POST', path: routeRegex(`^/api/recordings/${ID}/transcript/translations$`), showOf: recParam, label: 'translate transcript' },
  { method: 'POST', path: routeRegex(`^/api/recordings/${ID}/translate$`), showOf: recParam, label: 'dub' },
  { method: 'POST', path: routeRegex(`^/api/recordings/${ID}/enhance-audio$`), showOf: recParam, label: 'audio enhance' },
  { method: 'POST', path: routeRegex(`^/api/recordings/${ID}/tools/[a-z-]+$`), showOf: recParam, label: 'one-press tools' },
  { method: 'POST', path: routeRegex(`^/api/recordings/${ID}/chapters/generate$`), showOf: recParam, label: 'chapters' },
  { method: 'POST', path: routeRegex(`^/api/recordings/${ID}/music/mute$`), showOf: recParam, label: 'music mute' },
  { method: 'POST', path: routeRegex(`^/api/recordings/${ID}/metadata/generate$`), showOf: recParam, label: 'titles and description' },
  { method: 'POST', path: routeRegex(`^/api/recordings/${ID}/repurpose/[a-z-]+/generate$`), showOf: recParam, label: 'repurpose writing' },
  { method: 'POST', path: routeRegex(String.raw`^\/api\/clips\/detect$`), showOf: recBody, label: 'clip detection' },
  { method: 'POST', path: routeRegex(String.raw`^\/api\/clips\/direct$`), showOf: recBody, label: 'directed clips' },
  { method: 'POST', path: routeRegex(String.raw`^\/api\/clips\/selection$`), showOf: recBody, label: 'clip from selection' },
  { method: 'POST', path: routeRegex(String.raw`^\/api\/clips\/moments\/score$`), showOf: recBody, label: 'moment scoring' },
  { method: 'POST', path: routeRegex(`^/api/clips/${ID}/auto-frame$`), showOf: clipParam, label: 'auto-frame' },
  { method: 'POST', path: routeRegex(String.raw`^\/api\/quotes\/ai-rank$`), showOf: recBody, label: 'quote ranking' },
  { method: 'POST', path: routeRegex(`^/api/edits/${ID}/assist$`), showOf: editParam, label: 'edit assistant' },
  { method: 'POST', path: routeRegex(`^/api/edits/${ID}/retakes/refine$`), showOf: editParam, label: 'retake refine' },
  { method: 'POST', path: routeRegex(String.raw`^\/api\/seo\/(score|fix)$`), showOf: sourceBody, label: 'SEO' },
  { method: 'POST', path: routeRegex(String.raw`^\/api\/voices\/generate$`), showOf: projectBody, label: 'AI voice' },
  // Ask Cue acts on the caller's own workspace; show-level AI goes through the gate per tool call and agent reads skip guest shows.
  { method: 'POST', path: routeRegex(String.raw`^\/api\/agent\/runs$`), showOf: null, label: 'Ask Cue run' },
];

const queryOf = (req: Request, k: string): unknown => (req.query as Record<string, unknown>)[k];

/**
 * Reads an Ask Cue run makes with its agent sign-in (`agt`; services/agent/tools/,
 * utils/agentRoutes.ts) that return a show's content to the model. For an
 * agent sign-in only, a show the person is merely a guest on is refused here
 * with 403 guest-no-ai (the model processing it would be AI work on a guest
 * show); lists leave such shows out through projectAccess, which refuses a
 * guest show while the request is an agent's (services/workspaceAccess.ts).
 * Ordinary sign-ins are never affected.
 */
export const AGENT_READS: readonly AiRoute[] = [
  { method: 'GET', path: routeRegex(`^/api/recordings/${ID}/transcript$`), showOf: recParam, label: 'agent: transcript' },
  { method: 'GET', path: routeRegex(String.raw`^\/api\/clips$`), showOf: (req) => showOfModel('rec', queryOf(req, 'recordingId')), label: 'agent: clips' },
  { method: 'GET', path: routeRegex(String.raw`^\/api\/social\/compose$`), showOf: (req) => showOfModel(queryOf(req, 'kind') === 'export' ? 'export' : 'clip', queryOf(req, 'id')), label: 'agent: compose' },
  { method: 'POST', path: routeRegex(`^/api/clips/${ID}/render$`), showOf: clipParam, label: 'agent: clip render' },
  // Episode clean up (agent-jobs-2): a take's edits, a new edit, applying editor proposals, an export.
  { method: 'GET', path: routeRegex(String.raw`^\/api\/edits$`), showOf: (req) => showOfModel('rec', queryOf(req, 'recordingId')), label: 'agent: edits' },
  { method: 'POST', path: routeRegex(String.raw`^\/api\/edits$`), showOf: recBody, label: 'agent: new edit' },
  { method: 'POST', path: routeRegex(`^/api/edits/${ID}/assist/${ID}/apply$`), showOf: editParam, label: 'agent: apply proposals' },
  { method: 'POST', path: routeRegex(`^/api/edits/${ID}/exports$`), showOf: editParam, label: 'agent: export' },
];

/** AI handlers by name: a route file using one must have its route listed above (the check reads the route files). */
export const AI_HANDLER_NAMES = ['aiRank', 'postSeoFix', 'postSeoScore', 'generateVoice'] as const;

function signInOf(req: Request): { userId: string; agent: boolean } | null {
  try {
    const token = extractToken(req);
    if (!token) return null;
    const d = verifyAccessToken(token);
    return { userId: String(d.userId), agent: Boolean(d.agt) };
  } catch {
    // Not signed in or a bad token: the route's own protect answers it.
    return null;
  }
}

export async function guestAiGate(req: Request, res: Response, next: NextFunction): Promise<void> {
  // Matched the way Express routes (utils/routePath.ts): case and trailing slashes never slip past the gate.
  const at = canonicalPath(req.path);
  const hit = (list: readonly AiRoute[]) => list.find((r) => r.method === req.method.toUpperCase() && r.path.test(at));
  const ai = hit(AI_ROUTES);
  const read = ai ? null : hit(AGENT_READS);
  if (!ai && !read) { next(); return; }
  try {
    const who = signInOf(req);
    const route = (ai ?? (who?.agent ? read : null)) as AiRoute | null;
    const userId = who?.userId ?? null;
    const showId = userId && route?.showOf ? await route.showOf(req, at.match(route.path) as RegExpMatchArray) : null;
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
