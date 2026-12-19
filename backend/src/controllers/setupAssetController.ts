import { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { getPresignedDownloadUrl } from '../services/r2Service';
import { saveDefaultNotes } from '../services/slideNotes';
import { KEY_PREFIX, MAX_PDF_BYTES, MAX_VIDEO_BYTES, storeAsset, storeSlides } from '../services/setupAssets';
import { logger } from '../utils/logger';
import { assetOwnerOf } from '../services/assets/owner';
import { registerAsset } from '../services/assets/registry';
import { nameFromFile } from '../services/assets/rules';
import { fontFile } from '../services/brandFonts';
import { acceptModel, modelFile } from '../services/modelAssets';

/**
 * Images, videos, sounds and PDF slides used as scene layers (logos,
 * overlays, BRB loops, jingles, a deck). Each file is checked by its content
 * (services/setupAssets.ts), stored in R2 under an unguessable name and
 * served through a redirect to a short-lived signed URL, so the stream
 * renderer (which has no Cue account) can load it. Size caps keep the
 * renderer fast; every refusal says why in plain words.
 */

function single(limit: number, tooBig: string) {
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: limit, files: 1 } }).single('file');
  return (req: Request, res: Response, next: NextFunction): void => {
    upload(req, res, (error: unknown) => {
      if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') { res.status(413).json({ success: false, message: tooBig }); return; }
      if (error) { res.status(400).json({ success: false, message: 'Choose one file.' }); return; }
      next();
    });
  };
}

export const assetUpload = single(MAX_VIDEO_BYTES, 'Files can be up to 100 MB. Shorten the video or export it at a lower quality.');
export const slidesUpload = single(MAX_PDF_BYTES, 'PDFs can be up to 50 MB. Export the deck with smaller pictures.');

const WANT = ['image', 'video', 'sound'] as const;

/**
 * A 3D model for the 3D source (services/modelAssets.ts). The route lets only full, active
 * accounts reach this (routes/setupRoutes.ts forModels); the file counts against their storage.
 */
async function uploadModel(req: Request, file: Express.Multer.File, res: Response): Promise<void> {
  const owner = assetOwnerOf(req);
  if (!owner) { res.status(401).json({ success: false, message: 'Not authorized. Please sign in.' }); return; }
  const r = await acceptModel(owner, file.buffer, nameFromFile(file.originalname, '3D model'));
  if (!r.ok) { res.status(r.status).json({ success: false, message: r.message }); return; }
  res.status(201).json({ success: true, url: r.url, kind: 'model', assetId: null });
}

/** POST /api/setups/assets (multipart `file`, optional `want`: image, video, sound or model). */
export const uploadSetupAsset = async (req: Request, res: Response): Promise<void> => {
  try {
    const file = req.file;
    if (!file) { res.status(400).json({ success: false, message: 'Choose a file.' }); return; }
    const asked = (req.body as { want?: unknown } | undefined)?.want;
    if (asked === 'model') { await uploadModel(req, file, res); return; }
    const want = WANT.find((w) => w === asked) ?? 'any';
    const r = await storeAsset(file.buffer, want);
    if (!r.ok) { res.status(r.status).json({ success: false, message: r.message }); return; }
    // Every upload lands in the asset library too, so it can be picked again anywhere (services/assets/).
    const owner = assetOwnerOf(req);
    const row = owner ? await registerAsset(owner, { src: r.url, kind: r.kind, name: nameFromFile(file.originalname, 'Untitled'), sizeBytes: file.size, source: 'scene' }) : null;
    res.status(201).json({ success: true, url: r.url, kind: r.kind, assetId: row ? String(row._id) : null });
  } catch (error) {
    logger.error('Setup asset upload failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not upload that file. Try again.' });
  }
};

/** POST /api/setups/assets/slides (multipart `file`, a PDF): one picture per page, in order. */
export const uploadSlides = async (req: Request, res: Response): Promise<void> => {
  try {
    const file = req.file;
    if (!file) { res.status(400).json({ success: false, message: 'Choose a PDF.' }); return; }
    const r = await storeSlides(file.buffer);
    if (!r.ok) { res.status(r.status).json({ success: false, message: r.message }); return; }
    const owner = assetOwnerOf(req);
    const deck = nameFromFile(file.originalname, 'Slides');
    if (owner) for (const [i, url] of r.urls.entries()) await registerAsset(owner, { src: url, kind: 'image', name: `${deck} page ${i + 1}`, sizeBytes: 0, source: 'scene', tags: ['slides'] });
    await saveDefaultNotes(owner ? String(owner.userId) : null, r.urls, r.texts).catch((e: Error) => logger.warn('Slide notes not saved', { error: e.message }));
    res.status(201).json({ success: true, urls: r.urls, more: r.more });
  } catch (error) {
    logger.error('Slides import failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not import that PDF. Try again.' });
  }
};

/** Scene media is public by unguessable name; `s-<uuid>` sounds are scene sounds (the editor's own sounds stay private). */
const SERVED = /^([0-9a-f-]{36}\.(png|jpg|gif|webp|svg|mp4|webm)|s-[0-9a-f-]{36}\.(mp3|wav|m4a|ogg|aac))$/;

export const serveSetupAsset = async (req: Request, res: Response): Promise<void> => {
  const file = req.params.file;
  if (file.startsWith('f-')) { await serveFont(file, res); return; }
  if (file.startsWith('m-')) { await serveModel(file, res); return; }
  if (!SERVED.test(file)) { res.status(404).end(); return; }
  try {
    res.redirect(302, await getPresignedDownloadUrl(`${KEY_PREFIX}${file}`, 3600));
  } catch (error) {
    logger.error('Setup asset serve failed', error as Error);
    res.status(404).end();
  }
};

/**
 * A brand kit font (services/brandFonts.ts), sent by the API itself: browsers
 * load a cross-origin font only with CORS. Public by unguessable name like
 * scene media (the stream renderer and webinar visitors have no account);
 * `nosniff` and the font type keep it from being read as anything else.
 */
async function serveFont(file: string, res: Response): Promise<void> {
  try {
    const font = await fontFile(file);
    if (!font) { res.status(404).end(); return; }
    res.set({ 'Content-Type': font.type, 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Cache-Control': 'public, max-age=86400, immutable', 'X-Content-Type-Options': 'nosniff' });
    res.send(font.body);
  } catch (error) {
    logger.error('Brand font serve failed', error as Error);
    res.status(404).end();
  }
}

/** A 3D model, sent by the API with CORS like a font: the 3D loader fetches it from script (services/modelAssets.ts). */
async function serveModel(file: string, res: Response): Promise<void> {
  try {
    const model = await modelFile(file);
    if (!model) { res.status(404).end(); return; }
    res.set({ 'Content-Type': model.type, 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Cache-Control': 'public, max-age=86400, immutable', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" });
    res.send(model.body);
  } catch (error) {
    logger.error('3D model serve failed', error as Error);
    res.status(404).end();
  }
}
