import { requireAuth } from '../../../lib/auth';
import {
  ensureDemoSeeded,
  listOrganizationDocuments,
} from '../../../lib/documents';
import {
  getCorrelationId,
  handleRouteError,
  jsonSuccess,
} from '../../../lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const correlationId = getCorrelationId(request);
  let tenantId: string | undefined;
  let userId: string | undefined;

  try {
    const ctx = await requireAuth();
    tenantId = ctx.organization.id;
    userId = ctx.user.id;

    if (ctx.organization.isDemo) {
      await ensureDemoSeeded(ctx.organization.id);
    }

    const result = await listOrganizationDocuments(ctx);

    return jsonSuccess(
      {
        documents: result.documents,
        quota: result.quota,
        organization: {
          id: ctx.organization.id,
          name: ctx.organization.name,
          slug: ctx.organization.slug,
          plan: result.quota.plan,
          isDemo: ctx.organization.isDemo,
        },
      },
      200,
    );
  } catch (err: unknown) {
    return handleRouteError(err, {
      correlationId,
      route: 'GET /api/documents',
      ...(tenantId !== undefined ? { tenantId } : {}),
      ...(userId !== undefined ? { userId } : {}),
    });
  }
}