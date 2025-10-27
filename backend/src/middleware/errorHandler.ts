import { Request, Response, NextFunction } from 'express';
import { ApiResponse, ValidationError } from '../types';

/**
 * Custom Error class with status code
 */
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

/**
 * Handle Mongoose validation errors
 */
const handleValidationError = (err: any): ValidationError[] => {
  const errors: ValidationError[] = [];

  Object.keys(err.errors).forEach((key) => {
    errors.push({
      field: key,
      message: err.errors[key].message,
    });
  });

  return errors;
};

/**
 * Handle Mongoose duplicate key errors
 */
const handleDuplicateKeyError = (err: any): ValidationError[] => {
  const field = Object.keys(err.keyValue)[0];
  return [
    {
      field,
      message: `${field.charAt(0).toUpperCase() + field.slice(1)} already exists`,
    },
  ];
};

/**
 * Global error handling middleware
 */
export const errorHandler = (
  err: any,
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  let error = { ...err };
  error.message = err.message;

  // Log error for debugging
  if (process.env.NODE_ENV !== 'production') {
    console.error('Error:', err);
  }

  let statusCode = error.statusCode || 500;
  let message = error.message || 'Internal server error';
  let errors: ValidationError[] | undefined;

  // Mongoose validation error
  if (err.name === 'ValidationError') {
    statusCode = 400;
    message = 'Validation failed';
    errors = handleValidationError(err);
  }

  // Mongoose duplicate key error
  if (err.code === 11000) {
    statusCode = 400;
    message = 'Duplicate field value';
    errors = handleDuplicateKeyError(err);
  }

  // Mongoose bad ObjectId
  if (err.name === 'CastError') {
    statusCode = 400;
    message = 'Invalid ID format';
  }

  // JWT errors
  if (err.name === 'JsonWebTokenError') {
    statusCode = 401;
    message = 'Invalid token';
  }

  if (err.name === 'TokenExpiredError') {
    statusCode = 401;
    message = 'Token expired';
  }

  const response: ApiResponse = {
    success: false,
    message,
    errors,
  };

  // Include stack trace in development
  if (process.env.NODE_ENV !== 'production') {
    (response as any).stack = err.stack;
  }

  res.status(statusCode).json(response);
};

/**
 * Handle 404 errors
 */
export const notFound = (req: Request, res: Response, next: NextFunction): void => {
  const response: ApiResponse = {
    success: false,
    message: `Route not found - ${req.originalUrl}`,
  };

  res.status(404).json(response);
};

/**
 * Async handler wrapper to catch errors in async functions
 */
export const asyncHandler = (
  fn: (req: Request, res: Response, next: NextFunction) => Promise<any>
) => {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
};
