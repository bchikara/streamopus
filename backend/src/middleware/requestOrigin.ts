import { AsyncLocalStorage } from 'async_hooks';
import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';
import { countryOf } from '../utils/apiKeyRules';
import { deviceLabel } from '../utils/deviceLabel';

/**
 * Where the request in progress came from, for the audit log
 * (adv-audit-logs): the country the edge reports (API_COUNTRY_HEADER,
 * Cloudflare's cf-ipcountry by default) and a device label. Kept in an
 * AsyncLocalStorage so every recordActivity() made while answering the
 * request carries it without each controller passing `req` along. The IP
 * address itself is never kept, as for Recent sign-ins.
 */

export interface RequestOrigin { country: string | null; device: string }

const store = new AsyncLocalStorage<RequestOrigin>();

export const originOf = (req: Pick<Request, 'headers'>): RequestOrigin => ({
  country: countryOf(req.headers[env.API_COUNTRY_HEADER]),
  device: deviceLabel(req.headers['user-agent']),
});

export function requestOrigin(req: Request, _res: Response, next: NextFunction): void {
  store.run(originOf(req), () => next());
}

/** The origin of the request in progress, or undefined outside one (a queue job, a timed sweep). */
export const currentOrigin = (): RequestOrigin | undefined => store.getStore();
