import { Request, Response } from 'express';
import { projectAccess } from '../services/workspaceAccess';
import { BookendError, readShowBookends, resolveBookends, saveShowBookends } from '../services/bookends/showBookends';
import { renderPreview } from '../services/bookends/preview';
import { forKind, readChoice, type ShowBookendSettings } from '../utils/bookendRules';
import { logger } from '../utils/logger';

/**
 * A show's intro and outro over REST (utils/bookendRules.ts): read (anyone who can see the show),
 * change (editors+, files from their own library), and a short preview on an episode of the show.
 * Someone who cannot see the show gets 404, a viewer changing it 403 (services/workspaceAccess.ts).
 */

const userIdOf = (req: Request) => String(req.user?.userId);

function view(s: ShowBookendSettings & { updatedAt?: Date }) {
  const file = (f?: ShowBookendSettings['intro']) => (f ? { assetId: f.assetId, name: f.name, kind: f.kind, durationSec: f.durationSec } : null);
  return { intro: file(s.intro), outro: file(s.outro), crossfadeSec: s.crossfadeSec, duckDb: s.duckDb, ...(s.updatedAt ? { updatedAt: s.updatedAt.toISOString() } : {}) };
}

function failed(res: Response, what: string, error: unknown): void {
  if (error instanceof BookendError) { res.status(error.status).json({ success: false, message: error.message }); return; }
  logger.error(`bookends ${what} failed`, error as Error);
  res.status(500).json({ success: false, message: `Could not ${what}. Try again.` });
}

/** GET /api/projects/:id/bookends */
export const getBookends = async (req: Request, res: Response): Promise<void> => {
  try {
    const access = await projectAccess(userIdOf(req), req.params.id, 'view');
    if (!access.ok) { res.status(access.status).json({ success: false, message: access.message }); return; }
    res.json({ success: true, bookends: view(await readShowBookends(String(access.project._id))) });
  } catch (error) { failed(res, 'read the intro and outro', error); }
};

/** PUT /api/projects/:id/bookends {intro?: assetId|null, outro?: assetId|null, crossfadeSec?, duckDb?} */
export const putBookends = async (req: Request, res: Response): Promise<void> => {
  try {
    const access = await projectAccess(userIdOf(req), req.params.id, 'edit');
    if (!access.ok) { res.status(access.status).json({ success: false, message: access.message }); return; }
    const saved = await saveShowBookends(String(access.project._id), userIdOf(req), (req.body ?? {}) as Record<string, unknown>);
    res.json({ success: true, bookends: view(saved) });
  } catch (error) { failed(res, 'save the intro and outro', error); }
};

/** POST /api/projects/:id/bookends/preview {source: {kind: export|take, id}, bookends?: choice} -> audio/mpeg */
export const previewBookends = async (req: Request, res: Response): Promise<void> => {
  try {
    const access = await projectAccess(userIdOf(req), req.params.id, 'view');
    if (!access.ok) { res.status(access.status).json({ success: false, message: access.message }); return; }
    const body = (req.body ?? {}) as { source?: unknown; bookends?: unknown };
    const choice = readChoice(body.bookends);
    if (typeof choice === 'string') { res.status(400).json({ success: false, message: choice }); return; }
    const b = forKind(await resolveBookends(String(access.project._id), userIdOf(req), choice), false);
    if (!b) { res.status(409).json({ success: false, message: 'There is no intro or outro to preview yet.' }); return; }
    const mp3 = await renderPreview(String(access.project._id), body.source, b);
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'no-store');
    res.send(mp3);
  } catch (error) { failed(res, 'make the preview', error); }
};
