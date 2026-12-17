import type { NextFunction, Request, Response } from 'express';
import type { IncomingMessage } from 'node:http';
import { logger } from '../utils/logger';
import { customPathAllowed, hostOfHeader } from '../utils/customDomainRules';
import { customDomainsOn, customHostOf, resolveHost, type HostMatch } from '../services/customDomains/resolve';

/**
 * Requests that arrive on a workspace's custom domain (adv-cdn-custom).
 * Mounted first, before CORS, cookies and every route (server.ts). On Cue's
 * own hosts it does nothing. On any other host, once custom domains are on:
 *   - an unknown, pending or removed host is refused (421, nothing served);
 *   - a verified one reaches only the public pages' own calls
 *     (utils/customDomainRules.ts customPathAllowed), with the Cookie and
 *     Authorization headers dropped so no sign-in can ever act there, and
 *     every Set-Cookie dropped so no cookie is ever set on it;
 *   - the match is kept on `res.locals.customHost` so public views show only
 *     that workspace's documents (services/customDomains/resolve.ts hostServes).
 * The Host header is only ever looked up, never copied into a link, email
 * or redirect.
 */

export const customHostMatch = (res: Response): HostMatch | null => (res.locals?.customHost as HostMatch | undefined) ?? null;

function noCookies(res: Response): void {
  const set = res.setHeader.bind(res);
  res.setHeader = ((name: string, value: number | string | readonly string[]) => (name.toLowerCase() === 'set-cookie' ? res : set(name, value))) as Response['setHeader'];
}

export async function customHostGate(req: Request, res: Response, next: NextFunction): Promise<void> {
  const parsed = hostOfHeader(req.headers.host);
  // A Host that is not a hostname at all is never taken for one of Cue's own once custom domains are on.
  if (customDomainsOn() && req.headers.host && !parsed) { res.status(400).json({ success: false, message: 'Bad host.' }); return; }
  const host = customHostOf(parsed);
  if (!host) return next();
  let match: HostMatch | null;
  try { match = await resolveHost(host); } catch (e) {
    logger.error('Custom domain lookup failed', e as Error);
    res.status(503).json({ success: false, message: 'Try again in a moment.' });
    return;
  }
  if (!match) { res.status(421).json({ success: false, code: 'unknown-host', message: 'This domain is not set up on Cue.' }); return; }
  delete req.headers.cookie;
  delete req.headers.authorization;
  noCookies(res);
  res.setHeader('Cache-Control', 'no-store');
  if (!customPathAllowed(req.path, req.method)) { res.status(404).json({ success: false, message: 'Not found' }); return; }
  res.locals.customHost = match;
  next();
}

/**
 * The socket server's side (services/socketService.ts): a connection on a
 * custom host is allowed only from that same verified host's pages, carries
 * no cookie, and may only be a watch page (checked in its auth step).
 */
export async function socketHostAllowed(req: IncomingMessage): Promise<'own' | 'custom' | 'refused'> {
  const host = customHostOf(hostOfHeader(req.headers.host));
  if (!host) return 'own';
  const match = await resolveHost(host).catch(() => null);
  if (!match) return 'refused';
  if (req.headers.origin && req.headers.origin !== `https://${match.host}`) return 'refused';
  delete req.headers.cookie;
  return 'custom';
}

export const socketOnCustomHost = (req: IncomingMessage): boolean => Boolean(customHostOf(hostOfHeader(req.headers.host)));
