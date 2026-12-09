import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { createChildLogger } from '@clauseguard/shared/logger';
import { createMigrationClient } from './client';

const TENANT_RLS_TABLES = [
  'documents',
  'document_chunks',
  'contract_extractions',
  'chat_messages',
] as const;

export async function runMigrations(): Promise<void> {
  const log = createChildLogger({ service: 'db-migrate' });
  const { sqlClient, db } = createMigrationClient();

  try {
    log.info('Ensuring pgvector extension is enabled');
    await db.execute(sql`CREATE EXTENSION IF NOT EXISTS vector`);

    const currentDir = dirname(fileURLToPath(import.meta.url));
    const migrationsFolder = resolve(currentDir, '../drizzle');

    log.info({ migrationsFolder }, 'Running Drizzle SQL migrations');
    await migrate(db, { migrationsFolder });

    log.info(
      'Applying runtime grants and PostgreSQL Row-Level Security policies',
    );
    await db.transaction(async (tx) => {
      const roleRows = await tx.execute<{ exists: boolean }>(
        sql`SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') AS "exists"`,
      );

      if (!roleRows[0]?.exists) {
        throw new Error(
          'PostgreSQL role "app_user" does not exist. Create it with NOSUPERUSER NOBYPASSRLS before running migrations.',
        );
      }

      await tx.execute(sql`GRANT USAGE ON SCHEMA public TO app_user`);
      await tx.execute(
        sql`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user`,
      );
      await tx.execute(
        sql`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user`,
      );

      for (const tableName of TENANT_RLS_TABLES) {
        const qualifiedTable = sql.raw(`"public"."${tableName}"`);
        await tx.execute(
          sql`ALTER TABLE ${qualifiedTable} ENABLE ROW LEVEL SECURITY`,
        );
        await tx.execute(
          sql`ALTER TABLE ${qualifiedTable} FORCE ROW LEVEL SECURITY`,
        );
        await tx.execute(
          sql`DROP POLICY IF EXISTS tenant_isolation_policy ON ${qualifiedTable}`,
        );
        await tx.execute(sql`
          CREATE POLICY tenant_isolation_policy ON ${qualifiedTable}
          FOR ALL
          USING (organization_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
          WITH CHECK (organization_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
        `);
      }
    });

    log.info(
      'Database migrations, grants, and RLS policies applied successfully',
    );
  } finally {
    await sqlClient.end({ timeout: 5 });
  }
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  runMigrations().catch((err: unknown) => {
    const log = createChildLogger({ service: 'db-migrate' });
    log.error({ err }, 'Database migration failed');
    process.exitCode = 1;
  });
}