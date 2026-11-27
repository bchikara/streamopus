import path from 'path';
import { Router, type Request, type Response } from 'express';
import { optionalAuth } from '../middleware/authMiddleware';
import { publicFileLimiter } from '../middleware/rateLimit';
import { mayReadUpload, uploadRule } from '../utils/uploadsAccess';

/**
 * GET /uploads/<dir>/<file>: only what a browser needs from the local uploads
 * folder, by the rules in utils/uploadsAccess.ts (camera backgrounds public,
 * AI voice only for whoever made it, nothing else at all). Replaces serving
 * the whole folder (security review L13).
 */

const ROOT = path.join(process.cwd(), 'uploads');

// Stored files are only ever media: never let a browser run one as a page.
const HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" };

function serve(req: Request, res: Response): void {
  const dir = String(req.params.dir);
  const file = String(req.params.file);
  const rule = uploadRule(`${dir}/${file}`);
  if (!rule) { res.status(404).end(); return; }
  const userId = req.user?.userId ? String(req.user.userId) : undefined;
  if (!mayReadUpload(rule, userId)) { res.status(rule.kind !== 'public' && !userId ? 401 : 404).end(); return; }
  if (rule.kind !== 'public') res.setHeader('Cache-Control', 'private, max-age=3600');
  res.sendFile(path.join(ROOT, dir, file), { dotfiles: 'deny', headers: HEADERS }, (error) => {
    if (error && !res.headersSent) res.status(404).end();
  });
}

const router = Router();
router.get('/:dir/:file', publicFileLimiter, optionalAuth, serve);
router.use((_req: Request, res: Response) => { res.status(404).end(); });

export default router;
