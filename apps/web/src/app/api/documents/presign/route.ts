import { z } from 'zod';
import { enforceRateLimit } from '@clauseguard/infra';
import { requireAuth } from '../../../../lib/auth';
import { reserveQuotaAndPresignUpload } from '../../../../lib/documents';
import {
  assertSameOrigin,
  getCorrelationId,
  handleRouteError,
  jsonSuccess,
  parseJsonBody,
} from '../../../../lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PresignUploadSchema = z.object({
  filename: z.string().trim().min(1).max(240),
  mimeType: z.string().trim().min(1),
  sizeBytes: z.number().int().positive(),
});

export async function POST(request: Request) {
  const correlationId = getCorrelationId(request);
  let tenantId: string | undefined;
  let userId: string | undefined;

  try {
    assertSameOrigin(request);

    const ctx = await requireAuth({ minRole: 'MEMBER' });
    tenantId = ctx.organization.id;
    userId = ctx.user.id;

    await enforceRateLimit({
      key: `docs:presign:${ctx.user.id}`,
      limit: ctx.user.isDemoUser ? 10 : 30,
      windowSeconds: 900,
    });

    const input = await parseJsonBody(request, PresignUploadSchema);
    const result = await reserveQuotaAndPresignUpload({
      ctx,
      filename: input.filename,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
    });

    return jsonSuccess(result, 201);
  } catch (err: unknown) {
    return handleRouteError(err, {
      correlationId,
      route: 'POST /api/documents/presign',
      ...(tenantId !== undefined ? { tenantId } : {}),
      ...(userId !== undefined ? { userId } : {}),
    });
  }
}