import { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { getPresignedDownloadUrl } from '../services/r2Service';
import { KEY_PREFIX, MAX_PDF_BYTES, MAX_VIDEO_BYTES, storeAsset, storeSlides } from '../services/setupAssets';
import { logger } from '../utils/logger';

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

/** POST /api/setups/assets (multipart `file`, optional `want`: image, video or sound). */
export const uploadSetupAsset = async (req: Request, res: Response): Promise<void> => {
  try {
    const file = req.file;
    if (!file) { res.status(400).json({ success: false, message: 'Choose a file.' }); return; }
    const asked = (req.body as { want?: unknown } | undefined)?.want;
    const want = WANT.find((w) => w === asked) ?? 'any';
    const r = await storeAsset(file.buffer, want);
    if (!r.ok) { res.status(r.status).json({ success: false, message: r.message }); return; }
    res.status(201).json({ success: true, url: r.url, kind: r.kind });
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
  if (!SERVED.test(file)) { res.status(404).end(); return; }
  try {
    res.redirect(302, await getPresignedDownloadUrl(`${KEY_PREFIX}${file}`, 3600));
  } catch (error) {
    logger.error('Setup asset serve failed', error as Error);
    res.status(404).end();
  }
};
