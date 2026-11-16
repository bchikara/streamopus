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

interface MongooseValidationError {
  errors: Record<string, { message: string }>;
}

interface DuplicateKeyError {
  keyValue: Record<string, unknown>;
}

interface HttpError {
  message?: string;
  stack?: string;
  statusCode?: number;
  name?: string;
  code?: number;
}

function handleValidationError(err: MongooseValidationError): ValidationError[] {
  return Object.keys(err.errors).map((key) => ({
    field: key,
    message: err.errors[key].message,
  }));
}

function handleDuplicateKeyError(err: DuplicateKeyError): ValidationError[] {
  const field = Object.keys(err.keyValue)[0];
  return [{ field, message: `${field.charAt(0).toUpperCase() + field.slice(1)} already exists` }];
}

export const errorHandler = (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
  const error = err as HttpError;
  logger.error('Unhandled error', { path: req.originalUrl, error: error.message, stack: error.stack });

  let statusCode: number = error.statusCode || 500;
  let message: string = error.message || 'Internal server error';
  let errors: ValidationError[] | undefined;

  if (error.name === 'ValidationError') {
    statusCode = 400;
    message = 'Validation failed';
    errors = handleValidationError(err as MongooseValidationError);
  } else if (error.code === 11000) {
    statusCode = 400;
    message = 'Duplicate field value';
    errors = handleDuplicateKeyError(err as DuplicateKeyError);
  } else if (error.name === 'CastError') {
    statusCode = 400;
    message = 'Invalid ID format';
  } else if (error.name === 'JsonWebTokenError') {
    statusCode = 401;
    message = 'Invalid token';
  } else if (error.name === 'TokenExpiredError') {
    statusCode = 401;
    message = 'Token expired';
  }

  // Unexpected failures carry internal detail (driver errors, host names): logged above, never sent in production.
  if (statusCode >= 500 && process.env.NODE_ENV === 'production') message = 'Something went wrong on our side. Try again.';

  const response: ApiResponse & { stack?: string } = { success: false, message, errors };

  if (process.env.NODE_ENV !== 'production') {
    response.stack = error.stack;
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
