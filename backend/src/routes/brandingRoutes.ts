import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { requireSudo } from '../middleware/requireSudo';
import { brandingAdminLimiter, domainLookupLimiter, domainVerifyLimiter } from '../middleware/customDomainLimits';
import { deleteDomain, getBranding, getResolve, getTlsAsk, postDomain, postVerifyDomain, putWhiteLabel } from '../controllers/brandingController';

/**
 * White label and custom domains (controllers/brandingController.ts).
 * `brandingRouter` mounts on /api/workspaces beside workspaceRoutes; who may
 * serve a domain is a security change, so domains need a fresh password (sudo).
 */
export const brandingRouter = Router();
brandingRouter.get('/:id/branding', protect, fullAccountOnly, getBranding);
brandingRouter.put('/:id/branding/white-label', protect, fullAccountOnly, brandingAdminLimiter, putWhiteLabel);
brandingRouter.post('/:id/branding/domains', protect, fullAccountOnly, brandingAdminLimiter, ...requireSudo, postDomain);
brandingRouter.post('/:id/branding/domains/:domainId/verify', protect, fullAccountOnly, domainVerifyLimiter, ...requireSudo, postVerifyDomain);
brandingRouter.delete('/:id/branding/domains/:domainId', protect, fullAccountOnly, brandingAdminLimiter, ...requireSudo, deleteDomain);

/** Public lookups for Cue's own proxy and web server (never reachable on a custom host: middleware/customHost.ts). */
export const customDomainRouter = Router();
customDomainRouter.get('/tls-ask', domainLookupLimiter, getTlsAsk);
customDomainRouter.get('/resolve', domainLookupLimiter, getResolve);
