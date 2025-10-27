import { Request, Response, NextFunction } from 'express';

/**
 * Request logging middleware
 */
export const requestLogger = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  const start = Date.now();

  // Log request
  const requestInfo = {
    method: req.method,
    path: req.path,
    query: Object.keys(req.query).length > 0 ? req.query : undefined,
    ip: req.ip || req.socket.remoteAddress,
    userAgent: req.get('user-agent'),
    timestamp: new Date().toISOString(),
  };

  console.log(`→ ${req.method} ${req.path}`, requestInfo.query || '');

  // Log response
  res.on('finish', () => {
    const duration = Date.now() - start;
    const responseInfo = {
      statusCode: res.statusCode,
      duration: `${duration}ms`,
    };

    const statusEmoji = res.statusCode < 400 ? '✓' : '✗';
    const statusColor = res.statusCode < 400 ? '\x1b[32m' : '\x1b[31m'; // Green or Red
    const reset = '\x1b[0m';

    console.log(
      `← ${statusColor}${statusEmoji} ${res.statusCode}${reset} ${req.method} ${req.path} ${duration}ms`
    );
  });

  next();
};

/**
 * Request ID middleware - adds unique ID to each request
 */
export const requestId = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  const id = Math.random().toString(36).substring(2, 15);
  req.headers['x-request-id'] = id;
  res.setHeader('X-Request-ID', id);
  next();
};

/**
 * Security headers middleware
 */
export const securityHeaders = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  // Prevent clickjacking
  res.setHeader('X-Frame-Options', 'DENY');

  // Prevent MIME type sniffing
  res.setHeader('X-Content-Type-Options', 'nosniff');

  // Enable XSS protection
  res.setHeader('X-XSS-Protection', '1; mode=block');

  // Remove X-Powered-By header
  res.removeHeader('X-Powered-By');

  next();
};

/**
 * Rate limit logger
 */
export const rateLimitLogger = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  const ip = req.ip || req.socket.remoteAddress;
  console.warn(`⚠️  Rate limit exceeded for IP: ${ip} on ${req.path}`);
  next();
};
