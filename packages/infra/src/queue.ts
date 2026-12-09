import { Queue, type JobsOptions } from 'bullmq';
import {
  DocumentIngestJobSchema,
  QUEUE_NAMES,
  type DemoCleanupJob,
  type DocumentIngestJob,
} from '@clauseguard/shared';
import { getEnv } from '@clauseguard/shared/env';
import { createChildLogger } from '@clauseguard/shared/logger';
import { getBullMQConnection } from './redis';

export const DEFAULT_BULLMQ_JOB_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: {
    type: 'exponential',
    delay: 2000,
    jitter: 0.5,
  },
  removeOnComplete: {
    count: 100,
    age: 3600,
  },
  removeOnFail: {
    count: 500,
    age: 86400,
  },
};

interface GlobalQueueCache {
  documentIngestQueue?: Queue<DocumentIngestJob>;
  demoCleanupQueue?: Queue<DemoCleanupJob>;
}

const globalForQueues = globalThis as unknown as {
  __clauseguardQueues?: GlobalQueueCache;
};

export function getDocumentIngestQueue(): Queue<DocumentIngestJob> {
  globalForQueues.__clauseguardQueues ??= {};

  if (globalForQueues.__clauseguardQueues.documentIngestQueue) {
    return globalForQueues.__clauseguardQueues.documentIngestQueue;
  }

  const queue = new Queue<DocumentIngestJob>(QUEUE_NAMES.DOCUMENT_INGEST, {
    connection: getBullMQConnection(),
    defaultJobOptions: DEFAULT_BULLMQ_JOB_OPTIONS,
  });

  globalForQueues.__clauseguardQueues.documentIngestQueue = queue;
  return queue;
}

export function getDemoCleanupQueue(): Queue<DemoCleanupJob> {
  globalForQueues.__clauseguardQueues ??= {};

  if (globalForQueues.__clauseguardQueues.demoCleanupQueue) {
    return globalForQueues.__clauseguardQueues.demoCleanupQueue;
  }

  const queue = new Queue<DemoCleanupJob>(QUEUE_NAMES.DEMO_CLEANUP, {
    connection: getBullMQConnection(),
    defaultJobOptions: DEFAULT_BULLMQ_JOB_OPTIONS,
  });

  globalForQueues.__clauseguardQueues.demoCleanupQueue = queue;
  return queue;
}

export async function pingWorkerHealth(correlationId?: string): Promise<void> {
  const healthUrl = getEnv().WORKER_HEALTH_URL;
  if (!healthUrl) {
    return;
  }

  const log = createChildLogger({
    service: 'queue-wakeup',
    ...(correlationId !== undefined ? { correlationId } : {}),
  });

  try {
    await fetch(healthUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(3000),
    });
  } catch (err: unknown) {
    log.debug({ err, healthUrl }, 'Worker health wake-up ping did not succeed');
  }
}

export async function enqueueDocumentIngest(
  payload: DocumentIngestJob,
): Promise<{ jobId: string }> {
  const validated = DocumentIngestJobSchema.parse(payload);
  const jobId = `ingest-${validated.documentId}`;

  const queue = getDocumentIngestQueue();
  await queue.add(QUEUE_NAMES.DOCUMENT_INGEST, validated, {
    ...DEFAULT_BULLMQ_JOB_OPTIONS,
    jobId,
  });

  void pingWorkerHealth(validated.correlationId);

  return { jobId };
}

export async function closeQueues(): Promise<void> {
  const cache = globalForQueues.__clauseguardQueues;
  if (!cache) {
    return;
  }

  await Promise.all([
    cache.documentIngestQueue?.close(),
    cache.demoCleanupQueue?.close(),
  ]);

  delete globalForQueues.__clauseguardQueues;
}