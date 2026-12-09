import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { PLAN_LIMITS, ValidationError } from '@clauseguard/shared';
import { getEnv } from '@clauseguard/shared/env';

const PDF_MAGIC_BYTES = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // %PDF-

const globalForS3 = globalThis as unknown as {
  __clauseguardS3Client?: S3Client;
};

export function getS3Client(): S3Client {
  if (globalForS3.__clauseguardS3Client) {
    return globalForS3.__clauseguardS3Client;
  }

  const env = getEnv();
  const client = new S3Client({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
    credentials: {
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });

  globalForS3.__clauseguardS3Client = client;
  return client;
}

export function buildDocumentS3Key(
  organizationId: string,
  documentId: string,
): string {
  const safeOrg = organizationId.trim();
  const safeDoc = documentId.trim();

  if (
    safeOrg.length === 0 ||
    safeDoc.length === 0 ||
    safeOrg.includes('/') ||
    safeDoc.includes('/') ||
    safeOrg.includes('..') ||
    safeDoc.includes('..')
  ) {
    throw new ValidationError('Invalid identifiers for S3 document key');
  }

  return `tenants/${safeOrg}/documents/${safeDoc}.pdf`;
}

export function hasPdfMagicBytes(buffer: Uint8Array): boolean {
  if (buffer.byteLength < PDF_MAGIC_BYTES.length) {
    return false;
  }

  for (let i = 0; i < PDF_MAGIC_BYTES.length; i += 1) {
    if (buffer[i] !== PDF_MAGIC_BYTES[i]) {
      return false;
    }
  }

  return true;
}

export interface PresignedUrlResult {
  url: string;
  expiresInSeconds: number;
}

export async function createPresignedPdfUploadUrl(params: {
  key: string;
  contentLength: number;
  expiresInSeconds?: number;
}): Promise<PresignedUrlResult> {
  const { key, contentLength, expiresInSeconds = 300 } = params;

  if (
    !Number.isInteger(contentLength) ||
    contentLength <= 0 ||
    contentLength > PLAN_LIMITS.FREE.maxFileSizeBytes
  ) {
    throw new ValidationError(
      `PDF file size must be between 1 byte and ${PLAN_LIMITS.FREE.maxFileSizeBytes} bytes`,
      { contentLength, maxBytes: PLAN_LIMITS.FREE.maxFileSizeBytes },
    );
  }

  if (!Number.isInteger(expiresInSeconds) || expiresInSeconds <= 0) {
    throw new ValidationError('expiresInSeconds must be a positive integer');
  }

  const env = getEnv();
  const command = new PutObjectCommand({
    Bucket: env.S3_BUCKET,
    Key: key,
    ContentLength: contentLength,
    ContentType: 'application/pdf',
  });

  const url = await getSignedUrl(getS3Client(), command, {
    expiresIn: expiresInSeconds,
  });

  return { url, expiresInSeconds };
}

export function sanitizeSafeFilename(
  filename: string,
  fallback = 'contract.pdf',
): string {
  const cleaned = filename
    .replace(/[\r\n\t\0"]/g, '')
    .replace(/[/\\]+/g, '-')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/[^a-zA-Z0-9._ -]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);

  return cleaned.length > 0 ? cleaned : fallback;
}

export async function createPresignedPdfDownloadUrl(params: {
  key: string;
  filename?: string;
  disposition?: 'inline' | 'attachment';
  expiresInSeconds?: number;
}): Promise<{ url: string; expiresInSeconds: number }> {
  const env = getEnv();
  const client = getS3Client();
  const expiresInSeconds = params.expiresInSeconds ?? 300;
  const disposition = params.disposition ?? 'inline';
  const safeName = sanitizeSafeFilename(params.filename ?? 'contract.pdf', 'contract.pdf');
  const finalName = safeName.toLowerCase().endsWith('.pdf')
    ? safeName
    : `${safeName}.pdf`;

  const command = new GetObjectCommand({
    Bucket: env.S3_BUCKET,
    Key: params.key,
    ResponseContentType: 'application/pdf',
    ResponseContentDisposition: `${disposition}; filename="${finalName}"`,
  });

  const url = await getSignedUrl(client, command, {
    expiresIn: expiresInSeconds,
  });

  return { url, expiresInSeconds };
}

export interface HeadPdfObjectResult {
  exists: boolean;
  contentLength?: number;
  contentType?: string;
}

function isS3NotFoundError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) {
    return false;
  }

  const candidate = err as {
    name?: string;
    Code?: string;
    $metadata?: { httpStatusCode?: number };
  };

  return (
    candidate.name === 'NotFound' ||
    candidate.name === 'NoSuchKey' ||
    candidate.Code === 'NotFound' ||
    candidate.Code === 'NoSuchKey' ||
    candidate.$metadata?.httpStatusCode === 404
  );
}

export async function headPdfObject(key: string): Promise<HeadPdfObjectResult> {
  const env = getEnv();

  try {
    const response = await getS3Client().send(
      new HeadObjectCommand({
        Bucket: env.S3_BUCKET,
        Key: key,
      }),
    );

    return {
      exists: true,
      ...(response.ContentLength !== undefined
        ? { contentLength: response.ContentLength }
        : {}),
      ...(response.ContentType !== undefined
        ? { contentType: response.ContentType }
        : {}),
    };
  } catch (err: unknown) {
    if (isS3NotFoundError(err)) {
      return { exists: false };
    }
    throw err;
  }
}

function destroyStreamSafely(body: unknown): void {
  if (
    typeof body === 'object' &&
    body !== null &&
    'destroy' in body &&
    typeof (body as { destroy?: unknown }).destroy === 'function'
  ) {
    (body as { destroy: () => void }).destroy();
  }
}

export async function getPdfObjectBuffer(
  key: string,
  maxBytes: number,
): Promise<Buffer> {
  if (!Number.isInteger(maxBytes) || maxBytes <= 0) {
    throw new ValidationError('maxBytes must be a positive integer');
  }

  const env = getEnv();
  const response = await getS3Client().send(
    new GetObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: key,
    }),
  );

  if (
    response.ContentLength !== undefined &&
    response.ContentLength > maxBytes
  ) {
    destroyStreamSafely(response.Body);
    throw new ValidationError('PDF object exceeds maximum allowed byte size', {
      contentLength: response.ContentLength,
      maxBytes,
    });
  }

  const body = response.Body;
  if (!body || !(Symbol.asyncIterator in body)) {
    throw new ValidationError('S3 object response body is empty or unreadable');
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;

  try {
    for await (const rawChunk of body as AsyncIterable<Uint8Array | string>) {
      const chunk =
        typeof rawChunk === 'string'
          ? Buffer.from(rawChunk)
          : Buffer.from(rawChunk);

      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes) {
        destroyStreamSafely(body);
        throw new ValidationError(
          'PDF object stream exceeded maximum allowed byte size',
          { totalBytes, maxBytes },
        );
      }

      chunks.push(chunk);
    }
  } catch (err: unknown) {
    destroyStreamSafely(body);
    throw err;
  }

  return Buffer.concat(chunks, totalBytes);
}

export async function uploadPdfBuffer(
  key: string,
  buffer: Buffer,
): Promise<void> {
  const env = getEnv();

  await getS3Client().send(
    new PutObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: key,
      Body: buffer,
      ContentType: 'application/pdf',
      ContentLength: buffer.byteLength,
    }),
  );
}

export async function deletePdfObject(key: string): Promise<void> {
  const env = getEnv();

  await getS3Client().send(
    new DeleteObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: key,
    }),
  );
}