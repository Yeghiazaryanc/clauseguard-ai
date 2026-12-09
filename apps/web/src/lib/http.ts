import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  ForbiddenError,
  RateLimitError,
  toAppError,
  ValidationError,
} from '@clauseguard/shared';
import { getEnv } from '@clauseguard/shared/env';
import { createChildLogger } from '@clauseguard/shared/logger';

const CORRELATION_ID_REGEX = /^[a-zA-Z0-9._-]{1,64}$/;

export function getCorrelationId(request: Request): string {
  const headerValue = request.headers.get('x-correlation-id')?.trim();
  if (headerValue && CORRELATION_ID_REGEX.test(headerValue)) {
    return headerValue;
  }
  return randomUUID();
}

export function getClientIp(request: Request): string {
  const forwardedFor = request.headers.get('x-forwarded-for');
  if (forwardedFor) {
    const firstIp = forwardedFor.split(',')[0]?.trim();
    if (firstIp && firstIp.length > 0) {
      return firstIp.slice(0, 64);
    }
  }

  const realIp = request.headers.get('x-real-ip')?.trim();
  if (realIp && realIp.length > 0) {
    return realIp.slice(0, 64);
  }

  return '127.0.0.1';
}

export function assertSameOrigin(request: Request): void {
  const allowedOrigin = new URL(getEnv().APP_URL).origin;
  const originHeader = request.headers.get('origin')?.trim();

  if (originHeader) {
    if (originHeader !== allowedOrigin) {
      throw new ForbiddenError('Invalid request origin');
    }
    return;
  }

  const refererHeader = request.headers.get('referer')?.trim();
  if (refererHeader) {
    try {
      const refererOrigin = new URL(refererHeader).origin;
      if (refererOrigin === allowedOrigin) {
        return;
      }
    } catch {
      throw new ForbiddenError('Invalid request origin');
    }
  }

  throw new ForbiddenError('Invalid request origin');
}

export async function parseJsonBody<TSchema extends z.ZodTypeAny>(
  request: Request,
  schema: TSchema,
): Promise<z.infer<TSchema>> {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    throw new ValidationError('Invalid JSON payload');
  }

  const parsed = schema.safeParse(rawBody);
  if (!parsed.success) {
    const flattened = parsed.error.flatten();
    throw new ValidationError('Validation failed', {
      formErrors: flattened.formErrors,
      fieldErrors: flattened.fieldErrors,
    });
  }

  return parsed.data;
}

export function jsonSuccess<T>(
  data: T,
  status = 200,
  headers?: HeadersInit,
): NextResponse {
  const responseHeaders = new Headers(headers);
  responseHeaders.set('Cache-Control', 'no-store');

  return NextResponse.json(data, {
    status,
    headers: responseHeaders,
  });
}

export interface RouteErrorContext {
  correlationId: string;
  route: string;
  tenantId?: string;
  userId?: string;
}

export function handleRouteError(
  err: unknown,
  context: RouteErrorContext,
): NextResponse {
  const appErr = toAppError(err);
  const log = createChildLogger({
    service: 'web-api',
    correlationId: context.correlationId,
    ...(context.tenantId !== undefined ? { tenantId: context.tenantId } : {}),
    ...(context.userId !== undefined ? { userId: context.userId } : {}),
  });

  if (appErr.statusCode >= 500 || !appErr.isOperational) {
    log.error(
      {
        err,
        route: context.route,
        code: appErr.code,
        statusCode: appErr.statusCode,
      },
      'Unhandled or internal error in API route',
    );
  } else {
    log.warn(
      {
        route: context.route,
        code: appErr.code,
        statusCode: appErr.statusCode,
        details: appErr.details,
      },
      appErr.message,
    );
  }

  const headers = new Headers();
  headers.set('Cache-Control', 'no-store');

  if (
    appErr instanceof RateLimitError &&
    appErr.retryAfterSeconds !== undefined &&
    appErr.retryAfterSeconds > 0
  ) {
    headers.set('Retry-After', String(appErr.retryAfterSeconds));
  }

  return NextResponse.json(
    {
      ...appErr.toJSON(),
      correlationId: context.correlationId,
    },
    {
      status: appErr.statusCode,
      headers,
    },
  );
}