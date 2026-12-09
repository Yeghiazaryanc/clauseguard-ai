import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import {
  eq,
  getDb,
  memberships,
  organizations,
  sessions,
  users,
} from '@clauseguard/db';
import { enforceRateLimit } from '@clauseguard/infra';
import { ConflictError, PLAN_LIMITS } from '@clauseguard/shared';
import {
  hashPassword,
  hashSessionToken,
  setSessionCookie,
  STANDARD_SESSION_TTL_SECONDS,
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

const RegisterSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(8).max(128),
  organizationName: z.string().trim().min(2).max(80),
});

function buildUniqueSlug(organizationName: string): string {
  const baseSlug = organizationName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const suffix = randomBytes(3).toString('hex');
  return `${baseSlug || 'workspace'}-${suffix}`;
}

export async function POST(request: Request) {
  const correlationId = getCorrelationId(request);

  try {
    assertSameOrigin(request);

    const ip = getClientIp(request);
    await enforceRateLimit({
      key: `auth:register:${ip}`,
      limit: 5,
      windowSeconds: 900,
    });

    const input = await parseJsonBody(request, RegisterSchema);
    const passwordHash = await hashPassword(input.password);
    const rawToken = randomBytes(32).toString('base64url');
    const tokenHash = hashSessionToken(rawToken);
    const expiresAt = new Date(
      Date.now() + STANDARD_SESSION_TTL_SECONDS * 1000,
    );
    const orgSlug = buildUniqueSlug(input.organizationName);

    const created = await getDb().transaction(async (tx) => {
      const existing = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, input.email))
        .limit(1);

      if (existing.length > 0) {
        throw new ConflictError('An account with this email already exists');
      }

      const [createdUser] = await tx
        .insert(users)
        .values({
          email: input.email,
          passwordHash,
          name: input.name,
          isDemoUser: false,
          expiresAt: null,
        })
        .returning({
          id: users.id,
          email: users.email,
          name: users.name,
          isDemoUser: users.isDemoUser,
        });

      if (!createdUser) {
        throw new Error('Failed to create user record');
      }

      const [createdOrg] = await tx
        .insert(organizations)
        .values({
          name: input.organizationName,
          slug: orgSlug,
          plan: 'FREE',
          docQuotaLimit: PLAN_LIMITS.FREE.docQuotaLimit,
          docQuotaUsed: 0,
          queryQuotaLimit: PLAN_LIMITS.FREE.queryQuotaLimit,
          queryQuotaUsed: 0,
          isDemo: false,
        })
        .returning({
          id: organizations.id,
          name: organizations.name,
          slug: organizations.slug,
          plan: organizations.plan,
          isDemo: organizations.isDemo,
          docQuotaLimit: organizations.docQuotaLimit,
          docQuotaUsed: organizations.docQuotaUsed,
          queryQuotaLimit: organizations.queryQuotaLimit,
          queryQuotaUsed: organizations.queryQuotaUsed,
        });

      if (!createdOrg) {
        throw new Error('Failed to create organization record');
      }

      await tx.insert(memberships).values({
        userId: createdUser.id,
        organizationId: createdOrg.id,
        role: 'OWNER',
      });

      await tx.insert(sessions).values({
        userId: createdUser.id,
        tokenHash,
        expiresAt,
      });

      return {
        user: createdUser,
        organization: createdOrg,
        role: 'OWNER' as const,
      };
    });

    const response = jsonSuccess(created, 201);
    setSessionCookie(response, rawToken, expiresAt);
    return response;
  } catch (err: unknown) {
    return handleRouteError(err, {
      correlationId,
      route: 'POST /api/auth/register',
    });
  }
}