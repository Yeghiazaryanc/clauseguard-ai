import { z } from 'zod';
import { enforceRateLimit } from '@clauseguard/infra';
import { ValidationError } from '@clauseguard/shared';
import { requireAuth } from '../../../../../lib/auth';
import { confirmUploadedDocument } from '../../../../../lib/documents';
import {
  assertSameOrigin,
  getCorrelationId,
  handleRouteError,
  jsonSuccess,
} from '../../../../../lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DocumentIdSchema = z.string().uuid('Invalid document ID');

interface RouteContext {
  params: Promise<{ id: string }>;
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
      key: `docs:confirm:${ctx.user.id}`,
      limit: 30,
      windowSeconds: 900,
    });

    const { id } = await context.params;
    const parsedId = DocumentIdSchema.safeParse(id);
    if (!parsedId.success) {
      throw new ValidationError('Invalid document ID');
    }

    const result = await confirmUploadedDocument({
      ctx,
      documentId: parsedId.data,
      correlationId,
    });

    return jsonSuccess(result, 200);
  } catch (err: unknown) {
    return handleRouteError(err, {
      correlationId,
      route: 'POST /api/documents/[id]/confirm',
      ...(tenantId !== undefined ? { tenantId } : {}),
      ...(userId !== undefined ? { userId } : {}),
    });
  }
}