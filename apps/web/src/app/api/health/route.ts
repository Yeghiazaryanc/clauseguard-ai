import { NextResponse } from 'next/server';
import { getDb, sql } from '@clauseguard/db';
import * as infra from '@clauseguard/infra';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const HEALTH_CHECK_TIMEOUT_MS = 2_500;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('Health check timed out'));
    }, timeoutMs);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function checkPostgres(): Promise<'ok' | 'error'> {
  try {
    const db = getDb();
    await withTimeout(db.execute(sql`SELECT 1`), HEALTH_CHECK_TIMEOUT_MS);
    return 'ok';
  } catch {
    return 'error';
  }
}

async function checkRedis(): Promise<'ok' | 'error'> {
  try {
    const infraRecord = infra as Record<string, unknown>;
    const getRedis =
      typeof infraRecord.getRedisClient === 'function'
        ? (infraRecord.getRedisClient as () => { ping: () => Promise<string> })
        : typeof infraRecord.getRedis === 'function'
          ? (infraRecord.getRedis as () => { ping: () => Promise<string> })
          : null;

    if (!getRedis) {
      return 'error';
    }

    const client = getRedis();
    const pong = await withTimeout(client.ping(), HEALTH_CHECK_TIMEOUT_MS);
    return pong === 'PONG' ? 'ok' : 'error';
  } catch {
    return 'error';
  }
}

export async function GET() {
  const [dbStatus, redisStatus] = await Promise.all([
    checkPostgres(),
    checkRedis(),
  ]);

  const healthy = dbStatus === 'ok' && redisStatus === 'ok';

  return NextResponse.json(
    {
      status: healthy ? 'ok' : 'degraded',
      checks: {
        db: dbStatus,
        redis: redisStatus,
      },
      timestamp: new Date().toISOString(),
    },
    {
      status: healthy ? 200 : 503,
      headers: {
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    },
  );
}
