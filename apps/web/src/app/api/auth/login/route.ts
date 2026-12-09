import { z } from 'zod';
import {
  eq,
  getDb,
  memberships,
  organizations,
  users,
} from '@clauseguard/db';
import { enforceRateLimit } from '@clauseguard/infra';
import { UnauthorizedError } from '@clauseguard/shared';
import {
  createSession,
  DUMMY_PASSWORD_HASH,
  setSessionCookie,
  STANDARD_SESSION_TTL_SECONDS,
  verifyPassword,
} from '../../../../lib/auth';
import {
  assertSameOrigin,
  getClientIp,
  getCorrelationId,
  handleRouteError,
  jsonSuccess,
  parseJsonBody,
} from '../../../../lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const LoginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(1).max(128),
});

export async function POST(request: Request) {
  const correlationId = getCorrelationId(request);

  try {
    assertSameOrigin(request);

    const ip = getClientIp(request);
    await enforceRateLimit({
      key: `auth:login:${ip}`,
      limit: 10,
      windowSeconds: 900,
    });

    const input = await parseJsonBody(request, LoginSchema);
    const db = getDb();

    const foundUsers = await db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        passwordHash: users.passwordHash,
        isDemoUser: users.isDemoUser,
        expiresAt: users.expiresAt,
      })
      .from(users)
      .where(eq(users.email, input.email))
      .limit(1);

    const user = foundUsers[0];
    if (!user) {
      await verifyPassword(input.password, DUMMY_PASSWORD_HASH);
      throw new UnauthorizedError('Invalid email or password');
    }

    if (user.isDemoUser) {
      await verifyPassword(input.password, user.passwordHash);
      throw new UnauthorizedError('Invalid email or password');
    }

    if (user.expiresAt !== null && user.expiresAt <= new Date()) {
      throw new UnauthorizedError('Invalid email or password');
    }

    const passwordValid = await verifyPassword(
      input.password,
      user.passwordHash,
    );
    if (!passwordValid) {
      throw new UnauthorizedError('Invalid email or password');
    }

    const membershipRows = await db
      .select({
        role: memberships.role,
        orgId: organizations.id,
        orgName: organizations.name,
        orgSlug: organizations.slug,
        orgPlan: organizations.plan,
        orgIsDemo: organizations.isDemo,
        docQuotaLimit: organizations.docQuotaLimit,
        docQuotaUsed: organizations.docQuotaUsed,
        queryQuotaLimit: organizations.queryQuotaLimit,
        queryQuotaUsed: organizations.queryQuotaUsed,
      })
      .from(memberships)
      .innerJoin(organizations, eq(memberships.organizationId, organizations.id))
      .where(eq(memberships.userId, user.id))
      .limit(1);

    const primaryMembership = membershipRows[0];
    if (!primaryMembership) {
      throw new UnauthorizedError('Invalid email or password');
    }

    const { rawToken, expiresAt } = await createSession(
      user.id,
      STANDARD_SESSION_TTL_SECONDS,
    );

    const response = jsonSuccess(
      {
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          isDemoUser: user.isDemoUser,
        },
        organization: {
          id: primaryMembership.orgId,
          name: primaryMembership.orgName,
          slug: primaryMembership.orgSlug,
          plan: primaryMembership.orgPlan,
          isDemo: primaryMembership.orgIsDemo,
          docQuotaLimit: primaryMembership.docQuotaLimit,
          docQuotaUsed: primaryMembership.docQuotaUsed,
          queryQuotaLimit: primaryMembership.queryQuotaLimit,
          queryQuotaUsed: primaryMembership.queryQuotaUsed,
        },
        role: primaryMembership.role,
      },
      200,
    );

    setSessionCookie(response, rawToken, expiresAt);
    return response;
  } catch (err: unknown) {
    return handleRouteError(err, {
      correlationId,
      route: 'POST /api/auth/login',
    });
  }
}