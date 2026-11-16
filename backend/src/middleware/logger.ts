import { Request, Response, NextFunction } from 'express';
import { logger } from '../utils/logger';

export const requestLogger = (req: Request, res: Response, next: NextFunction): void => {
  const start = Date.now();

  res.on('finish', () => {
    logger.debug(`${req.method} ${req.path} ${res.statusCode} ${Date.now() - start}ms`, {
      query: Object.keys(req.query).length > 0 ? req.query : undefined,
      ip: req.ip || req.socket.remoteAddress,
    });
  });

  next();
};

export const requestId = (req: Request, res: Response, next: NextFunction): void => {
  const id = Math.random().toString(36).substring(2, 15);
  req.headers['x-request-id'] = id;
  res.setHeader('X-Request-ID', id);
  next();
};

/**
 * API responses: never framed, never sniffed, no referrer leaked, HTTPS
 * pinned in production. JSON answers get a no-content policy; the admin queue
 * board and the GraphQL explorer serve pages with their own scripts and keep
 * theirs. X-XSS-Protection is switched off (the old browser filter itself
 * caused leaks; CSP replaces it).
 */
export const securityHeaders = (req: Request, res: Response, next: NextFunction): void => {
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-XSS-Protection', '0');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  if (process.env.NODE_ENV === 'production') res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (!req.path.startsWith('/admin') && !req.path.startsWith('/graphql')) res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  res.removeHeader('X-Powered-By');
  next();
};

export const rateLimitLogger = (req: Request, _res: Response, next: NextFunction): void => {
  logger.warn('Rate limit exceeded', { ip: req.ip || req.socket.remoteAddress, path: req.path });
  next();
};
