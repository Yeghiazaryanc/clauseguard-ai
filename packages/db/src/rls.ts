import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { ValidationError } from '@clauseguard/shared';
import { getDb, type DbTransaction } from './client';

const TenantIdSchema = z.string().uuid('Invalid organizationId for tenant context');

export interface WithTenantOptions {
  enableIterativeVectorScan?: boolean;
}

export async function withTenant<T>(
  organizationId: string,
  callback: (tx: DbTransaction) => Promise<T>,
  options?: WithTenantOptions,
): Promise<T> {
  const parsed = TenantIdSchema.safeParse(organizationId);
  if (!parsed.success) {
    throw new ValidationError('Invalid tenant organization ID', {
      organizationId,
    });
  }

  const tenantId = parsed.data;
  const db = getDb();

  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`,
    );

    if (options?.enableIterativeVectorScan === true) {
      await tx.execute(sql`SET LOCAL hnsw.iterative_scan = 'relaxed_order'`);
    }

    return callback(tx);
  });
}