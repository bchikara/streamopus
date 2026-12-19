import { Request, Response } from 'express';
import { randomUUID } from 'crypto';
import { Readable } from 'stream';
import multer from 'multer';
import User from '../models/User';
import { deleteObject, getPresignedDownloadUrl, uploadDirect } from '../services/r2Service';
import { logger } from '../utils/logger';
import { pushTilePhoto } from '../services/tilePhotoSync';
import { AVATAR_FILE as NAME, AVATAR_PATH as PATH } from '../utils/tilePhoto';

/**
 * Profile photos. The browser crops and shrinks the photo to a square first;
 * stored in R2 under an unguessable name and served by a redirect to a
 * short-lived signed URL, because guests and the stream renderer show it
 * without a Cue account. No SVG (it can carry script).
 */

const TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };

export const avatarUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } }).single('file');

/** The stored key of a photo Cue uploaded, or null (Google and GitHub photos are not ours). */
export function ownAvatarKey(picture?: string | null): string | null {
  const file = picture?.startsWith(PATH) ? picture.slice(PATH.length) : null;
  return file && NAME.test(file) ? `uploads/avatars/${file}` : null;
}

async function removeOld(picture?: string | null) {
  const key = ownAvatarKey(picture);
  if (key) await deleteObject(key).catch(() => undefined);
}

export const uploadAvatar = async (req: Request, res: Response): Promise<void> => {
  try {
    const file = req.file;
    if (!file || !TYPES[file.mimetype]) { res.status(400).json({ success: false, message: 'Use a PNG, JPG, WebP or GIF image up to 5 MB.' }); return; }
    const user = await User.findById(req.user?.userId);
    if (!user) { res.status(404).json({ success: false, message: 'User not found' }); return; }
    const name = `${randomUUID()}.${TYPES[file.mimetype]}`;
    await uploadDirect({ fileName: name, fileType: 'image', mimeType: file.mimetype, stream: Readable.from(file.buffer), fileSize: file.size, customKey: `uploads/avatars/${name}` });
    const before = user.picture;
    user.picture = `${PATH}${name}`;
    await user.save();
    await removeOld(before);
    void pushTilePhoto(String(user._id), user.picture).catch((e: Error) => logger.warn('Tile photo not pushed', { error: e.message }));
    res.status(201).json({ success: true, picture: user.picture });
  } catch (error) {
    logger.error('Avatar upload failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not upload that photo.' });
  }
};

export const removeAvatar = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = await User.findById(req.user?.userId);
    if (!user) { res.status(404).json({ success: false, message: 'User not found' }); return; }
    await removeOld(user.picture);
    user.picture = undefined;
    await user.save();
    void pushTilePhoto(String(user._id), null).catch((e: Error) => logger.warn('Tile photo not pushed', { error: e.message }));
    res.json({ success: true });
  } catch (error) {
    logger.error('Avatar remove failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not remove the photo.' });
  }
};

export const serveAvatar = async (req: Request, res: Response): Promise<void> => {
  const file = req.params.file;
  if (!NAME.test(file)) { res.status(404).end(); return; }
  try {
    res.setHeader('Cache-Control', 'private, max-age=3000');
    res.redirect(302, await getPresignedDownloadUrl(`uploads/avatars/${file}`, 3600));
  } catch (error) {
    logger.error('Avatar serve failed', error as Error);
    res.status(404).end();
  }
};
