import fs from 'fs';
import type { Request, Response, NextFunction } from 'express';
import { logger } from '../utils/logger';

/**
 * Multer writes files to disk before the handler checks who is uploading.
 * When the handler then refuses (403, 402, 400...), delete what was written,
 * or refused uploads would fill the disk.
 */
export function discardRejectedFiles(req: Request, res: Response, next: NextFunction): void {
  res.on('finish', () => {
    if (res.statusCode < 400) return;
    const files = [req.file, ...(Array.isArray(req.files) ? req.files : [])].filter(Boolean) as Express.Multer.File[];
    for (const f of files) {
      if (f.path) fs.promises.unlink(f.path).catch((e: Error) => logger.warn('Could not remove a refused upload', { error: e.message }));
    }
  });
  next();
}
