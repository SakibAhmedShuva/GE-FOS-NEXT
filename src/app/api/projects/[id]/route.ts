import { z } from 'zod';
import { desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { clients, documents, projects, users } from '@/db/schema';
import {
  assertProjectAccess,
  requireAuth,
  requireRole,
  stripSensitiveFields,
} from '@/lib/auth-guard';
import {
  handleRouteError,
  isValidUuid,
  jsonError,
  jsonOk,
  writeAuditLog,
} from '@/lib/api-utils';

const patchProjectSchema = z.object({
  title: z.string().min(2).max(200).optional(),
  siteAddress: z.string().max(500).nullable().optional(),
  clientId: z.string().uuid().optional(),
  categories: z.array(z.enum(['FDS', 'FPS', 'FD', 'FC', 'MISC'])).optional(),
  status: z.enum(['active', 'on_hold', 'won', 'lost', 'archived']).optional(),
});

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAuth();
    const { id } = await context.params;
    if (!isValidUuid(id)) return jsonError('Invalid project ID', 400);

    await assertProjectAccess(actor, id, 'view');

    const rows = await db
      .select({
        project: projects,
        client: clients,
        ownerName: users.name,
      })
      .from(projects)
      .innerJoin(clients, eq(projects.clientId, clients.id))
      .innerJoin(users, eq(projects.ownerId, users.id))
      .where(eq(projects.id, id))
      .limit(1);

    const match = rows[0];
    if (!match) return jsonError('Project not found', 404);

    const projectDocs = await db
      .select()
      .from(documents)
      .where(eq(documents.projectId, id))
      .orderBy(desc(documents.updatedAt));

    return jsonOk({
      project: stripSensitiveFields(
        {
          ...match.project,
          clientName: match.client.name,
          client: match.client,
          ownerName: match.ownerName,
          documents: projectDocs,
        },
        actor.role
      ),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireRole(['admin', 'bd_manager', 'sales_engineer']);
    const { id } = await context.params;
    if (!isValidUuid(id)) return jsonError('Invalid project ID', 400);

    await assertProjectAccess(actor, id, 'edit');

    const body = await req.json();
    const parsed = patchProjectSchema.parse(body);

    const [updated] = await db
      .update(projects)
      .set({
        ...parsed,
        updatedAt: new Date(),
      })
      .where(eq(projects.id, id))
      .returning();

    if (!updated) return jsonError('Project not found', 404);

    await writeAuditLog({
      actor,
      action: 'PROJECT_UPDATED',
      entityType: 'project',
      entityId: id,
      metadata: parsed,
    });

    return jsonOk({ project: updated });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireRole(['admin', 'bd_manager']);
    const { id } = await context.params;
    if (!isValidUuid(id)) return jsonError('Invalid project ID', 400);

    const [deleted] = await db
      .delete(projects)
      .where(eq(projects.id, id))
      .returning({ id: projects.id, projectCode: projects.projectCode });

    if (!deleted) return jsonError('Project not found', 404);

    await writeAuditLog({
      actor,
      action: 'PROJECT_DELETED',
      entityType: 'project',
      entityId: id,
      metadata: { projectCode: deleted.projectCode },
    });

    return jsonOk({ deleted: true, id });
  } catch (err) {
    return handleRouteError(err);
  }
}
