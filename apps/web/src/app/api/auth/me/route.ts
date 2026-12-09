import { requireAuth } from '../../../../lib/auth';
import {
  getCorrelationId,
  handleRouteError,
  jsonSuccess,
} from '../../../../lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const correlationId = getCorrelationId(request);

  try {
    const ctx = await requireAuth();

    return jsonSuccess(
      {
        user: ctx.user,
        organization: ctx.organization,
        role: ctx.role,
      },
      200,
    );
  } catch (err: unknown) {
    return handleRouteError(err, {
      correlationId,
      route: 'GET /api/auth/me',
    });
  }
}