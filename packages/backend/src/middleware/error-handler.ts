import type { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { logger } from './logger';
import { env } from '../config/env';

export class AppError extends Error {
  constructor(
    public readonly code: string,
    public override readonly message: string,
    public readonly statusCode: number = 500,
    public readonly details?: unknown,
    public readonly isOperational: boolean = true
  ) {
    super(message);
    Object.setPrototypeOf(this, AppError.prototype);
    this.name = 'AppError';
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: unknown) {
    super('VALIDATION_ERROR', message, 400, details);
    this.name = 'ValidationError';
  }
}

export class NotFoundError extends AppError {
  constructor(resource: string, id?: string) {
    super('NOT_FOUND', `${resource}${id ? ` with id ${id}` : ''} not found`, 404);
    this.name = 'NotFoundError';
  }
}

export class UnauthorizedError extends AppError {
  constructor(message: string = 'Unauthorized') {
    super('UNAUTHORIZED', message, 401);
    this.name = 'UnauthorizedError';
  }
}

export class ForbiddenError extends AppError {
  constructor(message: string = 'Forbidden') {
    super('FORBIDDEN', message, 403);
    this.name = 'ForbiddenError';
  }
}

export class ConflictError extends AppError {
  constructor(message: string) {
    super('CONFLICT', message, 409);
    this.name = 'ConflictError';
  }
}

export class InternalError extends AppError {
  constructor(message: string = 'Internal server error', details?: unknown) {
    super('INTERNAL_ERROR', message, 500, details, false);
    this.name = 'InternalError';
  }
}

export function errorHandler(err: Error, req: Request, res: Response, _next: NextFunction): void {
  const requestId = req.id;

  // Handle JSON parsing errors
  if (err instanceof SyntaxError && 'status' in err && err.status === 400 && 'body' in err) {
    const validationError = new ValidationError('Invalid JSON');
    logError(validationError, req);
    sendError(res, validationError, requestId);
    return;
  }

  if (err instanceof ZodError) {
    const validationError = new ValidationError('Request validation failed', err.flatten());
    logError(validationError, req);
    sendError(res, validationError, requestId);
    return;
  }

  if (err instanceof AppError) {
    logError(err, req);
    sendError(res, err, requestId);
    return;
  }

  const internalError = new InternalError('An unexpected error occurred', env['NODE_ENV'] === 'development' ? err.stack : undefined);
  logError(internalError, req);
  sendError(res, internalError, requestId);
}

function logError(err: AppError, req: Request): void {
  const logData = {
    requestId: req.id,
    method: req.method,
    url: req.path,
    code: err.code,
    message: err.message,
    statusCode: err.statusCode,
    isOperational: err.isOperational,
    stack: err.isOperational ? undefined : err.stack,
  };

  if (err.statusCode >= 500) {
    logger.error(logData, 'Request error');
  } else {
    logger.warn(logData, 'Request error');
  }
}

function sendError(res: Response, err: AppError, requestId: string): void {
  const response = {
    error: {
      code: err.code,
      message: err.message,
      details: err.details,
      requestId,
    },
  };

  res.status(err.statusCode).json(response);
}

export function notFoundHandler(req: Request, res: Response): void {
  const error = new NotFoundError('Route', req.originalUrl);
  res.status(404).json({
    error: {
      code: error.code,
      message: error.message,
      requestId: req.id,
    },
  });
}
