import { createHmac, randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import type { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import {
  and,
  eq,
  getDb,
  or,
  gt,
  isNull,
  memberships,
  organizations,
  sessions,
  users,
} from '@clauseguard/db';
import {
  ForbiddenError,
  hasMinimumRole,
  UnauthorizedError,
  type OrgPlan,
  type OrgRole,
} from '@clauseguard/shared';
import { getEnv } from '@clauseguard/shared/env';

export const SESSION_COOKIE_NAME = 'cg_session';
export const STANDARD_SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
export const DEMO_SESSION_TTL_SECONDS = 60 * 60 * 24; // 24 hours
export const BCRYPT_ROUNDS = 12;

// Precomputed valid bcrypt hash ($2b$12$...) so missing-user login checks take constant time
export const DUMMY_PASSWORD_HASH =
  '$2b$12$C6UzMDM.H6dfI/f/IKcEeO7yK9fP1X3rQ8mN5vL2wJ4tB6yG8uK2e';

export interface SessionContext {
  sessionId: string;
  user: {
    id: string;
    email: string;
    name: string;
    isDemoUser: boolean;
  };
  organization: {
    id: string;
    name: string;
    slug: string;
    plan: OrgPlan;
    isDemo: boolean;
    docQuotaLimit: number;
    docQuotaUsed: number;
    queryQuotaLimit: number;
    queryQuotaUsed: number;
  };
  role: OrgRole;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyPassword(
  password: string,
  hash: string,
): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function hashSessionToken(rawToken: string): string {
  const { SESSION_SECRET } = getEnv();
  return createHmac('sha256', SESSION_SECRET).update(rawToken).digest('hex');
}

export async function createSession(
  userId: string,
  ttlSeconds: number,
): Promise<{ rawToken: string; expiresAt: Date }> {
  const rawToken = randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000);

  await getDb().insert(sessions).values({
    userId,
    tokenHash,
    expiresAt,
  });

  return { rawToken, expiresAt };
}

export function setSessionCookie(
  response: NextResponse,
  rawToken: string,
  expiresAt: Date,
): void {
  const env = getEnv();
  response.cookies.set(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.NODE_ENV === 'production',
    path: '/',
    expires: expiresAt,
  });
}

export function clearSessionCookie(response: NextResponse): void {
  const env = getEnv();
  response.cookies.set(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.NODE_ENV === 'production',
    path: '/',
    expires: new Date(0),
    maxAge: 0,
  });
}

export async function getSessionContext(): Promise<SessionContext | null> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!rawToken || rawToken.trim().length === 0) {
    return null;
  }

  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();
  const db = getDb();

  const rows = await db
    .select({
      sessionId: sessions.id,
      userId: users.id,
      email: users.email,
      name: users.name,
      isDemoUser: users.isDemoUser,
      orgId: organizations.id,
      orgName: organizations.name,
      orgSlug: organizations.slug,
      orgPlan: organizations.plan,
      orgIsDemo: organizations.isDemo,
      docQuotaLimit: organizations.docQuotaLimit,
      docQuotaUsed: organizations.docQuotaUsed,
      queryQuotaLimit: organizations.queryQuotaLimit,
      queryQuotaUsed: organizations.queryQuotaUsed,
      role: memberships.role,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .innerJoin(memberships, eq(memberships.userId, users.id))
    .innerJoin(organizations, eq(memberships.organizationId, organizations.id))
    .where(
      and(
        eq(sessions.tokenHash, tokenHash),
        gt(sessions.expiresAt, now),
        or(isNull(users.expiresAt), gt(users.expiresAt, now)),
      ),
    )
    .limit(1);

  const row = rows[0];
  if (!row) {
    return null;
  }

  return {
    sessionId: row.sessionId,
    user: {
      id: row.userId,
      email: row.email,
      name: row.name,
      isDemoUser: row.isDemoUser,
    },
    organization: {
      id: row.orgId,
      name: row.orgName,
      slug: row.orgSlug,
      plan: row.orgPlan,
      isDemo: row.orgIsDemo,
      docQuotaLimit: row.docQuotaLimit,
      docQuotaUsed: row.docQuotaUsed,
      queryQuotaLimit: row.queryQuotaLimit,
      queryQuotaUsed: row.queryQuotaUsed,
    },
    role: row.role,
  };
}

export interface RequireAuthOptions {
  minRole?: OrgRole;
}

export async function requireAuth(
  options?: RequireAuthOptions,
): Promise<SessionContext> {
  const ctx = await getSessionContext();
  if (!ctx) {
    throw new UnauthorizedError('Authentication required');
  }

  if (
    options?.minRole !== undefined &&
    !hasMinimumRole(ctx.role, options.minRole)
  ) {
    throw new ForbiddenError('Insufficient organization role permissions', {
      requiredRole: options.minRole,
      actualRole: ctx.role,
    });
  }

  return ctx;
}

export async function revokeSessionByRawToken(rawToken: string): Promise<void> {
  if (!rawToken || rawToken.trim().length === 0) {
    return;
  }

  const tokenHash = hashSessionToken(rawToken);
  await getDb().delete(sessions).where(eq(sessions.tokenHash, tokenHash));
}