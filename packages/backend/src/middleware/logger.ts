import pino from 'pino';
import { env } from '../config/env';

const redactPaths = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.body.password',
  'req.body.otp',
  'req.headers["x-pi-proxy"]',
  'req.body.newPassword',
  'req.body.secret',
  'req.body.token',
  'req.body.apiKey',
  'req.body.accessToken',
  'req.body.refreshToken',
  'req.body.creditCard',
  'req.body.cvv',
  'req.body.ssn',
  'req.body.nationalId',
  'res.headers["set-cookie"]',
];

const isDevelopment = env.NODE_ENV === 'development';

const loggerOptions: pino.LoggerOptions = {
  level: env.LOG_LEVEL,
  redact: {
    paths: redactPaths,
    censor: '[REDACTED]',
  },
  base: {
    service: 'property-insiders-api',
  },
};

if (isDevelopment) {
  loggerOptions.transport = {
    target: 'pino-pretty',
    options: {
      colorize: true,
      translateTime: 'HH:MM:ss Z',
      ignore: 'pid,hostname',
    },
  };
}

const logger = pino(loggerOptions);

export function createChildLogger(bindings: Record<string, unknown>): pino.Logger {
  return logger.child(bindings);
}

export { logger };
