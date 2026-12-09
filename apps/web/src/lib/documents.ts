import { randomUUID } from 'node:crypto';
import {
  and,
  contractExtractions,
  desc,
  documents,
  eq,
  getDb,
  lt,
  organizations,
  sql,
  users,
  withTenant,
} from '@clauseguard/db';
import {
  buildDocumentS3Key,
  createPresignedPdfUploadUrl,
  deletePdfObject,
  enqueueDocumentIngest,
  headPdfObject,
} from '@clauseguard/infra';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  PLAN_LIMITS,
  QuotaExceededError,
  ValidationError,
  type DocumentStatus,
  type KeyDate,
  type OrgPlan,
  type RedFlag,
  type RiskLevel,
} from '@clauseguard/shared';
import { createChildLogger } from '@clauseguard/shared/logger';
import type { SessionContext } from './auth';

const STALE_UPLOAD_ERROR_MESSAGE = 'Upload expired before confirmation';

export interface DocumentExtractionPreview {
  summary: string;
  redFlags: RedFlag[];
  keyDates: KeyDate[];
  parties: string[];
  paymentTerms: string | null;
}

export interface DocumentListItem {
  id: string;
  title: string;
  fileSizeBytes: number;
  pageCount: number | null;
  status: DocumentStatus;
  riskScore: number | null;
  riskLevel: RiskLevel | null;
  isSeeded: boolean;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
  extraction: DocumentExtractionPreview | null;
}

export interface WorkspaceQuotaSnapshot {
  plan: OrgPlan;
  docQuotaUsed: number;
  docQuotaLimit: number;
  queryQuotaUsed: number;
  queryQuotaLimit: number;
  maxFileSizeBytes: number;
  isDemoUser: boolean;
  demoUploadsUsed: number | null;
  demoUploadsLimit: number | null;
}

export interface OrganizationDocumentsResponse {
  documents: DocumentListItem[];
  quota: WorkspaceQuotaSnapshot;
}

interface SeedContractDefinition {
  keySuffix: string;
  title: string;
  fileSizeBytes: number;
  pageCount: number;
  riskScore: number;
  riskLevel: RiskLevel;
  extraction: DocumentExtractionPreview;
}

const DEMO_SEED_CONTRACTS: readonly SeedContractDefinition[] = [
  {
    keySuffix: 'seeded-enterprise-msa-2026',
    title: 'Enterprise Master Services Agreement (Apex Cloud Corp).pdf',
    fileSizeBytes: 428_512,
    pageCount: 12,
    riskScore: 78,
    riskLevel: 'HIGH',
    extraction: {
      summary:
        'Enterprise MSA governing cloud platform delivery with an aggressive 24-month auto-renewal clause, a 90-day written cancellation window, and uncapped indemnity carve-outs.',
      parties: [
        'Apex Cloud Corporation (Vendor)',
        'Northstar Holdings Inc. (Customer)',
      ],
      paymentTerms:
        'Net 30 days via ACH; 1.5% monthly late fee on overdue balances.',
      keyDates: [
        { label: 'Effective Date', date: '2026-01-15', pageNumber: 1 },
        { label: 'Initial Term Expiration', date: '2028-01-14', pageNumber: 4 },
        {
          label: 'Non-Renewal Notice Deadline',
          date: '2027-10-16',
          pageNumber: 4,
        },
      ],
      redFlags: [
        {
          title: 'Uncapped Indemnity Liability Carve-Out',
          severity: 'HIGH',
          clauseReference: 'Section 8.2',
          pageNumber: 4,
          quote:
            'Indemnification obligations under Section 9 shall be expressly excluded from the 12-month aggregate liability cap.',
          explanation:
            'Carving out indemnity from the general liability cap exposes Customer to unlimited financial liability for third-party claims.',
        },
        {
          title: '24-Month Auto-Renewal with 90-Day Lock-In',
          severity: 'HIGH',
          clauseReference: 'Section 8.1',
          pageNumber: 4,
          quote:
            'This Agreement automatically renews for successive 24-month terms unless written notice is delivered at least 90 days prior to expiration.',
          explanation:
            'Long renewal cycles paired with an early notice deadline increase the risk of unintended multi-year vendor lock-in.',
        },
        {
          title: 'Unilateral Price Uplift on Renewal',
          severity: 'MEDIUM',
          clauseReference: 'Section 5.4',
          pageNumber: 3,
          quote:
            'Vendor may increase subscription fees upon each renewal term by up to 12% without mutual written amendment.',
          explanation:
            'An automatic 12% cap exceeds standard CPI adjustments (3–5%).',
        },
      ],
    },
  },
  {
    keySuffix: 'seeded-saas-dpa-gdpr',
    title: 'SaaS Data Processing Addendum (GDPR & CCPA).pdf',
    fileSizeBytes: 312_940,
    pageCount: 8,
    riskScore: 46,
    riskLevel: 'MEDIUM',
    extraction: {
      summary:
        'Standard B2B Data Processing Addendum incorporating EU SCCs, with a 72-hour breach notification window and broad sub-processor objection terms.',
      parties: [
        'Veridian Analytics Ltd. (Processor)',
        'Northstar Holdings Inc. (Controller)',
      ],
      paymentTerms:
        'Included under Master Services Agreement; audit costs borne by Controller.',
      keyDates: [
        {
          label: 'Sub-Processor Notice Period',
          date: '15 days prior notice',
          pageNumber: 5,
        },
        {
          label: 'Post-Termination Data Deletion',
          date: '30 days after termination',
          pageNumber: 7,
        },
      ],
      redFlags: [
        {
          title: 'Short 15-Day Sub-Processor Objection Window',
          severity: 'MEDIUM',
          clauseReference: 'Section 4.3',
          pageNumber: 5,
          quote:
            'Controller must submit written objections to any new Sub-Processor within fifteen (15) calendar days of notice or waive objection rights.',
          explanation:
            'Enterprise security reviews typically require 30 days to assess newly onboarded sub-processors.',
        },
        {
          title: 'Audit Rights Limited to Annual SOC 2 Report',
          severity: 'LOW',
          clauseReference: 'Section 6.2',
          pageNumber: 6,
          quote:
            'On-site inspections are permitted only if Processor fails to deliver an annual SOC 2 Type II report.',
          explanation:
            'Restricts independent verification following a suspected security incident.',
        },
      ],
    },
  },
  {
    keySuffix: 'seeded-mutual-nda-standard',
    title: 'Mutual Non-Disclosure Agreement (Vendor Evaluation).pdf',
    fileSizeBytes: 184_320,
    pageCount: 4,
    riskScore: 18,
    riskLevel: 'LOW',
    extraction: {
      summary:
        'Balanced mutual confidentiality agreement protecting commercial and technical disclosures for a 3-year survival period under Delaware law.',
      parties: ['Meridian Logistics LLC', 'Northstar Holdings Inc.'],
      paymentTerms: null,
      keyDates: [
        {
          label: 'Disclosure Window',
          date: '2 years from execution',
          pageNumber: 2,
        },
        {
          label: 'Confidentiality Survival',
          date: '3 years post-termination',
          pageNumber: 3,
        },
      ],
      redFlags: [
        {
          title: 'Residual Knowledge Exception Omitted',
          severity: 'LOW',
          clauseReference: 'Section 3.1',
          pageNumber: 2,
          quote:
            'Receiving Party shall not retain or use any Confidential Information in any form following return or destruction.',
          explanation:
            'Standard low-risk clause; teams working on adjacent products may prefer clarifying unaided memory boundaries.',
        },
      ],
    },
  },
];

export function resolveMaxFileSizeBytes(ctx: SessionContext): number {
  if (ctx.user.isDemoUser) {
    return PLAN_LIMITS.DEMO_USER.maxFileSizeBytes;
  }
  return PLAN_LIMITS[ctx.organization.plan].maxFileSizeBytes;
}

export function sanitizeDocumentTitle(filename: string): string {
  const cleaned = filename
    .replace(/[/\\?%*:|"<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length === 0) {
    throw new ValidationError('Filename must not be empty');
  }

  return cleaned.slice(0, 180);
}

export function sanitizeReportFilename(documentTitle: string): string {
  const withoutExt = documentTitle.replace(/\.pdf$/i, '');
  const slug = withoutExt
    .replace(/[\r\n\t\0"'`\\/:*?<>|]/g, '')
    .replace(/[^\x20-\x7E]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);

  return `${slug || 'contract'}-risk-report.md`;
}

export async function ensureDemoSeeded(organizationId: string): Promise<void> {
  await withTenant(organizationId, async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext('clauseguard-demo-seed-' || ${organizationId}))`,
    );

    const existingSeeded = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(documents)
      .where(
        and(
          eq(documents.organizationId, organizationId),
          eq(documents.isSeeded, true),
        ),
      );

    if ((existingSeeded[0]?.total ?? 0) >= DEMO_SEED_CONTRACTS.length) {
      return;
    }

    for (const seed of DEMO_SEED_CONTRACTS) {
      const s3Key = `tenants/${organizationId}/documents/${seed.keySuffix}.pdf`;

      await tx
        .insert(documents)
        .values({
          organizationId,
          uploadedBy: null,
          title: seed.title,
          s3Key,
          fileSizeBytes: seed.fileSizeBytes,
          pageCount: seed.pageCount,
          status: 'READY',
          riskScore: seed.riskScore,
          riskLevel: seed.riskLevel,
          isSeeded: true,
        })
        .onConflictDoNothing({ target: documents.s3Key });

      const docRows = await tx
        .select({ id: documents.id })
        .from(documents)
        .where(
          and(
            eq(documents.organizationId, organizationId),
            eq(documents.s3Key, s3Key),
          ),
        )
        .limit(1);

      const seededDoc = docRows[0];
      if (!seededDoc) {
        continue;
      }

      await tx
        .insert(contractExtractions)
        .values({
          documentId: seededDoc.id,
          organizationId,
          summary: seed.extraction.summary,
          redFlags: seed.extraction.redFlags,
          keyDates: seed.extraction.keyDates,
          parties: seed.extraction.parties,
          paymentTerms: seed.extraction.paymentTerms,
        })
        .onConflictDoNothing({ target: contractExtractions.documentId });
    }
  });
}

export async function listOrganizationDocuments(
  ctx: SessionContext,
): Promise<OrganizationDocumentsResponse> {
  const db = getDb();

  const [orgRows, tenantData] = await Promise.all([
    db
      .select({
        plan: organizations.plan,
        docQuotaUsed: organizations.docQuotaUsed,
        docQuotaLimit: organizations.docQuotaLimit,
        queryQuotaUsed: organizations.queryQuotaUsed,
        queryQuotaLimit: organizations.queryQuotaLimit,
      })
      .from(organizations)
      .where(eq(organizations.id, ctx.organization.id))
      .limit(1),
    withTenant(ctx.organization.id, async (tx) => {
      const rows = await tx
        .select({
          id: documents.id,
          title: documents.title,
          fileSizeBytes: documents.fileSizeBytes,
          pageCount: documents.pageCount,
          status: documents.status,
          riskScore: documents.riskScore,
          riskLevel: documents.riskLevel,
          isSeeded: documents.isSeeded,
          errorMessage: documents.errorMessage,
          createdAt: documents.createdAt,
          updatedAt: documents.updatedAt,
          summary: contractExtractions.summary,
          redFlags: contractExtractions.redFlags,
          keyDates: contractExtractions.keyDates,
          parties: contractExtractions.parties,
          paymentTerms: contractExtractions.paymentTerms,
        })
        .from(documents)
        .leftJoin(
          contractExtractions,
          eq(contractExtractions.documentId, documents.id),
        )
        .orderBy(desc(documents.createdAt));

      let demoUploadsUsed: number | null = null;
      if (ctx.user.isDemoUser) {
        const countRows = await tx
          .select({ total: sql<number>`count(*)::int` })
          .from(documents)
          .where(
            and(
              eq(documents.organizationId, ctx.organization.id),
              eq(documents.uploadedBy, ctx.user.id),
              eq(documents.isSeeded, false),
            ),
          );
        demoUploadsUsed = countRows[0]?.total ?? 0;
      }

      return { rows, demoUploadsUsed };
    }),
  ]);

  const org = orgRows[0];
  if (!org) {
    throw new NotFoundError('Organization not found');
  }

  const items: DocumentListItem[] = tenantData.rows.map((row) => ({
    id: row.id,
    title: row.title,
    fileSizeBytes: row.fileSizeBytes,
    pageCount: row.pageCount,
    status: row.status,
    riskScore: row.riskScore,
    riskLevel: row.riskLevel,
    isSeeded: row.isSeeded,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    extraction:
      row.summary !== null
        ? {
            summary: row.summary,
            redFlags: row.redFlags ?? [],
            keyDates: row.keyDates ?? [],
            parties: row.parties ?? [],
            paymentTerms: row.paymentTerms,
          }
        : null,
  }));

  return {
    documents: items,
    quota: {
      plan: org.plan,
      docQuotaUsed: org.docQuotaUsed,
      docQuotaLimit: org.docQuotaLimit,
      queryQuotaUsed: org.queryQuotaUsed,
      queryQuotaLimit: org.queryQuotaLimit,
      maxFileSizeBytes: resolveMaxFileSizeBytes(ctx),
      isDemoUser: ctx.user.isDemoUser,
      demoUploadsUsed: tenantData.demoUploadsUsed,
      demoUploadsLimit: ctx.user.isDemoUser
        ? PLAN_LIMITS.DEMO_USER.maxUploadsPerUser
        : null,
    },
  };
}

export async function releasePendingDocumentAndQuota(
  organizationId: string,
  documentId: string,
): Promise<boolean> {
  return withTenant(organizationId, async (tx) => {
    const deleted = await tx
      .delete(documents)
      .where(
        and(
          eq(documents.id, documentId),
          eq(documents.organizationId, organizationId),
          eq(documents.status, 'PENDING_UPLOAD'),
        ),
      )
      .returning({ id: documents.id });

    if (deleted.length === 0) {
      return false;
    }

    await tx
      .update(organizations)
      .set({
        docQuotaUsed: sql`GREATEST(${organizations.docQuotaUsed} - 1, 0)`,
      })
      .where(eq(organizations.id, organizationId));

    return true;
  });
}

export interface PresignDocumentResult {
  documentId: string;
  uploadUrl: string;
  storageKey: string;
  expiresIn: number;
}

export async function reserveQuotaAndPresignUpload(params: {
  ctx: SessionContext;
  filename: string;
  mimeType: string;
  sizeBytes: number;
}): Promise<PresignDocumentResult> {
  const { ctx, filename, mimeType, sizeBytes } = params;

  if (mimeType !== 'application/pdf') {
    throw new ValidationError('Only application/pdf uploads are supported', {
      mimeType,
    });
  }

  const maxBytes = resolveMaxFileSizeBytes(ctx);
  if (!Number.isInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > maxBytes) {
    throw new ValidationError(
      `PDF file size must be between 1 byte and ${Math.round(maxBytes / (1024 * 1024))} MB`,
      { sizeBytes, maxBytes },
    );
  }

  const title = sanitizeDocumentTitle(filename);
  const documentId = randomUUID();
  const storageKey = buildDocumentS3Key(ctx.organization.id, documentId);

  await withTenant(ctx.organization.id, async (tx) => {
    if (ctx.user.isDemoUser) {
      await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, ctx.user.id))
        .for('update');

      const demoCountRows = await tx
        .select({ total: sql<number>`count(*)::int` })
        .from(documents)
        .where(
          and(
            eq(documents.organizationId, ctx.organization.id),
            eq(documents.uploadedBy, ctx.user.id),
            eq(documents.isSeeded, false),
          ),
        );

      const used = demoCountRows[0]?.total ?? 0;
      if (used >= PLAN_LIMITS.DEMO_USER.maxUploadsPerUser) {
        throw new QuotaExceededError(
          `Demo sessions are limited to ${PLAN_LIMITS.DEMO_USER.maxUploadsPerUser} live uploads. Create a free workspace to upload more contracts.`,
          {
            demoUploadsUsed: used,
            demoUploadsLimit: PLAN_LIMITS.DEMO_USER.maxUploadsPerUser,
          },
        );
      }
    }

    const updatedOrg = await tx
      .update(organizations)
      .set({
        docQuotaUsed: sql`${organizations.docQuotaUsed} + 1`,
      })
      .where(
        and(
          eq(organizations.id, ctx.organization.id),
          lt(organizations.docQuotaUsed, organizations.docQuotaLimit),
        ),
      )
      .returning({
        docQuotaUsed: organizations.docQuotaUsed,
        docQuotaLimit: organizations.docQuotaLimit,
      });

    if (updatedOrg.length === 0) {
      throw new QuotaExceededError(
        'Organization document quota reached. Upgrade to Pro for higher limits.',
        {
          plan: ctx.organization.plan,
          docQuotaLimit: ctx.organization.docQuotaLimit,
        },
      );
    }

    await tx.insert(documents).values({
      id: documentId,
      organizationId: ctx.organization.id,
      uploadedBy: ctx.user.id,
      title,
      s3Key: storageKey,
      fileSizeBytes: sizeBytes,
      status: 'PENDING_UPLOAD',
      isSeeded: false,
    });
  });

  try {
    const presigned = await createPresignedPdfUploadUrl({
      key: storageKey,
      contentLength: sizeBytes,
      expiresInSeconds: 300,
    });

    return {
      documentId,
      uploadUrl: presigned.url,
      storageKey,
      expiresIn: presigned.expiresInSeconds,
    };
  } catch (err: unknown) {
    await releasePendingDocumentAndQuota(ctx.organization.id, documentId);
    throw err;
  }
}

export interface ConfirmDocumentResult {
  document: DocumentListItem;
  jobId: string | null;
  alreadyConfirmed: boolean;
}

export async function confirmUploadedDocument(params: {
  ctx: SessionContext;
  documentId: string;
  correlationId: string;
}): Promise<ConfirmDocumentResult> {
  const { ctx, documentId, correlationId } = params;

  const existing = await withTenant(ctx.organization.id, async (tx) => {
    const rows = await tx
      .select()
      .from(documents)
      .where(
        and(
          eq(documents.id, documentId),
          eq(documents.organizationId, ctx.organization.id),
        ),
      )
      .limit(1);

    return rows[0] ?? null;
  });

  if (!existing) {
    throw new NotFoundError('Document not found');
  }

  if (
    existing.status === 'QUEUED' ||
    existing.status === 'PROCESSING' ||
    existing.status === 'READY'
  ) {
    return {
      document: {
        id: existing.id,
        title: existing.title,
        fileSizeBytes: existing.fileSizeBytes,
        pageCount: existing.pageCount,
        status: existing.status,
        riskScore: existing.riskScore,
        riskLevel: existing.riskLevel,
        isSeeded: existing.isSeeded,
        errorMessage: existing.errorMessage,
        createdAt: existing.createdAt.toISOString(),
        updatedAt: existing.updatedAt.toISOString(),
        extraction: null,
      },
      jobId: `ingest-${existing.id}`,
      alreadyConfirmed: true,
    };
  }

  if (existing.status !== 'PENDING_UPLOAD') {
    throw new ConflictError(
      `Document cannot be confirmed from status "${existing.status}"`,
    );
  }

  const head = await headPdfObject(existing.s3Key);
  if (!head.exists) {
    throw new ValidationError(
      'Uploaded PDF object was not found in storage. Upload the file before confirming.',
    );
  }

  if (
    head.contentLength !== undefined &&
    head.contentLength !== existing.fileSizeBytes
  ) {
    throw new ValidationError(
      'Uploaded object byte size does not match the reserved upload size',
      {
        expectedBytes: existing.fileSizeBytes,
        actualBytes: head.contentLength,
      },
    );
  }

  if (
    head.contentType !== undefined &&
    !head.contentType.toLowerCase().includes('application/pdf')
  ) {
    throw new ValidationError(
      'Uploaded object content-type must be application/pdf',
      {
        contentType: head.contentType,
      },
    );
  }

  const updated = await withTenant(ctx.organization.id, async (tx) => {
    const rows = await tx
      .update(documents)
      .set({
        status: 'QUEUED',
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(documents.id, documentId),
          eq(documents.organizationId, ctx.organization.id),
          eq(documents.status, 'PENDING_UPLOAD'),
        ),
      )
      .returning();

    return rows[0] ?? null;
  });

  if (!updated) {
    throw new ConflictError(
      'Document status changed concurrently during confirmation',
    );
  }

  const { jobId } = await enqueueDocumentIngest({
    documentId: updated.id,
    organizationId: ctx.organization.id,
    correlationId,
  });

  return {
    document: {
      id: updated.id,
      title: updated.title,
      fileSizeBytes: updated.fileSizeBytes,
      pageCount: updated.pageCount,
      status: updated.status,
      riskScore: updated.riskScore,
      riskLevel: updated.riskLevel,
      isSeeded: updated.isSeeded,
      errorMessage: updated.errorMessage,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
      extraction: null,
    },
    jobId,
    alreadyConfirmed: false,
  };
}

export async function deleteDocumentForOrg(
  organizationId: string,
  documentId: string,
  options: {
    isDemoUser: boolean;
    userId: string;
    correlationId?: string;
  },
): Promise<{ deleted: true; id: string } | null> {
  const log = createChildLogger({
    service: 'web-documents',
    tenantId: organizationId,
    userId: options.userId,
    ...(options.correlationId !== undefined
      ? { correlationId: options.correlationId }
      : {}),
  });

  const deleted = await withTenant(organizationId, async (tx) => {
    const rows = await tx
      .select({
        id: documents.id,
        s3Key: documents.s3Key,
        status: documents.status,
        isSeeded: documents.isSeeded,
        uploadedBy: documents.uploadedBy,
        errorMessage: documents.errorMessage,
      })
      .from(documents)
      .where(
        and(
          eq(documents.id, documentId),
          eq(documents.organizationId, organizationId),
        ),
      )
      .limit(1);

    const doc = rows[0];
    if (!doc) {
      return null;
    }

    if (doc.isSeeded && options.isDemoUser) {
      throw new ForbiddenError(
        'Pre-seeded demo showcase contracts cannot be deleted in Demo Mode.',
      );
    }

    if (
      options.isDemoUser &&
      doc.uploadedBy !== null &&
      doc.uploadedBy !== options.userId
    ) {
      throw new ForbiddenError(
        'Demo users can only delete contracts uploaded within their own session.',
      );
    }

    const removed = await tx
      .delete(documents)
      .where(
        and(
          eq(documents.id, documentId),
          eq(documents.organizationId, organizationId),
        ),
      )
      .returning({
        id: documents.id,
        s3Key: documents.s3Key,
      });

    if (removed.length === 0) {
      return null;
    }

    const quotaAlreadyReleased =
      doc.status === 'FAILED' &&
      doc.errorMessage === STALE_UPLOAD_ERROR_MESSAGE;

    if (!doc.isSeeded && !quotaAlreadyReleased) {
      await tx
        .update(organizations)
        .set({
          docQuotaUsed: sql`GREATEST(${organizations.docQuotaUsed} - 1, 0)`,
        })
        .where(eq(organizations.id, organizationId));
    }

    return {
      id: doc.id,
      s3Key: doc.s3Key,
      isSeeded: doc.isSeeded,
    };
  });

  if (!deleted) {
    return null;
  }

  if (!deleted.isSeeded) {
    try {
      await deletePdfObject(deleted.s3Key);
    } catch (err: unknown) {
      log.warn(
        { err, documentId: deleted.id, s3Key: deleted.s3Key },
        'Best-effort S3 object deletion failed after DB record removal',
      );
    }
  }

  return { deleted: true, id: deleted.id };
}

export interface ExportableDocumentRecord {
  id: string;
  title: string;
  s3Key: string;
  fileSizeBytes: number;
  pageCount: number | null;
  status: DocumentStatus;
  riskScore: number | null;
  riskLevel: RiskLevel | null;
  isSeeded: boolean;
  createdAt: string;
  updatedAt: string;
  extraction: DocumentExtractionPreview | null;
}

export async function getDocumentForExport(
  organizationId: string,
  documentId: string,
): Promise<ExportableDocumentRecord | null> {
  return withTenant(organizationId, async (tx) => {
    const rows = await tx
      .select({
        id: documents.id,
        title: documents.title,
        s3Key: documents.s3Key,
        fileSizeBytes: documents.fileSizeBytes,
        pageCount: documents.pageCount,
        status: documents.status,
        riskScore: documents.riskScore,
        riskLevel: documents.riskLevel,
        isSeeded: documents.isSeeded,
        createdAt: documents.createdAt,
        updatedAt: documents.updatedAt,
        summary: contractExtractions.summary,
        redFlags: contractExtractions.redFlags,
        keyDates: contractExtractions.keyDates,
        parties: contractExtractions.parties,
        paymentTerms: contractExtractions.paymentTerms,
      })
      .from(documents)
      .leftJoin(
        contractExtractions,
        eq(contractExtractions.documentId, documents.id),
      )
      .where(
        and(
          eq(documents.id, documentId),
          eq(documents.organizationId, organizationId),
        ),
      )
      .limit(1);

    const row = rows[0];
    if (!row) {
      return null;
    }

    return {
      id: row.id,
      title: row.title,
      s3Key: row.s3Key,
      fileSizeBytes: row.fileSizeBytes,
      pageCount: row.pageCount,
      status: row.status,
      riskScore: row.riskScore,
      riskLevel: row.riskLevel,
      isSeeded: row.isSeeded,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      extraction:
        row.summary !== null
          ? {
              summary: row.summary,
              redFlags: row.redFlags ?? [],
              keyDates: row.keyDates ?? [],
              parties: row.parties ?? [],
              paymentTerms: row.paymentTerms,
            }
          : null,
    };
  });
}

function deriveMissingProtections(
  extraction: DocumentExtractionPreview,
): string[] {
  const combined = [
    extraction.summary,
    extraction.paymentTerms ?? '',
    ...extraction.redFlags.map((f) => `${f.title} ${f.quote} ${f.explanation}`),
    ...extraction.keyDates.map((d) => `${d.label} ${d.date}`),
  ]
    .join(' ')
    .toLowerCase();

  const missing: string[] = [];

  if (/uncapped|unlimited|excluded from.*cap/.test(combined)) {
    missing.push(
      'Mutual super-cap (e.g., 2x–3x annual fees) replacing uncapped indemnification or liability carve-outs.',
    );
  }
  if (/auto-?renew|automatically renew/.test(combined)) {
    missing.push(
      'Opt-in renewal or vendor reminder obligation at least 30 days prior to the non-renewal notice deadline.',
    );
  }
  if (!/termination for convenience|cure period|breach.*cure/.test(combined)) {
    missing.push(
      'Explicit 30-day material breach cure period and pro-rata refund of prepaid unused fees upon uncured vendor breach.',
    );
  }
  if (!extraction.paymentTerms) {
    missing.push(
      'Explicit invoicing cadence, disputed invoice holdback rights, and net payment timeline.',
    );
  }
  if (!/data breach|gdpr|ccpa|security|soc 2/.test(combined)) {
    missing.push(
      'Data security standards, incident notification SLA (<= 72 hours), and post-termination data deletion certification.',
    );
  }

  if (missing.length === 0) {
    missing.push(
      'Confirm final counterparty legal entity names, notice addresses, and signature authority with legal counsel.',
    );
  }

  return missing;
}

export function buildMarkdownRiskReport(
  doc: ExportableDocumentRecord,
  extraction: DocumentExtractionPreview,
  organizationName: string,
): string {
  const generatedAt = new Date().toISOString();
  const sizeKb = (doc.fileSizeBytes / 1024).toFixed(1);
  const missingProtections = deriveMissingProtections(extraction);

  const lines: string[] = [
    `# ClauseGuard AI — Legal Risk Brief`,
    '',
    `## Document Metadata`,
    `- **Contract Title:** ${doc.title}`,
    `- **Workspace:** ${organizationName}`,
    `- **Document ID:** \`${doc.id}\``,
    `- **Status:** ${doc.status}`,
    `- **Overall Risk Score:** ${doc.riskScore ?? 'N/A'} / 100 (${doc.riskLevel ?? 'UNSCORED'})`,
    `- **File Size:** ${sizeKb} KB`,
    `- **Pages:** ${doc.pageCount ?? 'N/A'}`,
    `- **Last Analyzed:** ${doc.updatedAt}`,
    `- **Report Generated:** ${generatedAt}`,
    '',
    `## Executive Summary`,
    extraction.summary,
    '',
    `## Contracting Parties & Commercial Terms`,
    ...(extraction.parties.length > 0
      ? extraction.parties.map((party) => `- ${party}`)
      : ['- Not explicitly identified']),
    '',
    `- **Payment Terms:** ${extraction.paymentTerms ?? 'Not explicitly specified'}`,
    '',
    `## Key Dates & Notice Windows`,
    ...(extraction.keyDates.length > 0
      ? extraction.keyDates.map(
          (kd) => `- **${kd.label}:** ${kd.date} *(Page ${kd.pageNumber})*`,
        )
      : ['- No explicit key dates extracted.']),
    '',
    `## Extracted Red Flags (${extraction.redFlags.length})`,
  ];

  if (extraction.redFlags.length === 0) {
    lines.push('No elevated risk clauses were flagged in this contract.');
  } else {
    extraction.redFlags.forEach((flag, idx) => {
      const ref = flag.clauseReference ? ` · ${flag.clauseReference}` : '';
      lines.push(
        '',
        `### ${idx + 1}. [${flag.severity}] ${flag.title} (Page ${flag.pageNumber}${ref})`,
        `> "${flag.quote}"`,
        '',
        `**Assessment:** ${flag.explanation}`,
      );
    });
  }

  lines.push(
    '',
    `## Missing Protections & Review Checklist`,
    ...missingProtections.map((item) => `- [ ] ${item}`),
    '',
    '---',
    `*Generated by ClauseGuard AI on ${generatedAt}. This automated legal risk brief supports counsel review and does not constitute formal legal advice.*`,
    '',
  );

  return lines.join('\n');
}
