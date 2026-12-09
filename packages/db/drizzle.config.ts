import { defineConfig } from 'drizzle-kit';
import { getMigrationDatabaseUrl } from '@clauseguard/shared/env';

export default defineConfig({
  schema: './src/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: getMigrationDatabaseUrl(),
  },
  verbose: true,
  strict: true,
});