import { z } from 'zod';
import { enforceRateLimit } from '@clauseguard/infra';
import { ValidationError } from '@clauseguard/shared';
import { requireAuth } from '@/lib/auth';
import {
  assertSameOrigin,
  getCorrelationId,
  handleRouteError,
  jsonSuccess,
  parseJsonBody,
} from '@/lib/http';
import { askDocumentQuestion } from '@/lib/rag';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DocumentIdSchema = z.string().uuid('Invalid document ID');

const AskQuestionSchema = z.object({
  question: z
    .string()
    .trim()
    .min(3, 'Question must be at least 3 characters')
    .max(1000, 'Question must not exceed 1000 characters'),
});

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
      key: `docs:ask:${ctx.user.id}`,
      limit: ctx.user.isDemoUser ? 15 : 30,
      windowSeconds: 300,
    });

    const { id } = await context.params;
    const parsedId = DocumentIdSchema.safeParse(id);
    if (!parsedId.success) {
      throw new ValidationError('Invalid document ID');
    }

    const input = await parseJsonBody(request, AskQuestionSchema);

    const result = await askDocumentQuestion({
      ctx,
      documentId: parsedId.data,
      question: input.question,
      correlationId,
    });

    return jsonSuccess(result, 200);
  } catch (err: unknown) {
    return handleRouteError(err, {
      correlationId,
      route: 'POST /api/documents/[id]/ask',
      ...(tenantId !== undefined ? { tenantId } : {}),
      ...(userId !== undefined ? { userId } : {}),
    });
  }
}
