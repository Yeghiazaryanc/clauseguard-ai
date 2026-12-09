import pino, { type Logger } from 'pino';

const VALID_LOG_LEVELS = new Set([
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
]);

function resolveLogLevel(): string {
  const raw = process.env.LOG_LEVEL?.trim().toLowerCase();
  if (raw && VALID_LOG_LEVELS.has(raw)) {
    return raw;
  }
  return 'info';
}

export const logger: Logger = pino({
  level: resolveLogLevel(),
  base: {
    app: 'clauseguard-ai',
  },
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'password',
      'passwordHash',
      'token',
      'tokenHash',
      'apiKey',
      'secret',
      'secretKey',
      '*.password',
      '*.passwordHash',
      '*.token',
      '*.tokenHash',
      '*.apiKey',
      '*.secret',
      '*.secretKey',
    ],
    censor: '[Redacted]',
  },
});

export interface LogContext {
  correlationId?: string;
  tenantId?: string;
  userId?: string;
  jobId?: string;
  service?: string;
}

export function createChildLogger(context: LogContext): Logger {
  const bindings: Record<string, string> = {};

  if (context.correlationId !== undefined) {
    bindings.correlationId = context.correlationId;
  }
  if (context.tenantId !== undefined) {
    bindings.tenantId = context.tenantId;
  }
  if (context.userId !== undefined) {
    bindings.userId = context.userId;
  }
  if (context.jobId !== undefined) {
    bindings.jobId = context.jobId;
  }
  if (context.service !== undefined) {
    bindings.service = context.service;
  }

  return logger.child(bindings);
}