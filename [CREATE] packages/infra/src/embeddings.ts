import { ValidationError } from '@clauseguard/shared';
import { getEnv } from '@clauseguard/shared/env';
import { createChildLogger } from '@clauseguard/shared/logger';

export const EMBEDDING_DIMENSIONS = 768;

const EMBEDDING_BATCH_SIZE = 16;
const MAX_EMBED_INPUT_CHARS = 4_000;
const EMBEDDING_TIMEOUT_MS = 15_000;

export type EmbeddingProviderMode = 'openai' | 'gemini' | 'local';
export type EmbeddingTaskType = 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY';

export interface EmbedBatchResult {
  embeddings: number[][];
  provider: EmbeddingProviderMode;
  dimensions: number;
}

export interface EmbedQueryResult {
  embedding: number[];
  provider: EmbeddingProviderMode;
  dimensions: number;
}

const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'by',
  'for',
  'from',
  'has',
  'have',
  'in',
  'is',
  'it',
  'its',
  'of',
  'on',
  'or',
  'shall',
  'that',
  'the',
  'their',
  'this',
  'to',
  'was',
  'were',
  'will',
  'with',
]);

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

function fnv1a32(input: string, seed = 0x811c9dc5): number {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function l2Normalize(vector: number[]): number[] {
  let normSq = 0;
  for (let i = 0; i < vector.length; i += 1) {
    const val = vector[i] ?? 0;
    normSq += val * val;
  }

  if (normSq === 0) {
    const fallback = new Array<number>(vector.length).fill(0);
    if (fallback.length > 0) {
      fallback[0] = 1;
    }
    return fallback;
  }

  const invNorm = 1 / Math.sqrt(normSq);
  return vector.map((val) => Number((val * invNorm).toFixed(6)));
}

function sanitizeInputText(raw: string): string {
  return raw
    .replace(/\u0000/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_EMBED_INPUT_CHARS);
}

function computeLocalDeterministicEmbedding(text: string): number[] {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  const cleaned = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length === 0) {
    return l2Normalize(vector);
  }

  const tokens = cleaned
    .split(' ')
    .filter((token) => token.length >= 2 && !STOP_WORDS.has(token));

  const effectiveTokens = tokens.length > 0 ? tokens : cleaned.split(' ');

  const projectFeature = (feature: string, weight: number) => {
    const idxHash = fnv1a32(feature, 0x811c9dc5);
    const signHash = fnv1a32(feature, 0x9e3779b1);
    const bucket = idxHash % EMBEDDING_DIMENSIONS;
    const sign = (signHash & 1) === 0 ? 1 : -1;
    vector[bucket] = (vector[bucket] ?? 0) + sign * weight;
  };

  for (let i = 0; i < effectiveTokens.length; i += 1) {
    const token = effectiveTokens[i];
    if (!token) continue;

    // Exact word unigram
    projectFeature(`w:${token}`, 2.2);

    // Stemmed prefix for legal inflection resilience (indemnif*, terminat*, renew*)
    if (token.length >= 5) {
      projectFeature(`p:${token.slice(0, 5)}`, 1.4);
    }

    // Word bigram
    const nextToken = effectiveTokens[i + 1];
    if (nextToken) {
      projectFeature(`b:${token}_${nextToken}`, 1.5);
    }

    // Character 4-grams (bounded to keep CPU predictable)
    if (token.length >= 4) {
      const limit = Math.min(token.length - 3, 12);
      for (let j = 0; j < limit; j += 1) {
        projectFeature(`c:${token.slice(j, j + 4)}`, 0.35);
      }
    }
  }

  return l2Normalize(vector);
}

async function embedBatchOpenAI(
  batch: string[],
  apiKey: string,
): Promise<number[][]> {
  const response = await fetch('https://api.openai.com/v1/embeddings', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    signal: AbortSignal.timeout(EMBEDDING_TIMEOUT_MS),
    body: JSON.stringify({
      model: 'text-embedding-3-small',
      dimensions: EMBEDDING_DIMENSIONS,
      input: batch,
    }),
  });

  if (!response.ok) {
    throw new Error(`OpenAI embeddings failed with HTTP ${response.status}`);
  }

  const payload = (await response.json()) as {
    data?: Array<{ index?: number; embedding?: number[] }>;
  };

  if (!Array.isArray(payload.data) || payload.data.length !== batch.length) {
    throw new Error('OpenAI embeddings returned mismatched vector count');
  }

  const ordered = [...payload.data].sort(
    (a, b) => (a.index ?? 0) - (b.index ?? 0),
  );

  return ordered.map((item) => {
    const vec = item.embedding;
    if (!Array.isArray(vec) || vec.length !== EMBEDDING_DIMENSIONS) {
      throw new Error(
        `Unexpected OpenAI embedding dimensions (expected ${EMBEDDING_DIMENSIONS})`,
      );
    }
    return l2Normalize(vec);
  });
}

async function embedBatchGemini(
  batch: string[],
  apiKey: string,
  taskType: EmbeddingTaskType,
): Promise<number[][]> {
  const modelName = 'models/text-embedding-004';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/${modelName}:batchEmbedContents?key=${encodeURIComponent(apiKey)}`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(EMBEDDING_TIMEOUT_MS),
    body: JSON.stringify({
      requests: batch.map((text) => ({
        model: modelName,
        taskType,
        outputDimensionality: EMBEDDING_DIMENSIONS,
        content: {
          parts: [{ text }],
        },
      })),
    }),
  });

  if (!response.ok) {
    throw new Error(`Gemini embeddings failed with HTTP ${response.status}`);
  }

  const payload = (await response.json()) as {
    embeddings?: Array<{ values?: number[] }>;
  };

  if (
    !Array.isArray(payload.embeddings) ||
    payload.embeddings.length !== batch.length
  ) {
    throw new Error('Gemini embeddings returned mismatched vector count');
  }

  return payload.embeddings.map((item) => {
    const vec = item.values;
    if (!Array.isArray(vec) || vec.length !== EMBEDDING_DIMENSIONS) {
      throw new Error(
        `Unexpected Gemini embedding dimensions (expected ${EMBEDDING_DIMENSIONS})`,
      );
    }
    return l2Normalize(vec);
  });
}

function resolveConfiguredProvider(): {
  mode: EmbeddingProviderMode;
  apiKey?: string;
} {
  const env = getEnv();

  if (env.AI_PROVIDER === 'openai' && env.OPENAI_API_KEY) {
    return { mode: 'openai', apiKey: env.OPENAI_API_KEY };
  }

  if (env.AI_PROVIDER === 'gemini' && env.GEMINI_API_KEY) {
    return { mode: 'gemini', apiKey: env.GEMINI_API_KEY };
  }

  return { mode: 'local' };
}

async function embedAllLocal(sanitized: string[]): Promise<number[][]> {
  const embeddings: number[][] = [];
  for (let i = 0; i < sanitized.length; i += 1) {
    if (i > 0 && i % EMBEDDING_BATCH_SIZE === 0) {
      await yieldToEventLoop();
    }
    embeddings.push(computeLocalDeterministicEmbedding(sanitized[i] ?? ''));
  }
  return embeddings;
}

export async function embedTexts(
  texts: string[],
  options?: {
    taskType?: EmbeddingTaskType;
    correlationId?: string;
  },
): Promise<EmbedBatchResult> {
  if (texts.length === 0) {
    return {
      embeddings: [],
      provider: resolveConfiguredProvider().mode,
      dimensions: EMBEDDING_DIMENSIONS,
    };
  }

  const sanitized = texts.map((text) => sanitizeInputText(text));
  const taskType: EmbeddingTaskType = options?.taskType ?? 'RETRIEVAL_DOCUMENT';
  const configured = resolveConfiguredProvider();

  if (configured.mode === 'local' || !configured.apiKey) {
    const embeddings = await embedAllLocal(sanitized);
    return {
      embeddings,
      provider: 'local',
      dimensions: EMBEDDING_DIMENSIONS,
    };
  }

  const log = createChildLogger({
    service: 'infra-embeddings',
    ...(options?.correlationId !== undefined
      ? { correlationId: options.correlationId }
      : {}),
  });

  try {
    const embeddings: number[][] = [];

    for (let i = 0; i < sanitized.length; i += EMBEDDING_BATCH_SIZE) {
      if (i > 0) {
        await yieldToEventLoop();
      }
      const batch = sanitized.slice(i, i + EMBEDDING_BATCH_SIZE);
      const batchVectors =
        configured.mode === 'openai'
          ? await embedBatchOpenAI(batch, configured.apiKey)
          : await embedBatchGemini(batch, configured.apiKey, taskType);
      embeddings.push(...batchVectors);
    }

    return {
      embeddings,
      provider: configured.mode,
      dimensions: EMBEDDING_DIMENSIONS,
    };
  } catch (err: unknown) {
    log.warn(
      { err, configuredProvider: configured.mode, count: sanitized.length },
      'External embedding provider unavailable; falling back to local deterministic embeddings',
    );

    const embeddings = await embedAllLocal(sanitized);
    return {
      embeddings,
      provider: 'local',
      dimensions: EMBEDDING_DIMENSIONS,
    };
  }
}

export async function embedQuery(
  text: string,
  correlationId?: string,
): Promise<EmbedQueryResult> {
  const cleaned = sanitizeInputText(text);
  if (cleaned.length === 0) {
    throw new ValidationError('Query text for embedding must not be empty');
  }

  const result = await embedTexts([cleaned], {
    taskType: 'RETRIEVAL_QUERY',
    ...(correlationId !== undefined ? { correlationId } : {}),
  });

  const embedding = result.embeddings[0];
  if (!embedding) {
    throw new Error('Embedding provider returned no query vector');
  }

  return {
    embedding,
    provider: result.provider,
    dimensions: result.dimensions,
  };
}

export function formatPgVector(embedding: readonly number[]): string {
  if (embedding.length !== EMBEDDING_DIMENSIONS) {
    throw new ValidationError(
      `Expected ${EMBEDDING_DIMENSIONS}-dimensional vector, received ${embedding.length}`,
    );
  }

  for (let i = 0; i < embedding.length; i += 1) {
    const val = embedding[i];
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      throw new ValidationError('Embedding vector contains non-finite numbers');
    }
  }

  return `[${embedding.join(',')}]`;
}