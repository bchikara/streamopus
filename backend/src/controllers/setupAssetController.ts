import { Request, Response } from 'express';
import { randomUUID } from 'crypto';
import { Readable } from 'stream';
import multer from 'multer';
import { getPresignedDownloadUrl, uploadDirect } from '../services/r2Service';
import { logger } from '../utils/logger';

/**
 * Images and videos used as scene layers (logos, overlays, BRB loops). Stored
 * in R2 under an unguessable name and served through a redirect to a
 * short-lived signed URL, so the stream renderer (which has no Cue account)
 * can load them. Size caps keep the renderer fast.
 */

const IMAGE = /^image\/(png|jpeg|gif|webp|svg\+xml)$/;
const VIDEO = /^video\/(mp4|webm)$/;
const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'video/mp4': 'mp4', 'video/webm': 'webm' };

export const assetUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 100 * 1024 * 1024 } }).single('file');

export const uploadSetupAsset = async (req: Request, res: Response): Promise<void> => {
  try {
    const file = req.file;
    if (!file) { res.status(400).json({ success: false, message: 'Choose an image or a video.' }); return; }
    const isImage = IMAGE.test(file.mimetype);
    if (!isImage && !VIDEO.test(file.mimetype)) { res.status(400).json({ success: false, message: 'Use a PNG, JPG, GIF, WebP or SVG image, or an MP4 or WebM video.' }); return; }
    if (isImage && file.size > 8 * 1024 * 1024) { res.status(400).json({ success: false, message: 'Images can be up to 8 MB.' }); return; }
    const name = `${randomUUID()}.${EXT[file.mimetype]}`;
    await uploadDirect({
      fileName: name, fileType: isImage ? 'image' : 'video', mimeType: file.mimetype,
      stream: Readable.from(file.buffer), fileSize: file.size, customKey: `uploads/setup-assets/${name}`,
    });
    res.status(201).json({ success: true, url: `/api/setups/assets/${name}`, kind: isImage ? 'image' : 'video' });
  } catch (error) {
    logger.error('Setup asset upload failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not upload that file.' });
  }
};

export const serveSetupAsset = async (req: Request, res: Response): Promise<void> => {
  const file = req.params.file;
  if (!/^[0-9a-f-]{36}\.(png|jpg|gif|webp|svg|mp4|webm)$/.test(file)) { res.status(404).end(); return; }
  try {
    res.redirect(302, await getPresignedDownloadUrl(`uploads/setup-assets/${file}`, 3600));
  } catch (error) {
    logger.error('Setup asset serve failed', error as Error);
    res.status(404).end();
  }
};
