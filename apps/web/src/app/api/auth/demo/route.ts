import { randomBytes } from 'node:crypto';
import {
  eq,
  getDb,
  memberships,
  organizations,
  sessions,
  users,
} from '@clauseguard/db';
import { enforceRateLimit } from '@clauseguard/infra';
import {
  DEMO_SESSION_TTL_SECONDS,
  hashPassword,
  hashSessionToken,
  setSessionCookie,
} from '../../../../lib/auth';
import {
  assertSameOrigin,
  getClientIp,
  getCorrelationId,
  handleRouteError,
  jsonSuccess,
} from '../../../../lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DEMO_ORG_SLUG = 'clauseguard-demo';
const DEMO_ORG_NAME = 'ClauseGuard Demo Workspace';

export async function POST(request: Request) {
  const correlationId = getCorrelationId(request);

  try {
    assertSameOrigin(request);

    const ip = getClientIp(request);
    await enforceRateLimit({
      key: `auth:demo:${ip}`,
      limit: 10,
      windowSeconds: 3600,
    });

    const randomHex = randomBytes(6).toString('hex');
    const demoEmail = `demo_${randomHex}@demo.clauseguard.local`;
    const randomSecret = randomBytes(24).toString('hex');
    const passwordHash = await hashPassword(randomSecret);

    const rawToken = randomBytes(32).toString('base64url');
    const tokenHash = hashSessionToken(rawToken);
    const expiresAt = new Date(Date.now() + DEMO_SESSION_TTL_SECONDS * 1000);

    const result = await getDb().transaction(async (tx) => {
      await tx
        .insert(organizations)
        .values({
          name: DEMO_ORG_NAME,
          slug: DEMO_ORG_SLUG,
          plan: 'PRO',
          docQuotaLimit: 1000,
          docQuotaUsed: 0,
          queryQuotaLimit: 10000,
          queryQuotaUsed: 0,
          isDemo: true,
        })
        .onConflictDoNothing({ target: organizations.slug });

      const demoOrgs = await tx
        .select({
          id: organizations.id,
          name: organizations.name,
          slug: organizations.slug,
          plan: organizations.plan,
          isDemo: organizations.isDemo,
          docQuotaLimit: organizations.docQuotaLimit,
          docQuotaUsed: organizations.docQuotaUsed,
          queryQuotaLimit: organizations.queryQuotaLimit,
          queryQuotaUsed: organizations.queryQuotaUsed,
        })
        .from(organizations)
        .where(eq(organizations.slug, DEMO_ORG_SLUG))
        .limit(1);

      const demoOrg = demoOrgs[0];
      if (!demoOrg) {
        throw new Error('Failed to resolve ClauseGuard demo organization');
      }

      const [createdDemoUser] = await tx
        .insert(users)
        .values({
          email: demoEmail,
          passwordHash,
          name: 'Demo Reviewer',
          isDemoUser: true,
          expiresAt,
        })
        .returning({
          id: users.id,
          email: users.email,
          name: users.name,
          isDemoUser: users.isDemoUser,
        });

      if (!createdDemoUser) {
        throw new Error('Failed to create ephemeral demo user');
      }

      await tx.insert(memberships).values({
        userId: createdDemoUser.id,
        organizationId: demoOrg.id,
        role: 'MEMBER',
      });

      await tx.insert(sessions).values({
        userId: createdDemoUser.id,
        tokenHash,
        expiresAt,
      });

      return {
        user: createdDemoUser,
        organization: demoOrg,
        role: 'MEMBER' as const,
      };
    });

    const response = jsonSuccess(result, 200);
    setSessionCookie(response, rawToken, expiresAt);
    return response;
  } catch (err: unknown) {
    return handleRouteError(err, {
      correlationId,
      route: 'POST /api/auth/demo',
    });
  }
}