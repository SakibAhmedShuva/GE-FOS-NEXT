import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { sessions, users } from '@/db/schema';
import { hashPassword, verifyPassword } from '@/lib/password';
import { requireAuth } from '@/lib/auth-guard';
import {
  handleRouteError,
  jsonError,
  jsonOk,
  writeAuditLog,
} from '@/lib/api-utils';

const resetSchema = z.object({
  currentPassword: z.string().min(1).optional(),
  newPassword: z
    .string()
    .min(8, 'New password must be at least 8 characters')
    .max(128),
  targetUserId: z.string().uuid().optional(),
});

export async function POST(req: Request) {
  try {
    const actor = await requireAuth();
    const body = await req.json();
    const parsed = resetSchema.parse(body);

    const isAdminOverride =
      parsed.targetUserId && parsed.targetUserId !== actor.id;

    if (isAdminOverride && actor.role !== 'admin') {
      return jsonError('Only admins can reset another user password', 403);
    }

    const targetId = parsed.targetUserId ?? actor.id;
    const rows = await db
      .select()
      .from(users)
      .where(eq(users.id, targetId))
      .limit(1);

    const target = rows[0];
    if (!target) {
      return jsonError('User not found', 404);
    }

    if (!isAdminOverride) {
      if (!parsed.currentPassword) {
        return jsonError('Current password is required', 400);
      }
      const ok = await verifyPassword(target.passwordHash, parsed.currentPassword);
      if (!ok) {
        return jsonError('Current password is incorrect', 401);
      }
    }

    const newHash = await hashPassword(parsed.newPassword);
    await db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          passwordHash: newHash,
          mustResetPassword: isAdminOverride ? true : false,
          updatedAt: new Date(),
        })
        .where(eq(users.id, target.id));

      // Revoke all existing sessions for the target user on password change
      await tx.delete(sessions).where(eq(sessions.userId, target.id));
    });

    await writeAuditLog({
      actor,
      action: isAdminOverride ? 'AUTH_ADMIN_RESET_PASSWORD' : 'AUTH_PASSWORD_CHANGED',
      entityType: 'user',
      entityId: target.id,
      metadata: { sessionsRevoked: true },
    });

    return jsonOk({ reset: true });
  } catch (err) {
    return handleRouteError(err);
  }
}
