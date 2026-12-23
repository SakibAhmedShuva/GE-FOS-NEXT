import { eq } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/db';
import {
  documents,
  documentShares,
  projects,
  users,
} from '@/db/schema';
import { assertProjectAccess, requireRole } from '@/lib/auth-guard';
import {
  handleRouteError,
  isValidUuid,
  jsonError,
  jsonOk,
  pushNotification,
  writeAuditLog,
} from '@/lib/api-utils';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const shareSchema = z.object({
  email: z.string().trim().email(),
  access: z.enum(['view', 'edit']).default('view'),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireRole(['admin', 'bd_manager', 'sales_engineer']);
    const { id } = await context.params;
    if (!isValidUuid(id)) {
      return jsonError('Invalid project ID', 400);
    }

    // Strict RBAC + ownership check: prevents viewers or unrelated users from self-granting access
    await assertProjectAccess(actor, id, 'edit');

    const parsed = shareSchema.safeParse(await req.json());
    if (!parsed.success) {
      return jsonError('Please enter a valid teammate email and permission level.', 400, parsed.error.flatten());
    }

    const [project] = await db
      .select()
      .from(projects)
      .where(eq(projects.id, id))
      .limit(1);

    if (!project) {
      return jsonError('Project not found', 404);
    }

    const [targetUser] = await db
      .select({ id: users.id, email: users.email, name: users.name, isActive: users.isActive })
      .from(users)
      .where(eq(users.email, parsed.data.email.toLowerCase()))
      .limit(1);

    if (!targetUser || !targetUser.isActive) {
      return jsonError(`No active user found with email ${parsed.data.email}`, 404);
    }

    const projectDocs = await db
      .select({ id: documents.id })
      .from(documents)
      .where(eq(documents.projectId, project.id));

    await db.transaction(async (tx) => {
      for (const d of projectDocs) {
        await tx
          .insert(documentShares)
          .values({
            documentId: d.id,
            sharedWithUserId: targetUser.id,
            permission: parsed.data.access,
            sharedById: actor.id,
          })
          .onConflictDoUpdate({
            target: [documentShares.documentId, documentShares.sharedWithUserId],
            set: { permission: parsed.data.access, sharedById: actor.id },
          });
      }
    });

    await pushNotification({
      userId: targetUser.id,
      type: 'project_shared',
      title: `Project shared: ${project.title}`,
      body: `${actor.name} granted you ${parsed.data.access} access to ${project.projectCode}.`,
      linkUrl: `/projects/${project.id}`,
    });

    await writeAuditLog({
      actor,
      action: 'PROJECT_SHARED',
      entityType: 'project',
      entityId: project.id,
      metadata: {
        sharedWithEmail: targetUser.email,
        access: parsed.data.access,
        documentCount: projectDocs.length,
      },
    });

    return jsonOk({
      shared: true,
      email: targetUser.email,
      access: parsed.data.access,
      documentCount: projectDocs.length,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
