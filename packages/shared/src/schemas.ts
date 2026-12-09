import { z } from 'zod';

export const EMBEDDING_DIMENSIONS = 768 as const;

export const OrgPlanSchema = z.enum(['FREE', 'PRO']);
export type OrgPlan = z.infer<typeof OrgPlanSchema>;

export const OrgRoleSchema = z.enum(['OWNER', 'ADMIN', 'MEMBER', 'VIEWER']);
export type OrgRole = z.infer<typeof OrgRoleSchema>;

export const ROLE_HIERARCHY: Record<OrgRole, number> = {
  VIEWER: 1,
  MEMBER: 2,
  ADMIN: 3,
  OWNER: 4,
};

export function hasMinimumRole(actual: OrgRole, required: OrgRole): boolean {
  return ROLE_HIERARCHY[actual] >= ROLE_HIERARCHY[required];
}

export const DocumentStatusSchema = z.enum([
  'PENDING_UPLOAD',
  'QUEUED',
  'PROCESSING',
  'READY',
  'FAILED',
]);
export type DocumentStatus = z.infer<typeof DocumentStatusSchema>;

export const RiskLevelSchema = z.enum(['LOW', 'MEDIUM', 'HIGH']);
export type RiskLevel = z.infer<typeof RiskLevelSchema>;

export const ChatRoleSchema = z.enum(['user', 'assistant']);
export type ChatRole = z.infer<typeof ChatRoleSchema>;

export const PLAN_LIMITS = {
  FREE: {
    docQuotaLimit: 3,
    queryQuotaLimit: 20,
    maxFileSizeBytes: 10 * 1024 * 1024,
    maxPages: 50,
  },
  PRO: {
    docQuotaLimit: 100,
    queryQuotaLimit: 1000,
    maxFileSizeBytes: 10 * 1024 * 1024,
    maxPages: 200,
  },
  DEMO_USER: {
    maxUploadsPerUser: 2,
    maxFileSizeBytes: 2 * 1024 * 1024,
    maxPages: 5,
    chatRateLimitPerHour: 10,
  },
} as const;

export const RedFlagSchema = z.object({
  title: z.string().min(1),
  severity: RiskLevelSchema,
  clauseReference: z.string().nullable(),
  pageNumber: z.number().int().min(1),
  quote: z.string().min(1),
  explanation: z.string().min(1),
});
export type RedFlag = z.infer<typeof RedFlagSchema>;

export const KeyDateSchema = z.object({
  label: z.string().min(1),
  date: z.string().min(1),
  pageNumber: z.number().int().min(1),
});
export type KeyDate = z.infer<typeof KeyDateSchema>;

export const ContractExtractionResultSchema = z.object({
  summary: z.string().min(1),
  riskScore: z.number().int().min(0).max(100),
  riskLevel: RiskLevelSchema,
  redFlags: z.array(RedFlagSchema),
  keyDates: z.array(KeyDateSchema),
  parties: z.array(z.string().min(1)),
  paymentTerms: z.string().nullable(),
});
export type ContractExtractionResult = z.infer<
  typeof ContractExtractionResultSchema
>;

export const CitationSchema = z.object({
  documentId: z.string().uuid(),
  documentTitle: z.string().min(1),
  chunkId: z.string().uuid(),
  pageNumber: z.number().int().min(1),
  excerpt: z.string().min(1),
});
export type Citation = z.infer<typeof CitationSchema>;

export const QUEUE_NAMES = {
  DOCUMENT_INGEST: 'document-ingest',
  DEMO_CLEANUP: 'demo-cleanup',
} as const;

export const DocumentIngestJobSchema = z.object({
  documentId: z.string().uuid(),
  organizationId: z.string().uuid(),
  correlationId: z.string().min(1),
});
export type DocumentIngestJob = z.infer<typeof DocumentIngestJobSchema>;

export const DemoCleanupJobSchema = z.object({
  triggeredAt: z.string().datetime(),
  correlationId: z.string().min(1),
});
export type DemoCleanupJob = z.infer<typeof DemoCleanupJobSchema>;