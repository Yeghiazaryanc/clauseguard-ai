import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  createPresignedPdfDownloadUrl,
  enforceRateLimit,
  headPdfObject,
} from '@clauseguard/infra';
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@clauseguard/shared';
import { requireAuth } from '@/lib/auth';
import {
  buildMarkdownRiskReport,
  getDocumentForExport,
  sanitizeReportFilename,
} from '@/lib/documents';
import {
  getCorrelationId,
  handleRouteError,
  jsonSuccess,
} from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DocumentIdSchema = z.string().uuid('Invalid document ID');
const ExportFormatSchema = z.enum(['markdown', 'pdf']);

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, context: RouteContext) {
  const correlationId = getCorrelationId(request);
  let tenantId: string | undefined;
  let userId: string | undefined;

  try {
    const ctx = await requireAuth({ minRole: 'MEMBER' });
    tenantId = ctx.organization.id;
    userId = ctx.user.id;

    await enforceRateLimit({
      key: `docs:export:${ctx.user.id}`,
      limit: 30,
      windowSeconds: 300,
    });

    const { id } = await context.params;
    const parsedId = DocumentIdSchema.safeParse(id);
    if (!parsedId.success) {
      throw new ValidationError('Invalid document ID');
    }

    const url = new URL(request.url);
    const rawFormat = url.searchParams.get('format') ?? 'markdown';
    const parsedFormat = ExportFormatSchema.safeParse(rawFormat.toLowerCase());
    if (!parsedFormat.success) {
      throw new ValidationError(
        'Invalid export format. Supported values are "markdown" and "pdf".',
        { format: rawFormat },
      );
    }

    const doc = await getDocumentForExport(ctx.organization.id, parsedId.data);
    if (!doc) {
      throw new NotFoundError('Document not found');
    }

    if (parsedFormat.data === 'pdf') {
      const head = await headPdfObject(doc.s3Key);
      if (!head.exists) {
        throw new NotFoundError(
          'Original PDF binary is not available in storage for this contract.',
        );
      }

      const disposition =
        url.searchParams.get('download') === '1' ? 'attachment' : 'inline';
      const presigned = await createPresignedPdfDownloadUrl({
        key: doc.s3Key,
        filename: doc.title,
        disposition,
        expiresInSeconds: 300,
      });

      return jsonSuccess(
        {
          downloadUrl: presigned.url,
          expiresIn: presigned.expiresInSeconds,
        },
        200,
      );
    }

    if (doc.status !== 'READY' || !doc.extraction) {
      throw new ConflictError(
        `Risk report export is available only once document analysis is READY (current status: ${doc.status}).`,
        { status: doc.status },
      );
    }

    const markdown = buildMarkdownRiskReport(
      doc,
      doc.extraction,
      ctx.organization.name,
    );
    const safeFilename = sanitizeReportFilename(doc.title);

    return new NextResponse(markdown, {
      status: 200,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Disposition': `attachment; filename="${safeFilename}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err: unknown) {
    return handleRouteError(err, {
      correlationId,
      route: 'GET /api/documents/[id]/export',
      ...(tenantId !== undefined ? { tenantId } : {}),
      ...(userId !== undefined ? { userId } : {}),
    });
  }
}
