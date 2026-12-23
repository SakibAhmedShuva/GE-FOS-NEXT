import crypto from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { cookies } from 'next/headers';
import { and, eq, gt } from 'drizzle-orm';
import { db } from '@/db';
import { sessions, users } from '@/db/schema';
import { getEnv } from '@/lib/env';
import type { SafeUser } from '@/types/amoge';

const SQL_UNLOCK_COOKIE_NAME = 'amoge_sql_unlock';

function getSigningKey(): Uint8Array {
  const raw = getEnv()
    .SESSION_SECRET.trim()
    .replace(/^(['"])(.*)\1$/, '$2');
  return new TextEncoder().encode(raw);
}

function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function toSafeUser(row: typeof users.$inferSelect): SafeUser {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    isActive: row.isActive,
    mustResetPassword: row.mustResetPassword,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function createSession(
  userId: string,
  meta?: { ipAddress?: string | null; userAgent?: string | null; role?: string }
): Promise<{ token: string; expiresAt: Date }> {
  const env = getEnv();
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + env.SESSION_TTL_HOURS * 3600 * 1000);

  let role = meta?.role;
  if (!role) {
    const [u] = await db.select({ role: users.role }).from(users).where(eq(users.id, userId)).limit(1);
    role = u?.role;
  }

  await db.insert(sessions).values({
    userId,
    tokenHash,
    expiresAt,
    ipAddress: meta?.ipAddress ?? null,
    userAgent: meta?.userAgent ?? null,
  });

  const signedJwt = await new SignJWT({ sub: userId, tok: rawToken, role })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
    .sign(getSigningKey());

  return { token: signedJwt, expiresAt };
}

export function shouldUseSecureCookie(req?: Request): boolean {
  if (req) {
    const fwdProto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
    if (fwdProto) return fwdProto === 'https';
    try {
      return new URL(req.url).protocol === 'https:';
    } catch {
      // fall through
    }
  }
  const env = getEnv();
  return env.NODE_ENV === 'production' && env.APP_URL.toLowerCase().startsWith('https://');
}

export async function setSessionCookie(
  token: string,
  expiresAt: Date,
  req?: Request
): Promise<void> {
  const env = getEnv();
  const cookieStore = await cookies();
  cookieStore.set(env.SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: shouldUseSecureCookie(req),
    sameSite: 'lax',
    path: '/',
    expires: expiresAt,
  });
}

export async function clearSessionCookie(req?: Request): Promise<void> {
  const env = getEnv();
  const cookieStore = await cookies();
  const secure = shouldUseSecureCookie(req);
  cookieStore.set(env.SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
  cookieStore.set(SQL_UNLOCK_COOKIE_NAME, '', {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
}

export async function destroySessionFromCookie(): Promise<void> {
  const env = getEnv();
  const cookieStore = await cookies();
  const jwtToken = cookieStore.get(env.SESSION_COOKIE_NAME)?.value;
  if (jwtToken) {
    try {
      const { payload } = await jwtVerify(jwtToken, getSigningKey());
      const rawToken = typeof payload.tok === 'string' ? payload.tok : null;
      if (rawToken) {
        await db
          .delete(sessions)
          .where(eq(sessions.tokenHash, hashSessionToken(rawToken)));
      }
    } catch {
      // Invalid or expired token; still clear cookie below
    }
  }
  await clearSessionCookie();
}

export async function getSessionUser(): Promise<SafeUser | null> {
  const env = getEnv();
  const cookieStore = await cookies();
  const jwtToken = cookieStore.get(env.SESSION_COOKIE_NAME)?.value;
  if (!jwtToken) return null;

  try {
    const { payload } = await jwtVerify(jwtToken, getSigningKey());
    const rawToken = typeof payload.tok === 'string' ? payload.tok : null;
    const sub = typeof payload.sub === 'string' ? payload.sub : null;
    if (!rawToken || !sub) return null;

    const tokenHash = hashSessionToken(rawToken);
    const now = new Date();
    const rows = await db
      .select({ user: users })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(
        and(
          eq(sessions.tokenHash, tokenHash),
          eq(sessions.userId, sub),
          gt(sessions.expiresAt, now),
          eq(users.isActive, true)
        )
      )
      .limit(1);

    const match = rows[0]?.user;
    if (!match) return null;
    return toSafeUser(match);
  } catch {
    return null;
  }
}

/**
 * Returns the current session's tokenHash and expiry so sensitive sub-features
 * (such as the Admin SQL Console) can bind a once-per-session re-auth token.
 */
export async function getCurrentSessionBinding(): Promise<{
  userId: string;
  tokenHash: string;
  exp: number;
} | null> {
  const env = getEnv();
  const cookieStore = await cookies();
  const jwtToken = cookieStore.get(env.SESSION_COOKIE_NAME)?.value;
  if (!jwtToken) return null;
  try {
    const { payload } = await jwtVerify(jwtToken, getSigningKey());
    const rawToken = typeof payload.tok === 'string' ? payload.tok : null;
    const sub = typeof payload.sub === 'string' ? payload.sub : null;
    const exp = typeof payload.exp === 'number' ? payload.exp : null;
    if (!rawToken || !sub || !exp) return null;
    return {
      userId: sub,
      tokenHash: hashSessionToken(rawToken),
      exp,
    };
  } catch {
    return null;
  }
}

export async function isAdminSqlUnlocked(userId: string): Promise<boolean> {
  const binding = await getCurrentSessionBinding();
  if (!binding || binding.userId !== userId) return false;
  const cookieStore = await cookies();
  const unlockToken = cookieStore.get(SQL_UNLOCK_COOKIE_NAME)?.value;
  if (!unlockToken) return false;
  try {
    const { payload } = await jwtVerify(unlockToken, getSigningKey(), {
      algorithms: ['HS256'],
    });
    return (
      payload.scope === 'admin_sql' &&
      payload.sub === userId &&
      payload.sh === binding.tokenHash
    );
  } catch {
    return false;
  }
}

export async function setAdminSqlUnlockCookie(
  userId: string,
  req?: Request
): Promise<boolean> {
  const binding = await getCurrentSessionBinding();
  if (!binding || binding.userId !== userId) return false;

  const signed = await new SignJWT({
    sub: userId,
    sh: binding.tokenHash,
    scope: 'admin_sql',
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(binding.exp)
    .sign(getSigningKey());

  const cookieStore = await cookies();
  cookieStore.set(SQL_UNLOCK_COOKIE_NAME, signed, {
    httpOnly: true,
    secure: shouldUseSecureCookie(req),
    sameSite: 'lax',
    path: '/',
    expires: new Date(binding.exp * 1000),
  });
  return true;
}
