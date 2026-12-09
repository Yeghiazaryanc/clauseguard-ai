import postgres, { type Sql } from 'postgres';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { getEnv, getMigrationDatabaseUrl } from '@clauseguard/shared/env';
import * as schema from './schema';

export type Database = PostgresJsDatabase<typeof schema>;
export type DbTransaction = Parameters<
  Parameters<Database['transaction']>[0]
>[0];

interface GlobalDbCache {
  sqlClient?: Sql;
  db?: Database;
}

const globalForDb = globalThis as unknown as {
  __clauseguardDb?: GlobalDbCache;
};

export function getDb(): Database {
  const env = getEnv();

  if (env.NODE_ENV !== 'production' && globalForDb.__clauseguardDb?.db) {
    return globalForDb.__clauseguardDb.db;
  }

  if (globalForDb.__clauseguardDb?.db) {
    return globalForDb.__clauseguardDb.db;
  }

  const sqlClient = postgres(env.DATABASE_URL, {
    max: 10,
    idle_timeout: 20,
    prepare: false,
  });

  const db = drizzle(sqlClient, { schema });

  globalForDb.__clauseguardDb = {
    sqlClient,
    db,
  };

  return db;
}

export async function closeDb(): Promise<void> {
  const cached = globalForDb.__clauseguardDb;
  if (cached?.sqlClient) {
    await cached.sqlClient.end({ timeout: 5 });
    delete globalForDb.__clauseguardDb;
  }
}

export function createMigrationClient(): {
  sqlClient: Sql;
  db: Database;
} {
  const migrationUrl = getMigrationDatabaseUrl();
  const sqlClient = postgres(migrationUrl, {
    max: 1,
    prepare: false,
  });

  const db = drizzle(sqlClient, { schema });
  return { sqlClient, db };
}