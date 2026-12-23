import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { auditLogs, users } from '@/db/schema';
import { requireRole } from '@/lib/auth-guard';
import { handleRouteError, jsonOk } from '@/lib/api-utils';

export async function GET(req: Request) {
  try {
    await requireRole(['admin']);
    const { searchParams } = new URL(req.url);
    const entityType = searchParams.get('entityType')?.trim();
    const action = searchParams.get('action')?.trim();
    const limit = Math.min(Math.max(Number(searchParams.get('limit') ?? 100), 1), 500);

    const conditions = [];
    if (entityType) conditions.push(eq(auditLogs.entityType, entityType));
    if (action) conditions.push(eq(auditLogs.action, action));

    const rows = await db
      .select({
        id: auditLogs.id,
        actorId: auditLogs.actorId,
        actorName: users.name,
        actorEmail: auditLogs.actorEmail,
        actorRole: auditLogs.actorRole,
        action: auditLogs.action,
        entityType: auditLogs.entityType,
        entityId: auditLogs.entityId,
        metadata: auditLogs.metadata,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .leftJoin(users, eq(auditLogs.actorId, users.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(auditLogs.createdAt))
      .limit(limit);

    const logs = rows.map((r) => {
      const meta = (r.metadata ?? {}) as Record<string, unknown>;
      const refCandidate =
        (typeof meta.fullRef === 'string' && meta.fullRef) ||
        (typeof meta.projectCode === 'string' && meta.projectCode) ||
        r.entityId ||
        r.entityType;
      return {
        id: r.id,
        actorId: r.actorId,
        actorName: r.actorName || r.actorEmail,
        actorEmail: r.actorEmail,
        actorRole: r.actorRole,
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        entityRef: refCandidate,
        details: Object.keys(meta).length > 0 ? JSON.stringify(meta) : r.entityType,
        metadata: meta,
        createdAt: r.createdAt,
      };
    });

    return jsonOk({ logs });
  } catch (err) {
    return handleRouteError(err);
  }
}
