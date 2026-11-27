import { Request, Response } from 'express';
import { cancelStream, streamService } from '../services/streamService';
import { CUSTOM_NAME, CUSTOM_PREFIX, fileUrl, isThumbKind, loadTarget, type ThumbTarget } from '../services/thumbnails/targets';
import { apply, brandLook, candidates, designFrom, finished, frameJpeg, frameTime, preview, titleIdeas } from '../services/thumbnails';
import { THUMB_ASPECTS, THUMB_FONTS, THUMB_LAYOUTS, THUMB_SIZE } from '../utils/thumbDesign';
import { YOUTUBE_MAX_BYTES } from '../services/thumbnails/render';
import { posterOf } from '../services/posterUrl';
import type { WorkspaceAction } from '../utils/workspaceRoles';
import { logger } from '../utils/logger';

/**
 * Thumbnails for takes, edits, exports, podcast episodes and clips
 * (services/thumbnails/). Everything is scoped by the show's workspace: a
 * viewer may look and download, setting a cover needs edit rights. Not found
 * and not yours answer the same 404.
 */

const fail = (res: Response, status: number, message: string): void => { res.status(status).json({ success: false, message }); };

/** Looking, previewing and downloading need view rights; setting the cover needs edit rights. */
async function target(req: Request, res: Response, action: WorkspaceAction = 'view'): Promise<ThumbTarget | null> {
  const { kind, id } = req.params;
  if (!isThumbKind(kind)) { fail(res, 400, 'Unknown kind'); return null; }
  const t = await loadTarget(kind, id, String(req.user!.userId), action);
  if (!t) fail(res, 404, 'Not found');
  return t;
}

function failed(res: Response, what: string, error: unknown): void {
  logger.error(`Thumbnail ${what} failed`, { error: (error as Error).message });
  if (!res.headersSent) fail(res, 500, `Could not ${what} the thumbnail`);
}

/** GET /api/thumbnails/:kind/:id — what the designer starts from. */
export const getThumbnailInfo = async (req: Request, res: Response): Promise<void> => {
  try {
    const t = await target(req, res);
    if (!t) return;
    const [brand, ai] = await Promise.all([brandLook(String(req.user!.userId)), titleIdeas(t)]);
    res.json({
      success: true, kind: t.kind, id: t.id, name: t.name, aspect: t.aspect,
      source: t.source ? { startSec: t.source.startSec, endSec: t.source.endSec } : null,
      current: fileUrl(t.current) ?? (t.kind === 'take' ? await posterOf({ _id: t.id, thumbnail: t.current }) : null),
      brand, ai, episode: t.kind === 'episode' ? { embeds: t.audio ? t.audio.format !== 'other' : false } : null,
      options: { aspects: THUMB_ASPECTS, layouts: THUMB_LAYOUTS, fonts: THUMB_FONTS, sizes: THUMB_SIZE, maxBytes: YOUTUBE_MAX_BYTES },
    });
  } catch (error) { failed(res, 'load', error); }
};

/** GET /api/thumbnails/:kind/:id/candidates — the six best frames. */
export const getThumbnailCandidates = async (req: Request, res: Response): Promise<void> => {
  try {
    const t = await target(req, res);
    if (!t) return;
    res.json({ success: true, candidates: await candidates(t) });
  } catch (error) { failed(res, 'pick frames for', error); }
};

/** GET /api/thumbnails/:kind/:id/frame?t= — one frame as a small JPEG. */
export const getThumbnailFrame = async (req: Request, res: Response): Promise<void> => {
  try {
    const t = await target(req, res);
    if (!t) return;
    const at = frameTime(t, Number(req.query.t));
    if (at === null) { fail(res, 400, 'That time is outside the video'); return; }
    const jpg = await frameJpeg(t, at);
    if (!jpg) { fail(res, 404, 'No picture to show'); return; }
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'private, max-age=600');
    res.send(jpg);
  } catch (error) { failed(res, 'read a frame for', error); }
};

/** POST /api/thumbnails/:kind/:id/preview {design} — a small JPEG; fit and warnings in X-Thumb-Info. */
export const previewThumbnail = async (req: Request, res: Response): Promise<void> => {
  try {
    const t = await target(req, res);
    if (!t) return;
    const { jpg, rendered } = await preview(t, designFrom(req.body?.design, t), String(req.user!.userId));
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Thumb-Info', JSON.stringify({ warnings: rendered.warnings, contrast: rendered.contrast, fontPx: rendered.fit.fontPx, lines: rendered.fit.lines.length, width: rendered.width, height: rendered.height }));
    res.send(jpg);
  } catch (error) { failed(res, 'draw', error); }
};

/** POST /api/thumbnails/:kind/:id/download {design, format} — the finished PNG or JPG, under 2 MB. */
export const downloadThumbnail = async (req: Request, res: Response): Promise<void> => {
  try {
    const t = await target(req, res);
    if (!t) return;
    const format = req.body?.format === 'png' ? 'png' : 'jpg';
    const enc = await finished(t, designFrom(req.body?.design, t), String(req.user!.userId), format);
    const base = t.name.replace(/[^\w -]+/g, '').trim().slice(0, 60) || 'thumbnail';
    res.setHeader('Content-Type', enc.format === 'png' ? 'image/png' : 'image/jpeg');
    res.setHeader('Content-Disposition', `attachment; filename="${base} thumbnail.${enc.format}"`);
    res.setHeader('X-Thumb-Info', JSON.stringify({ format: enc.format, converted: enc.converted, bytes: enc.bytes.length }));
    res.setHeader('Cache-Control', 'no-store');
    res.send(enc.bytes);
  } catch (error) { failed(res, 'make', error); }
};

/** POST /api/thumbnails/:kind/:id/apply {design} — set it as the cover. */
export const applyThumbnail = async (req: Request, res: Response): Promise<void> => {
  try {
    const t = await target(req, res, 'edit');
    if (!t) return;
    const done = await apply(t, designFrom(req.body?.design, t), String(req.user!.userId));
    res.json({ success: true, ...done });
  } catch (error) { failed(res, 'set', error); }
};

/** GET /api/thumbnails/file/:name — a cover made here. Public by its random name, like other cover pictures (<img> sends no sign-in). */
export const serveThumbnailFile = async (req: Request, res: Response): Promise<void> => {
  try {
    const { name } = req.params;
    if (!CUSTOM_NAME.test(name)) { fail(res, 404, 'Not found'); return; }
    const key = `${CUSTOM_PREFIX}${name}`;
    if (!(await streamService.getR2FileInfo(key)).exists) { fail(res, 404, 'Not found'); return; }
    const stream = await streamService.createR2ReadStream(key);
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    stream.on('error', () => { if (!res.headersSent) fail(res, 500, 'Could not read the file'); else res.destroy(); });
    res.on('close', () => { if (!stream.readableEnded) cancelStream(stream); });
    stream.pipe(res);
  } catch (error) { failed(res, 'read', error); }
};
