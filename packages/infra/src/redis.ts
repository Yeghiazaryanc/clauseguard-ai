import Redis, { type RedisOptions } from 'ioredis';
import { getEnv } from '@clauseguard/shared/env';
import { createChildLogger } from '@clauseguard/shared/logger';

interface GlobalRedisCache {
  appClient?: Redis;
  bullmqConnection?: Redis;
}

const globalForRedis = globalThis as unknown as {
  __clauseguardRedis?: GlobalRedisCache;
};

function attachErrorLogger(client: Redis, role: string): void {
  const log = createChildLogger({ service: `redis:${role}` });
  client.on('error', (err: Error) => {
    log.error({ err }, 'Redis client error');
  });
}

function createRedisInstance(role: string, options: RedisOptions): Redis {
  const env = getEnv();
  const client = new Redis(env.REDIS_URL, options);
  attachErrorLogger(client, role);
  return client;
}

export function getRedisClient(): Redis {
  globalForRedis.__clauseguardRedis ??= {};

  if (globalForRedis.__clauseguardRedis.appClient) {
    return globalForRedis.__clauseguardRedis.appClient;
  }

  const client = createRedisInstance('app', {
    maxRetriesPerRequest: 2,
    commandTimeout: 3000,
    enableReadyCheck: true,
    lazyConnect: true,
  });

  globalForRedis.__clauseguardRedis.appClient = client;
  return client;
}

export function getBullMQConnection(): Redis {
  globalForRedis.__clauseguardRedis ??= {};

  if (globalForRedis.__clauseguardRedis.bullmqConnection) {
    return globalForRedis.__clauseguardRedis.bullmqConnection;
  }

  const client = createRedisInstance('bullmq-producer', {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    lazyConnect: true,
  });

  globalForRedis.__clauseguardRedis.bullmqConnection = client;
  return client;
}

export function createBullMQWorkerConnection(): Redis {
  return createRedisInstance('bullmq-worker', {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });
}

async function closeSingleRedisClient(client: Redis | undefined): Promise<void> {
  if (!client) {
    return;
  }

  if (client.status === 'wait' || client.status === 'end') {
    client.disconnect();
    return;
  }

  try {
    await client.quit();
  } catch {
    client.disconnect();
  }
}

export async function closeRedisClients(): Promise<void> {
  const cache = globalForRedis.__clauseguardRedis;
  if (!cache) {
    return;
  }

  await Promise.all([
    closeSingleRedisClient(cache.appClient),
    closeSingleRedisClient(cache.bullmqConnection),
  ]);

  delete globalForRedis.__clauseguardRedis;
}