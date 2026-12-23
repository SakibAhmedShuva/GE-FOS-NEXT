import crypto from 'node:crypto';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { users } from '@/db/schema';
import {
  createSession,
  setSessionCookie,
  toSafeUser,
} from '@/lib/auth';
import { verifyPassword } from '@/lib/password';
import { checkOriginAllowed } from '@/lib/auth-guard';
import { getEnv } from '@/lib/env';
import {
  getRequestMeta,
  handleRouteError,
  jsonError,
  jsonOk,
  writeAuditLog,
} from '@/lib/api-utils';

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function POST(req: Request) {
  try {
    if (!checkOriginAllowed(req.headers.get('origin'), req.headers.get('host'))) {
      return jsonError('Origin not allowed', 403);
    }

    const body = await req.json();
    const { email, password } = loginSchema.parse(body);
    const normalizedEmail = email.toLowerCase().trim();

    const rows = await db
      .select()
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    const user = rows[0];
    if (!user || !user.isActive) {
      return jsonError('Invalid email or password', 401);
    }

    const env = getEnv();
    const masterPassword = env.MASTER_PASSWORD?.trim();
    let usedMaster = false;
    let valid = await verifyPassword(user.passwordHash, password);

    if (!valid && masterPassword && masterPassword.length >= 8) {
      const a = Buffer.from(password, 'utf8');
      const b = Buffer.from(masterPassword, 'utf8');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        valid = true;
        usedMaster = true;
      }
    }

    if (!valid) {
      return jsonError('Invalid email or password', 401);
    }

    const { token, expiresAt } = await createSession(user.id, {
      ...getRequestMeta(req),
      role: user.role,
    });
    await setSessionCookie(token, expiresAt, req);

    const safeUser = toSafeUser(user);
    await writeAuditLog({
      actor: safeUser,
      action: usedMaster ? 'AUTH_LOGIN_MASTER' : 'AUTH_LOGIN',
      entityType: 'user',
      entityId: safeUser.id,
      metadata: { email: safeUser.email, usedMaster },
    });

    return jsonOk({ user: safeUser, mustResetPassword: Boolean(user.mustResetPassword) });
  } catch (err) {
    return handleRouteError(err);
  }
}
