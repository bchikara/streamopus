import type { NextFunction, Request, Response } from 'express';
import { bump } from '../services/monitoring/signals';

/** Counts every answer and every 5xx answer (signals `http-response`, `http-5xx`) for the 5xx rate alert. */
export function countResponses(_req: Request, res: Response, next: NextFunction): void {
  res.on('finish', () => {
    bump('http-response');
    if (res.statusCode >= 500) bump('http-5xx');
  });
  next();
}
