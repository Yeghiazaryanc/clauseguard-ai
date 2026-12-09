import { createServer, type Server } from 'node:http';
import { UnrecoverableError, Worker, type Job } from 'bullmq';
import {
  and,
  closeDb,
  contractExtractions,
  documentChunks,
  documents,
  eq,
  getDb,
  isNotNull,
  organizations,
  sql,
  withTenant,
} from '@clauseguard/db';
import {
  closeQueues,
  closeRedisClients,
  createBullMQWorkerConnection,
  embedTexts,
  getPdfObjectBuffer,
  hasPdfMagicBytes,
  headPdfObject,
} from '@clauseguard/infra';
import {
  DocumentIngestJobSchema,
  PLAN_LIMITS,
  QUEUE_NAMES,
  ValidationError,
  type DocumentIngestJob,
} from '@clauseguard/shared';
import { getEnv } from '@clauseguard/shared/env';
import { createChildLogger } from '@clauseguard/shared/logger';
import { analyzeContractPdf } from './analyzer';

const CHUNK_INSERT_BATCH_SIZE = 50;

async function markDocumentFailed(
  organizationId: string,
  documentId: string,
  safeMessage: string,
): Promise<void> {
  await withTenant(organizationId, async (tx) => {
    await tx
      .update(documents)
      .set({
        status: 'FAILED',
        errorMessage: safeMessage.slice(0, 400),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(documents.id, documentId),
          eq(documents.organizationId, organizationId),
        ),
      );
  });
}

async function processDocumentIngestJob(
  job: Job<DocumentIngestJob>,
): Promise<void> {
  const parsed = DocumentIngestJobSchema.safeParse(job.data);
  if (!parsed.success) {
    throw new UnrecoverableError('Invalid DocumentIngestJob payload');
  }

  const { documentId, organizationId, correlationId } = parsed.data;
  const log = createChildLogger({
    service: 'worker-ingest',
    correlationId,
    tenantId: organizationId,
    jobId: String(job.id ?? `ingest-${documentId}`),
  });

  log.info(
    { documentId, attempt: job.attemptsMade + 1 },
    'Starting document ingestion job',
  );

  const orgRows = await getDb()
    .select({
      id: organizations.id,
      plan: organizations.plan,
      isDemo: organizations.isDemo,
    })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);

  const org = orgRows[0];
  if (!org) {
    log.warn({ documentId }, 'Organization not found; skipping job');
    return;
  }

  const docState = await withTenant(organizationId, async (tx) => {
    const docRows = await tx
      .select()
      .from(documents)
      .where(
        and(
          eq(documents.id, documentId),
          eq(documents.organizationId, organizationId),
        ),
      )
      .limit(1);

    const doc = docRows[0];
    if (!doc) {
      return null;
    }

    const existingExtraction = await tx
      .select({ id: contractExtractions.id })
      .from(contractExtractions)
      .where(
        and(
          eq(contractExtractions.documentId, documentId),
          eq(contractExtractions.organizationId, organizationId),
        ),
      )
      .limit(1);

    const embeddedChunkCountRows = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(documentChunks)
      .where(
        and(
          eq(documentChunks.documentId, documentId),
          eq(documentChunks.organizationId, organizationId),
          isNotNull(documentChunks.embedding),
        ),
      );

    const embeddedChunkCount = embeddedChunkCountRows[0]?.total ?? 0;

    if (
      doc.status === 'READY' &&
      existingExtraction.length > 0 &&
      embeddedChunkCount > 0
    ) {
      return { doc, alreadyReady: true };
    }

    await tx
      .update(documents)
      .set({
        status: 'PROCESSING',
        errorMessage: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(documents.id, documentId),
          eq(documents.organizationId, organizationId),
        ),
      );

    return { doc, alreadyReady: false };
  });

  if (!docState) {
    log.warn(
      { documentId },
      'Document not found for tenant; skipping stale ingestion job',
    );
    return;
  }

  if (docState.alreadyReady) {
    log.info(
      { documentId },
      'Document already READY with extraction and embeddings; idempotent skip',
    );
    return;
  }

  const { doc } = docState;
  const maxFileSizeBytes = org.isDemo
    ? PLAN_LIMITS.DEMO_USER.maxFileSizeBytes
    : PLAN_LIMITS[org.plan].maxFileSizeBytes;
  const maxPages = org.isDemo
    ? PLAN_LIMITS.DEMO_USER.maxPages
    : PLAN_LIMITS[org.plan].maxPages;

  try {
    const head = await headPdfObject(doc.s3Key);
    if (!head.exists) {
      const msg = 'Uploaded PDF object was not found in storage.';
      await markDocumentFailed(organizationId, documentId, msg);
      throw new UnrecoverableError(msg);
    }

    const pdfBuffer = await getPdfObjectBuffer(doc.s3Key, maxFileSizeBytes);
    if (!hasPdfMagicBytes(pdfBuffer)) {
      const msg = 'Uploaded file failed PDF magic-byte signature verification.';
      await markDocumentFailed(organizationId, documentId, msg);
      throw new UnrecoverableError(msg);
    }

    const analysis = await analyzeContractPdf({
      buffer: pdfBuffer,
      documentTitle: doc.title,
      maxPages,
      correlationId,
    });

    const embeddingBatch = await embedTexts(
      analysis.chunks.map((chunk) => chunk.content),
      {
        taskType: 'RETRIEVAL_DOCUMENT',
        correlationId,
      },
    );

    // Atomically persist extraction, page chunks + 768-dim embeddings, and READY status inside RLS scope
    await withTenant(organizationId, async (tx) => {
      await tx
        .insert(contractExtractions)
        .values({
          documentId: doc.id,
          organizationId,
          summary: analysis.extraction.summary,
          redFlags: analysis.extraction.redFlags,
          keyDates: analysis.extraction.keyDates,
          parties: analysis.extraction.parties,
          paymentTerms: analysis.extraction.paymentTerms,
        })
        .onConflictDoUpdate({
          target: contractExtractions.documentId,
          set: {
            summary: analysis.extraction.summary,
            redFlags: analysis.extraction.redFlags,
            keyDates: analysis.extraction.keyDates,
            parties: analysis.extraction.parties,
            paymentTerms: analysis.extraction.paymentTerms,
          },
        });

      await tx
        .delete(documentChunks)
        .where(
          and(
            eq(documentChunks.documentId, doc.id),
            eq(documentChunks.organizationId, organizationId),
          ),
        );

      for (let i = 0; i < analysis.chunks.length; i += CHUNK_INSERT_BATCH_SIZE) {
        const batch = analysis.chunks.slice(i, i + CHUNK_INSERT_BATCH_SIZE);
        await tx
          .insert(documentChunks)
          .values(
            batch.map((chunk, localIdx) => ({
              documentId: doc.id,
              organizationId,
              pageNumber: chunk.pageNumber,
              chunkIndex: chunk.chunkIndex,
              content: chunk.content,
              embedding: embeddingBatch.embeddings[i + localIdx] ?? null,
            })),
          )
          .onConflictDoNothing({
            target: [documentChunks.documentId, documentChunks.chunkIndex],
          });
      }

      await tx
        .update(documents)
        .set({
          status: 'READY',
          pageCount: analysis.pageCount,
          riskScore: analysis.extraction.riskScore,
          riskLevel: analysis.extraction.riskLevel,
          errorMessage: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(documents.id, doc.id),
            eq(documents.organizationId, organizationId),
          ),
        );
    });

    log.info(
      {
        documentId,
        pageCount: analysis.pageCount,
        chunkCount: analysis.chunks.length,
        embeddingProvider: embeddingBatch.provider,
        embeddingDimensions: embeddingBatch.dimensions,
        riskScore: analysis.extraction.riskScore,
        riskLevel: analysis.extraction.riskLevel,
        redFlagCount: analysis.extraction.redFlags.length,
        engine: analysis.engine,
      },
      'Document ingestion and embedding indexing completed successfully',
    );
  } catch (err: unknown) {
    if (err instanceof UnrecoverableError) {
      log.warn(
        { documentId, reason: err.message },
        'Unrecoverable document ingestion error',
      );
      throw err;
    }

    if (err instanceof ValidationError) {
      await markDocumentFailed(organizationId, documentId, err.message);
      log.warn(
        { documentId, reason: err.message },
        'Document validation failed during ingestion',
      );
      throw new UnrecoverableError(err.message);
    }

    const maxAttempts = job.opts.attempts ?? 1;
    const isFinalAttempt = job.attemptsMade + 1 >= maxAttempts;

    if (isFinalAttempt) {
      await markDocumentFailed(
        organizationId,
        documentId,
        'Document processing failed after maximum retry attempts. Please retry later.',
      );
    }

    log.error(
      { err, documentId, attempt: job.attemptsMade + 1, isFinalAttempt },
      'Document ingestion attempt failed',
    );
    throw err;
  }
}

function startHealthServer(port: number): Server {
  const server = createServer((req, res) => {
    if (req.url === '/health' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
      res.end(
        JSON.stringify({
          status: 'ok',
          queue: QUEUE_NAMES.DOCUMENT_INGEST,
          timestamp: new Date().toISOString(),
        }),
      );
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not Found' }));
  });

  server.listen(port);
  return server;
}

async function bootstrapWorker(): Promise<void> {
  const env = getEnv();
  const log = createChildLogger({ service: 'worker-main' });
  const connection = createBullMQWorkerConnection();

  const worker = new Worker<DocumentIngestJob>(
    QUEUE_NAMES.DOCUMENT_INGEST,
    processDocumentIngestJob,
    {
      connection,
      concurrency: 2,
    },
  );

  worker.on('completed', (job) => {
    log.info(
      {
        jobId: job.id,
        documentId: job.data.documentId,
        tenantId: job.data.organizationId,
      },
      'BullMQ job completed',
    );
  });

  worker.on('failed', (job, err) => {
    log.error(
      {
        jobId: job?.id,
        documentId: job?.data?.documentId,
        tenantId: job?.data?.organizationId,
        err,
      },
      'BullMQ job failed',
    );
  });

  worker.on('error', (err) => {
    log.error({ err }, 'BullMQ worker runtime error');
  });

  const healthServer = startHealthServer(env.WORKER_PORT);
  log.info(
    { queue: QUEUE_NAMES.DOCUMENT_INGEST, port: env.WORKER_PORT },
    'ClauseGuard document ingestion worker is running',
  );

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;

    log.info({ signal }, 'Gracefully shutting down ingestion worker');
    await Promise.allSettled([
      worker.close(),
      new Promise<void>((resolve) => {
        healthServer.close(() => resolve());
      }),
    ]);

    try {
      await connection.quit();
    } catch {
      connection.disconnect();
    }

    await Promise.allSettled([
      closeQueues(),
      closeRedisClients(),
      closeDb(),
    ]);

    log.info('Worker shutdown complete');
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

bootstrapWorker().catch((err: unknown) => {
  const log = createChildLogger({ service: 'worker-main' });
  log.error({ err }, 'Fatal worker startup failure');
  process.exit(1);
});