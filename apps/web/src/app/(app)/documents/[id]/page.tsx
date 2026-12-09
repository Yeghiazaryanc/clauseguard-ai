import { notFound, redirect } from 'next/navigation';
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
import { hasMinimumRole } from '@clauseguard/shared';
import {
  DocumentDetailView,
  type DocumentDetailItem,
} from '@/components/document-detail-view';
import { getSessionContext } from '@/lib/auth';

export const dynamic = 'force-dynamic';

const DocumentIdSchema = z.string().uuid();

interface DocumentDetailPageProps {
  params: Promise<{ id: string }>;
}

export default async function DocumentDetailPage({
  params,
}: DocumentDetailPageProps) {
  const session = await getSessionContext();
  if (!session) {
    redirect('/login');
  }

  const { id } = await params;
  const parsedId = DocumentIdSchema.safeParse(id);
  if (!parsedId.success) {
    notFound();
  }

  const detail = await withTenant(session.organization.id, async (tx) => {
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
          eq(documents.organizationId, session.organization.id),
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
          eq(documentChunks.organizationId, session.organization.id),
        ),
      );

    const item: DocumentDetailItem = {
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

    return item;
  });

  if (!detail) {
    notFound();
  }

  return (
    <DocumentDetailView
      initialDocument={detail}
      organizationName={session.organization.name}
      canRetry={hasMinimumRole(session.role, 'MEMBER')}
    />
  );
}