import { sql, type SQL } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
} from 'drizzle-orm/pg-core';
import {
  EMBEDDING_DIMENSIONS,
  type Citation,
  type KeyDate,
  type RedFlag,
} from '@clauseguard/shared';

const tsvector = customType<{ data: string }>({
  dataType() {
    return 'tsvector';
  },
});

export const orgPlanEnum = pgEnum('org_plan', ['FREE', 'PRO']);
export const orgRoleEnum = pgEnum('org_role', [
  'OWNER',
  'ADMIN',
  'MEMBER',
  'VIEWER',
]);
export const documentStatusEnum = pgEnum('document_status', [
  'PENDING_UPLOAD',
  'QUEUED',
  'PROCESSING',
  'READY',
  'FAILED',
]);
export const riskLevelEnum = pgEnum('risk_level', ['LOW', 'MEDIUM', 'HIGH']);
export const chatRoleEnum = pgEnum('chat_role', ['user', 'assistant']);

// ============================================================================
// Bootstrap / Non-RLS Tables (Strictly scoped in service/repository layer)
// ============================================================================

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: text('email').notNull().unique(),
    passwordHash: text('password_hash').notNull(),
    name: text('name').notNull(),
    isDemoUser: boolean('is_demo_user').notNull().default(false),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('users_demo_expires_idx').on(table.isDemoUser, table.expiresAt),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('sessions_user_id_idx').on(table.userId),
    index('sessions_expires_at_idx').on(table.expiresAt),
  ],
);

export const organizations = pgTable(
  'organizations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull().unique(),
    plan: orgPlanEnum('plan').notNull().default('FREE'),
    stripeCustomerId: text('stripe_customer_id').unique(),
    stripeSubscriptionId: text('stripe_subscription_id').unique(),
    currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
    docQuotaLimit: integer('doc_quota_limit').notNull().default(3),
    docQuotaUsed: integer('doc_quota_used').notNull().default(0),
    queryQuotaLimit: integer('query_quota_limit').notNull().default(20),
    queryQuotaUsed: integer('query_quota_used').notNull().default(0),
    isDemo: boolean('is_demo').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      'organizations_doc_quota_used_non_negative',
      sql`${table.docQuotaUsed} >= 0`,
    ),
    check(
      'organizations_query_quota_used_non_negative',
      sql`${table.queryQuotaUsed} >= 0`,
    ),
  ],
);

export const memberships = pgTable(
  'memberships',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    role: orgRoleEnum('role').notNull().default('MEMBER'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex('memberships_user_org_unique_idx').on(
      table.userId,
      table.organizationId,
    ),
  ],
);

export const processedWebhookEvents = pgTable('processed_webhook_events', {
  stripeEventId: text('stripe_event_id').primaryKey(),
  eventType: text('event_type').notNull(),
  processedAt: timestamp('processed_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// ============================================================================
// Tenant-Scoped Tables (PostgreSQL RLS ENABLED & FORCED)
// ============================================================================

export const documents = pgTable(
  'documents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    uploadedBy: uuid('uploaded_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    title: text('title').notNull(),
    s3Key: text('s3_key').notNull().unique(),
    fileSizeBytes: integer('file_size_bytes').notNull(),
    pageCount: integer('page_count'),
    status: documentStatusEnum('status').notNull().default('PENDING_UPLOAD'),
    riskScore: integer('risk_score'),
    riskLevel: riskLevelEnum('risk_level'),
    embeddingModel: text('embedding_model'),
    isSeeded: boolean('is_seeded').notNull().default(false),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('documents_org_created_idx').on(
      table.organizationId,
      table.createdAt,
    ),
    index('documents_org_status_idx').on(table.organizationId, table.status),
  ],
);

export const documentChunks = pgTable(
  'document_chunks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    pageNumber: integer('page_number').notNull(),
    chunkIndex: integer('chunk_index').notNull(),
    content: text('content').notNull(),
    embedding: vector('embedding', { dimensions: EMBEDDING_DIMENSIONS }),
    fts: tsvector('fts').generatedAlwaysAs(
      (): SQL => sql`to_tsvector('english', "content")`,
    ),
  },
  (table) => [
    uniqueIndex('document_chunks_doc_chunk_unique_idx').on(
      table.documentId,
      table.chunkIndex,
    ),
    index('document_chunks_embedding_hnsw_idx').using(
      'hnsw',
      table.embedding.op('vector_cosine_ops'),
    ),
    index('document_chunks_fts_gin_idx').using('gin', table.fts),
    index('document_chunks_org_doc_idx').on(
      table.organizationId,
      table.documentId,
    ),
  ],
);
export const contractExtractions = pgTable(
  'contract_extractions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    documentId: uuid('document_id')
      .notNull()
      .unique()
      .references(() => documents.id, { onDelete: 'cascade' }),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    summary: text('summary').notNull(),
    redFlags: jsonb('red_flags').$type<RedFlag[]>().notNull(),
    keyDates: jsonb('key_dates').$type<KeyDate[]>().notNull(),
    parties: jsonb('parties').$type<string[]>().notNull(),
    paymentTerms: text('payment_terms'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('contract_extractions_org_doc_idx').on(
      table.organizationId,
      table.documentId,
    ),
  ],
);

export const chatMessages = pgTable(
  'chat_messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    documentId: uuid('document_id').references(() => documents.id, {
      onDelete: 'cascade',
    }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: chatRoleEnum('role').notNull(),
    content: text('content').notNull(),
    citations: jsonb('citations').$type<Citation[]>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index('chat_messages_org_user_created_idx').on(
      table.organizationId,
      table.userId,
      table.createdAt,
    ),
    index('chat_messages_org_doc_created_idx').on(
      table.organizationId,
      table.documentId,
      table.createdAt,
    ),
  ],
);