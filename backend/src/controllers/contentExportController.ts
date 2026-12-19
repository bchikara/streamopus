import { Request, Response } from 'express';
import { auditInCurrent } from '../services/audit/auditLog';
import { listExports, requestExport, signedDownload } from '../services/contentExport/store';
import { enqueueContentExport } from '../queues/contentExportQueue';
import { currentWorkspace, isPersonal } from '../services/workspaceAccess';
import { isExportScope } from '../utils/contentExportRules';
import { logger } from '../utils/logger';

/**
 * "Download all my content" over REST (/api/content-exports, signed in):
 * list, start, and download a part or a large file. Downloads answer with a
 * redirect to a 10-minute signed link made for the caller's own export only;
 * anything else is 404.
 */

const userIdOf = (req: Request) => String(req.user?.userId);
const fail = (res: Response, what: string, error: unknown) => {
  logger.error(`Content export ${what} failed`, error as Error);
  res.status(500).json({ success: false, message: `Could not ${what}. Try again.` });
};

/** GET /api/content-exports: the caller's recent exports, and whether they may export the current workspace. */
export const getContentExports = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = userIdOf(req);
    const [exports, { ws, role }] = await Promise.all([listExports(userId), currentWorkspace(userId)]);
    res.json({ success: true, exports, workspace: { name: ws.name, canExport: !isPersonal(ws) && role === 'owner', personal: isPersonal(ws) } });
  } catch (error) { fail(res, 'load your downloads', error); }
};

/** POST /api/content-exports {scope: 'mine' | 'workspace'}: starts one; 409 while another is being made. */
export const startContentExport = async (req: Request, res: Response): Promise<void> => {
  try {
    const scope = (req.body as { scope?: unknown } | undefined)?.scope ?? 'mine';
    if (!isExportScope(scope)) { res.status(400).json({ success: false, message: 'Choose your own content or the workspace.' }); return; }
    const made = await requestExport(userIdOf(req), scope);
    if (!made.ok) { res.status(made.status).json({ success: false, code: made.code, message: made.message }); return; }
    await enqueueContentExport(made.id);
    auditInCurrent(userIdOf(req), 'content_export.requested', { kind: 'export_job', id: made.id, name: 'Download all content' }, scope === 'workspace' ? 'The whole workspace' : 'Their own content');
    res.status(202).json({ success: true, id: made.id });
  } catch (error) { fail(res, 'start the download', error); }
};

function download(what: 'part' | 'link') {
  return async (req: Request, res: Response): Promise<void> => {
    try {
      const url = await signedDownload(userIdOf(req), req.params.id, what, Number(req.params.n));
      if (!url) { res.status(404).json({ success: false, message: 'This download is not available. It may have expired.' }); return; }
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      if (req.query.json === '1') { res.json({ success: true, url }); return; }
      res.redirect(302, url);
    } catch (error) { fail(res, 'start the download', error); }
  };
}

/** GET /api/content-exports/:id/parts/:n and /links/:n (302, or {url} with ?json=1). */
export const downloadPart = download('part');
export const downloadLink = download('link');
