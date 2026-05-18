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

export const securityHeaders = (_req: Request, res: Response, next: NextFunction): void => {
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.removeHeader('X-Powered-By');
  next();
};

export const rateLimitLogger = (req: Request, _res: Response, next: NextFunction): void => {
  logger.warn('Rate limit exceeded', { ip: req.ip || req.socket.remoteAddress, path: req.path });
  next();
};
