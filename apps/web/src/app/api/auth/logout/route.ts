import { cookies } from 'next/headers';
import {
  clearSessionCookie,
  revokeSessionByRawToken,
  SESSION_COOKIE_NAME,
} from '../../../../lib/auth';
import {
  assertSameOrigin,
  getCorrelationId,
  handleRouteError,
  jsonSuccess,
} from '../../../../lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const correlationId = getCorrelationId(request);

  try {
    assertSameOrigin(request);

    const cookieStore = await cookies();
    const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (rawToken) {
      await revokeSessionByRawToken(rawToken);
    }

    const response = jsonSuccess({ ok: true }, 200);
    clearSessionCookie(response);
    return response;
  } catch (err: unknown) {
    return handleRouteError(err, {
      correlationId,
      route: 'POST /api/auth/logout',
    });
  }
}