import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

function findMonorepoEnvPath(): string | undefined {
  const startDirs = [process.cwd()];
  try {
    startDirs.push(dirname(fileURLToPath(import.meta.url)));
  } catch {
    // Ignore if import.meta.url cannot be converted in bundled runtimes
  }

  for (const startDir of startDirs) {
    let currentDir = resolve(startDir);
    for (let depth = 0; depth < 8; depth += 1) {
      const candidateEnv = resolve(currentDir, '.env');
      const workspaceMarker = resolve(currentDir, 'pnpm-workspace.yaml');

      if (existsSync(candidateEnv)) {
        return candidateEnv;
      }

      if (existsSync(workspaceMarker)) {
        break;
      }

      const parentDir = dirname(currentDir);
      if (parentDir === currentDir) {
        break;
      }
      currentDir = parentDir;
    }
  }

  return undefined;
}

function loadRootEnv(): void {
  const envPath = findMonorepoEnvPath();
  if (envPath !== undefined) {
    dotenv.config({ path: envPath, override: false });
  }
}

const optionalNonEmptyString = z.preprocess(
  (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
  z.string().min(1).optional(),
);

const optionalUrlString = z.preprocess(
  (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
  z.string().url().optional(),
);

const booleanFromString = z.preprocess(
  (val) => (typeof val === 'string' ? val.trim().toLowerCase() : val),
  z
    .enum(['true', 'false'])
    .default('false')
    .transform((val) => val === 'true'),
);

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_URL: z.string().url(),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace'])
    .default('info'),

  DATABASE_URL: z.string().min(1),
  MIGRATION_DATABASE_URL: optionalNonEmptyString,

  REDIS_URL: z.string().min(1),

  S3_ENDPOINT: z.string().url(),
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_BUCKET: z.string().min(1),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  S3_FORCE_PATH_STYLE: booleanFromString,

  AI_PROVIDER: z.enum(['gemini', 'openai']).default('gemini'),
  GEMINI_API_KEY: optionalNonEmptyString,
  GEMINI_CHAT_MODEL: z.string().min(1).default('gemini-2.5-flash'),
  GEMINI_EMBEDDING_MODEL: z.string().min(1).default('gemini-embedding-001'),
  OPENAI_API_KEY: optionalNonEmptyString,
  OPENAI_CHAT_MODEL: z.string().min(1).default('gpt-4o-mini'),
  OPENAI_EMBEDDING_MODEL: z.string().min(1).default('text-embedding-3-small'),

  STRIPE_SECRET_KEY: optionalNonEmptyString,
  STRIPE_WEBHOOK_SECRET: optionalNonEmptyString,
  STRIPE_PRO_PRICE_ID: optionalNonEmptyString,

  SESSION_SECRET: z
    .string()
    .min(32, 'SESSION_SECRET must be at least 32 characters long'),

  WORKER_PORT: z.coerce.number().int().positive().default(4000),
  WORKER_HEALTH_URL: optionalUrlString,
});

export type Env = z.infer<typeof EnvSchema>;

let cachedEnv: Env | null = null;

export function getEnv(): Env {
  if (cachedEnv !== null) {
    return cachedEnv;
  }

  loadRootEnv();

  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }

  cachedEnv = parsed.data;
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}

export function getMigrationDatabaseUrl(): string {
  const env = getEnv();
  if (!env.MIGRATION_DATABASE_URL) {
    throw new Error(
      'MIGRATION_DATABASE_URL is required for database migrations and seeding.',
    );
  }
  return env.MIGRATION_DATABASE_URL;
}

export type AiCredentials =
  | {
      provider: 'gemini';
      apiKey: string;
      chatModel: string;
      embeddingModel: string;
    }
  | {
      provider: 'openai';
      apiKey: string;
      chatModel: string;
      embeddingModel: string;
    };

export function getAiCredentials(): AiCredentials {
  const env = getEnv();

  if (env.AI_PROVIDER === 'gemini') {
    if (!env.GEMINI_API_KEY) {
      throw new Error(
        'GEMINI_API_KEY is required when AI_PROVIDER is set to "gemini".',
      );
    }
    return {
      provider: 'gemini',
      apiKey: env.GEMINI_API_KEY,
      chatModel: env.GEMINI_CHAT_MODEL,
      embeddingModel: env.GEMINI_EMBEDDING_MODEL,
    };
  }

  if (!env.OPENAI_API_KEY) {
    throw new Error(
      'OPENAI_API_KEY is required when AI_PROVIDER is set to "openai".',
    );
  }
  return {
    provider: 'openai',
    apiKey: env.OPENAI_API_KEY,
    chatModel: env.OPENAI_CHAT_MODEL,
    embeddingModel: env.OPENAI_EMBEDDING_MODEL,
  };
}

export interface StripeEnv {
  secretKey: string;
  webhookSecret: string;
  proPriceId: string;
}

export function getStripeEnv(): StripeEnv {
  const env = getEnv();
  const missing: string[] = [];

  if (!env.STRIPE_SECRET_KEY) missing.push('STRIPE_SECRET_KEY');
  if (!env.STRIPE_WEBHOOK_SECRET) missing.push('STRIPE_WEBHOOK_SECRET');
  if (!env.STRIPE_PRO_PRICE_ID) missing.push('STRIPE_PRO_PRICE_ID');

  if (missing.length > 0) {
    throw new Error(
      `Missing required Stripe environment variables: ${missing.join(', ')}`,
    );
  }

  return {
    secretKey: env.STRIPE_SECRET_KEY!,
    webhookSecret: env.STRIPE_WEBHOOK_SECRET!,
    proPriceId: env.STRIPE_PRO_PRICE_ID!,
  };
}