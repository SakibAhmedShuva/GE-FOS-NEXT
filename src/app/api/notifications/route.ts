import { z } from 'zod';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { notifications } from '@/db/schema';
import { requireAuth } from '@/lib/auth-guard';
import { handleRouteError, jsonOk } from '@/lib/api-utils';

const markReadSchema = z.object({
  id: z.string().uuid().optional(),
  markAllRead: z.boolean().optional(),
});

export async function GET() {
  try {
    const actor = await requireAuth();
    const rows = await db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, actor.id))
      .orderBy(desc(notifications.createdAt))
      .limit(50);

    return jsonOk({ notifications: rows });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const actor = await requireAuth();
    const body = await req.json();
    const parsed = markReadSchema.parse(body);

    if (parsed.markAllRead) {
      await db
        .update(notifications)
        .set({ isRead: true })
        .where(eq(notifications.userId, actor.id));
      return jsonOk({ updated: true, scope: 'all' });
    }

    if (parsed.id) {
      await db
        .update(notifications)
        .set({ isRead: true })
        .where(
          and(
            eq(notifications.id, parsed.id),
            eq(notifications.userId, actor.id)
          )
        );
      return jsonOk({ updated: true, id: parsed.id });
    }

    return jsonOk({ updated: false });
  } catch (err) {
    return handleRouteError(err);
  }
}
