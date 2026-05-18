import { Request, Response, NextFunction } from 'express';
import { ApiResponse, ValidationError } from '../types';
import { logger } from '../utils/logger';

export class AppError extends Error {
  statusCode: number;
  isOperational: boolean;

  constructor(message: string, statusCode: number) {
    super(message);
    this.statusCode = statusCode;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

function handleValidationError(err: any): ValidationError[] {
  return Object.keys(err.errors).map((key) => ({
    field: key,
    message: err.errors[key].message,
  }));
}

function handleDuplicateKeyError(err: any): ValidationError[] {
  const field = Object.keys(err.keyValue)[0];
  return [{ field, message: `${field.charAt(0).toUpperCase() + field.slice(1)} already exists` }];
}

export const errorHandler = (err: any, req: Request, res: Response, _next: NextFunction): void => {
  logger.error('Unhandled error', { path: req.originalUrl, error: err.message, stack: err.stack });

  let statusCode: number = err.statusCode || 500;
  let message: string = err.message || 'Internal server error';
  let errors: ValidationError[] | undefined;

  if (err.name === 'ValidationError') {
    statusCode = 400;
    message = 'Validation failed';
    errors = handleValidationError(err);
  } else if (err.code === 11000) {
    statusCode = 400;
    message = 'Duplicate field value';
    errors = handleDuplicateKeyError(err);
  } else if (err.name === 'CastError') {
    statusCode = 400;
    message = 'Invalid ID format';
  } else if (err.name === 'JsonWebTokenError') {
    statusCode = 401;
    message = 'Invalid token';
  } else if (err.name === 'TokenExpiredError') {
    statusCode = 401;
    message = 'Token expired';
  }

  const response: ApiResponse & { stack?: string } = { success: false, message, errors };

  if (process.env.NODE_ENV !== 'production') {
    response.stack = err.stack;
  }

  res.status(statusCode).json(response);
};

export const notFound = (req: Request, res: Response, _next: NextFunction): void => {
  res.status(404).json({ success: false, message: `Route not found - ${req.originalUrl}` });
};

export const asyncHandler = (
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>
) => (req: Request, res: Response, next: NextFunction) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};
