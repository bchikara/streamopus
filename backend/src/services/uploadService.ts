import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '../utils/logger';
import { isPathInside } from '../utils/pathInside';

export type { UploadResult } from '../types/services';

/**
 * Small files added to the Library in one request (POST /api/upload) land
 * here first. Nothing is decided from the name or the type the browser sent:
 * the controller reads the content with ffprobe (services/media/probe.ts) and
 * refuses what is not audio or video. Larger files use the resumable route.
 */

const UPLOADS_DIR = path.join(process.cwd(), 'uploads');
const INCOMING_DIR = path.join(UPLOADS_DIR, 'incoming');

/** The one-request route's ceiling. The Library sends files up to 10 MB this way; the rest go up in parts. */
export const DIRECT_UPLOAD_MAX_BYTES = 200 * 1024 * 1024;

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(INCOMING_DIR, { recursive: true });
    cb(null, INCOMING_DIR);
  },
  // Never the person's file name on disk: only a random name and a short, plain extension.
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `added_${uuidv4()}${/^\.[a-z0-9]{1,6}$/.test(ext) ? ext : ''}`);
  },
});

export const upload = multer({ storage, limits: { fileSize: DIRECT_UPLOAD_MAX_BYTES, files: 1 } });

/** Removes a file under uploads/ (relative path, or one of multer's absolute paths). */
export async function deleteUploadedFile(filePath: string): Promise<boolean> {
  try {
    const fullPath = path.isAbsolute(filePath) ? filePath : path.join(UPLOADS_DIR, filePath);
    if (!isPathInside(UPLOADS_DIR, fullPath)) return false;
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
      return true;
    }
    return false;
  } catch (error) {
    logger.error('Error deleting file:', error as Error);
    return false;
  }
}

/** Legacy embedded tracks kept their file under uploads/. */
export async function getUploadedFileInfo(filePath: string): Promise<{ exists: boolean; size?: number }> {
  try {
    const fullPath = path.join(UPLOADS_DIR, filePath);
    if (!isPathInside(UPLOADS_DIR, fullPath) || !fs.existsSync(fullPath)) return { exists: false };
    return { exists: true, size: fs.statSync(fullPath).size };
  } catch {
    return { exists: false };
  }
}
