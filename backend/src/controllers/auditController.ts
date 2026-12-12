import type { Request, Response } from 'express';
import { logger } from '../utils/logger';
import { parseActivityQuery } from '../utils/activityRules';
import { auditFileName } from '../utils/auditRules';
import { auditContext, exportAudit, listAudit } from '../services/audit/auditLog';
import { WorkspaceError } from '../services/workspaceMembers';

/**
 * The workspace audit log over REST (adv-audit-logs), owners and admins only.
 * Read-only on purpose: there is no route that edits or deletes a line.
 */

const me = (req: Request): string => String(req.user?.userId);

function failed(res: Response, error: unknown, what: string): void {
  if (error instanceof WorkspaceError) { res.status(error.status).json({ success: false, message: error.message, ...(error.code ? { code: error.code } : {}) }); return; }
  logger.error(`Audit log ${what} failed`, error as Error);
  res.status(500).json({ success: false, message: 'Could not load the audit log' });
}

/** GET /api/workspaces/:id/audit?actor=&type=&from=&to=&before=&limit= */
export const getAudit = async (req: Request, res: Response): Promise<void> => {
  try {
    const ctx = await auditContext(req.params.id, me(req));
    const page = await listAudit(ctx, parseActivityQuery(req.query as Record<string, unknown>), me(req));
    res.json({ success: true, ...page });
  } catch (error) { failed(res, error, 'read'); }
};

/** GET /api/workspaces/:id/audit.csv?actor=&type=&from=&to= */
export const getAuditCsv = async (req: Request, res: Response): Promise<void> => {
  try {
    const ctx = await auditContext(req.params.id, me(req));
    const { csv } = await exportAudit(ctx, parseActivityQuery(req.query as Record<string, unknown>), me(req));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${auditFileName(String(ctx.ws._id), new Date())}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(csv);
  } catch (error) { failed(res, error, 'export'); }
};
