import { randomUUID } from 'node:crypto';
import { RateLimitError, ValidationError } from '@clauseguard/shared';
import { getRedisClient } from './redis';

const SLIDING_WINDOW_LUA_SCRIPT = `
local key = KEYS[1]
local nowMs = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, '-inf', nowMs - windowMs)
local count = redis.call('ZCARD', key)

if count >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retryAfterMs = windowMs
  if oldest[2] then
    retryAfterMs = math.max(1, (tonumber(oldest[2]) + windowMs) - nowMs)
  end
  return { 0, count, retryAfterMs }
end

redis.call('ZADD', key, nowMs, member)
redis.call('PEXPIRE', key, windowMs)
return { 1, count + 1, 0 }
`;

export interface RateLimitParams {
  key: string;
  limit: number;
  windowSeconds: number;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
}

export async function checkRateLimit(
  params: RateLimitParams,
): Promise<RateLimitResult> {
  const { key, limit, windowSeconds } = params;

  if (key.trim().length === 0) {
    throw new ValidationError('Rate limit key must not be empty');
  }
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new ValidationError('Rate limit must be a positive integer');
  }
  if (!Number.isInteger(windowSeconds) || windowSeconds <= 0) {
    throw new ValidationError('windowSeconds must be a positive integer');
  }

  const redis = getRedisClient();
  const redisKey = `rl:${key}`;
  const nowMs = Date.now();
  const windowMs = windowSeconds * 1000;
  const member = `${nowMs}-${randomUUID()}`;

  const rawResult = (await redis.eval(
    SLIDING_WINDOW_LUA_SCRIPT,
    1,
    redisKey,
    String(nowMs),
    String(windowMs),
    String(limit),
    member,
  )) as [number, number, number];

  const allowedFlag = Number(rawResult[0] ?? 0);
  const currentCount = Number(rawResult[1] ?? limit);
  const retryAfterMs = Number(rawResult[2] ?? 0);

  const allowed = allowedFlag === 1;
  const remaining = Math.max(0, limit - currentCount);
  const retryAfterSeconds = allowed
    ? 0
    : Math.max(1, Math.ceil(retryAfterMs / 1000));

  return {
    allowed,
    limit,
    remaining,
    retryAfterSeconds,
  };
}

export async function enforceRateLimit(
  params: RateLimitParams,
): Promise<RateLimitResult> {
  const result = await checkRateLimit(params);

  if (!result.allowed) {
    throw new RateLimitError(
      'Too many requests. Please try again later.',
      result.retryAfterSeconds,
      {
        limit: result.limit,
        remaining: result.remaining,
      },
    );
  }

  return result;
}