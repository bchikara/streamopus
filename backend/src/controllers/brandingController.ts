import type { Request, Response } from 'express';
import { logger } from '../utils/logger';
import { hostOfHeader } from '../utils/customDomainRules';
import { WorkspaceError } from '../services/workspaceMembers';
import {
  addCustomDomain, brandingContext, brandingView, removeCustomDomain, saveWhiteLabel, verifyCustomDomain, type BrandingCtx,
} from '../services/customDomains/admin';
import { customHostOf, resolveHost } from '../services/customDomains/resolve';

/**
 * White label and custom domains over REST (adv-white-label, adv-cdn-custom).
 *   GET  /api/workspaces/:id/branding                            settings (owners and admins)
 *   PUT  /api/workspaces/:id/branding/white-label {on?, brandId?, favicon?, senderName?}
 *   POST /api/workspaces/:id/branding/domains {host}             (sudo)
 *   POST /api/workspaces/:id/branding/domains/:domainId/verify   (sudo)
 *   DELETE /api/workspaces/:id/branding/domains/:domainId        (sudo)
 *   GET  /api/custom-domains/tls-ask?domain=                     200 only for a verified domain (Caddy on-demand TLS)
 *   GET  /api/custom-domains/resolve?host=                       200 only for a verified domain (the web app's middleware)
 */

const me = (req: Request): string => String(req.user?.userId);

type Action = (ctx: BrandingCtx, req: Request) => Promise<unknown>;

const admin = (what: string, action: Action) => async (req: Request, res: Response): Promise<void> => {
  try {
    const ctx = await brandingContext(String(req.params.id), me(req));
    res.json({ success: true, branding: await action(ctx, req) });
  } catch (error) {
    if (error instanceof WorkspaceError) {
      res.status(error.status).json({ success: false, message: error.message, ...(error.code ? { code: error.code } : {}) });
      return;
    }
    logger.error(`Branding ${what} failed`, error as Error);
    res.status(500).json({ success: false, message: 'That did not work. Try again.' });
  }
};

const body = (req: Request): Record<string, unknown> => (req.body ?? {}) as Record<string, unknown>;

export const getBranding = admin('read', (ctx) => brandingView(ctx));
export const putWhiteLabel = admin('save', (ctx, req) => saveWhiteLabel(ctx, me(req), req.body));
export const postDomain = admin('add domain', (ctx, req) => addCustomDomain(ctx, me(req), body(req).host));
export const postVerifyDomain = admin('verify domain', (ctx, req) => verifyCustomDomain(ctx, me(req), String(req.params.domainId)));
export const deleteDomain = admin('remove domain', (ctx, req) => removeCustomDomain(ctx, me(req), String(req.params.domainId)));

/** A verified custom host from a query parameter, or null; Cue's own hosts never count. */
async function verifiedFromQuery(raw: unknown): Promise<boolean> {
  const host = customHostOf(hostOfHeader(raw));
  return Boolean(host && (await resolveHost(host)));
}

/**
 * Caddy's on-demand TLS asks before getting a certificate for a name
 * (docs/OWNER_ACTIONS.md 2.22): 200 for a verified workspace domain, 404 for
 * anything else, so nobody can make Cue request certificates for names it
 * does not serve.
 */
export const getTlsAsk = async (req: Request, res: Response): Promise<void> => {
  try {
    res.status((await verifiedFromQuery(req.query.domain)) ? 200 : 404).type('text/plain').send('');
  } catch (error) {
    logger.error('TLS ask failed', error as Error);
    res.status(503).type('text/plain').send('');
  }
};

/** The web app's middleware asks whether a host is a verified domain before serving a page on it. */
export const getResolve = async (req: Request, res: Response): Promise<void> => {
  try {
    const ok = await verifiedFromQuery(req.query.host);
    res.setHeader('Cache-Control', 'no-store');
    res.status(ok ? 200 : 404).json({ success: ok });
  } catch (error) {
    logger.error('Custom domain resolve failed', error as Error);
    res.status(503).json({ success: false });
  }
};
