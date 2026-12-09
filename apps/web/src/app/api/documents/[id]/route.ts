import { z } from 'zod';
import {
  and,
  contractExtractions,
  documentChunks,
  documents,
  eq,
  sql,
  withTenant,
} from '@clauseguard/db';
import {
  enforceRateLimit,
  enqueueDocumentIngest,
  getDocumentIngestQueue,
} from '@clauseguard/infra';
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@clauseguard/shared';
import { requireAuth } from '@/lib/auth';
import { deleteDocumentForOrg } from '@/lib/documents';
import {
  assertSameOrigin,
  getCorrelationId,
  handleRouteError,
  jsonSuccess,
} from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DocumentIdSchema = z.string().uuid('Invalid document ID');

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  const correlationId = getCorrelationId(request);
  let tenantId: string | undefined;
  let userId: string | undefined;

  try {
    const ctx = await requireAuth();
    tenantId = ctx.organization.id;
    userId = ctx.user.id;

    const { id } = await context.params;
    const parsedId = DocumentIdSchema.safeParse(id);
    if (!parsedId.success) {
      throw new ValidationError('Invalid document ID');
    }

    const detail = await withTenant(ctx.organization.id, async (tx) => {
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
        .where(
          and(
            eq(documents.id, parsedId.data),
            eq(documents.organizationId, ctx.organization.id),
          ),
        )
        .limit(1);

      const row = rows[0];
      if (!row) {
        return null;
      }

      const chunkRows = await tx
        .select({ total: sql<number>`count(*)::int` })
        .from(documentChunks)
        .where(
          and(
            eq(documentChunks.documentId, parsedId.data),
            eq(documentChunks.organizationId, ctx.organization.id),
          ),
        );

      return {
        id: row.id,
        title: row.title,
        fileSizeBytes: row.fileSizeBytes,
        pageCount: row.pageCount,
        status: row.status,
        riskScore: row.riskScore,
        riskLevel: row.riskLevel,
        isSeeded: row.isSeeded,
        errorMessage: row.errorMessage,
        chunkCount: chunkRows[0]?.total ?? 0,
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

    if (!detail) {
      throw new NotFoundError('Document not found');
    }

    return jsonSuccess({ document: detail }, 200);
  } catch (err: unknown) {
    return handleRouteError(err, {
      correlationId,
      route: 'GET /api/documents/[id]',
      ...(tenantId !== undefined ? { tenantId } : {}),
      ...(userId !== undefined ? { userId } : {}),
    });
  }
}

export async function POST(request: Request, context: RouteContext) {
  const correlationId = getCorrelationId(request);
  let tenantId: string | undefined;
  let userId: string | undefined;

  try {
    assertSameOrigin(request);

    const ctx = await requireAuth({ minRole: 'MEMBER' });
    tenantId = ctx.organization.id;
    userId = ctx.user.id;

    await enforceRateLimit({
      key: `docs:retry:${ctx.user.id}`,
      limit: 10,
      windowSeconds: 900,
    });

    const { id } = await context.params;
    const parsedId = DocumentIdSchema.safeParse(id);
    if (!parsedId.success) {
      throw new ValidationError('Invalid document ID');
    }

    await withTenant(ctx.organization.id, async (tx) => {
      const rows = await tx
        .select({
          id: documents.id,
          status: documents.status,
        })
        .from(documents)
        .where(
          and(
            eq(documents.id, parsedId.data),
            eq(documents.organizationId, ctx.organization.id),
          ),
        )
        .limit(1);

      const doc = rows[0];
      if (!doc) {
        throw new NotFoundError('Document not found');
      }

      if (doc.status !== 'FAILED') {
        throw new ConflictError(
          `Only FAILED documents can be retried (current status: ${doc.status})`,
        );
      }

      await tx
        .update(documents)
        .set({
          status: 'QUEUED',
          errorMessage: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(documents.id, parsedId.data),
            eq(documents.organizationId, ctx.organization.id),
          ),
        );
    });

    const deterministicJobId = `ingest-${parsedId.data}`;
    const existingJob =
      await getDocumentIngestQueue().getJob(deterministicJobId);
    if (existingJob) {
      const state = await existingJob.getState();
      if (state === 'failed' || state === 'completed') {
        await existingJob.remove();
      }
    }

    const { jobId } = await enqueueDocumentIngest({
      documentId: parsedId.data,
      organizationId: ctx.organization.id,
      correlationId,
    });

    return jsonSuccess({ ok: true, status: 'QUEUED', jobId }, 200);
  } catch (err: unknown) {
    return handleRouteError(err, {
      correlationId,
      route: 'POST /api/documents/[id]',
      ...(tenantId !== undefined ? { tenantId } : {}),
      ...(userId !== undefined ? { userId } : {}),
    });
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  const correlationId = getCorrelationId(request);
  let tenantId: string | undefined;
  let userId: string | undefined;

  try {
    assertSameOrigin(request);

    const ctx = await requireAuth({ minRole: 'MEMBER' });
    tenantId = ctx.organization.id;
    userId = ctx.user.id;

    await enforceRateLimit({
      key: `docs:delete:${ctx.user.id}`,
      limit: 20,
      windowSeconds: 900,
    });

    const { id } = await context.params;
    const parsedId = DocumentIdSchema.safeParse(id);
    if (!parsedId.success) {
      throw new ValidationError('Invalid document ID');
    }

    const result = await deleteDocumentForOrg(
      ctx.organization.id,
      parsedId.data,
      {
        isDemoUser: ctx.user.isDemoUser,
        userId: ctx.user.id,
        correlationId,
      },
    );

    if (!result) {
      throw new NotFoundError('Document not found');
    }

    return jsonSuccess(result, 200);
  } catch (err: unknown) {
    return handleRouteError(err, {
      correlationId,
      route: 'DELETE /api/documents/[id]',
      ...(tenantId !== undefined ? { tenantId } : {}),
      ...(userId !== undefined ? { userId } : {}),
    });
  }
}
