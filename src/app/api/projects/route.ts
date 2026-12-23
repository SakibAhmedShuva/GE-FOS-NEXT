import { z } from 'zod';
import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { clients, documents, documentShares, projects, users } from '@/db/schema';
import { requireAuth, requireRole } from '@/lib/auth-guard';
import {
  handleRouteError,
  jsonError,
  jsonOk,
  writeAuditLog,
} from '@/lib/api-utils';

const createProjectSchema = z
  .object({
    title: z.string().min(2).max(200),
    clientId: z.string().uuid().optional(),
    clientName: z.string().min(2).max(200).optional(),
    clientAddress: z.string().max(500).optional().nullable(),
    siteAddress: z.string().max(500).optional().nullable(),
    categories: z.array(z.enum(['FDS', 'FPS', 'FD', 'FC', 'MISC'])).default(['FDS']),
    projectCode: z.string().min(2).max(40).optional(),
  })
  .refine((d) => Boolean(d.clientId || d.clientName), {
    message: 'Please select a client or enter a new client name.',
  });

function normalizeClientName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export async function GET(req: Request) {
  try {
    const actor = await requireAuth();
    const { searchParams } = new URL(req.url);
    const q = searchParams.get('q')?.trim() ?? '';

    const conditions = [];

    if (q) {
      conditions.push(
        or(
          ilike(projects.title, `%${q}%`),
          ilike(projects.projectCode, `%${q}%`),
          ilike(clients.name, `%${q}%`)
        )!
      );
    }

    // Scope projects for non-admin/non-manager users to owned or shared projects
    if (actor.role !== 'admin' && actor.role !== 'bd_manager') {
      const sharedDocs = await db
        .select({ projectId: documents.projectId })
        .from(documentShares)
        .innerJoin(documents, eq(documentShares.documentId, documents.id))
        .where(eq(documentShares.sharedWithUserId, actor.id));
      const sharedProjectIds = Array.from(new Set(sharedDocs.map((d) => d.projectId)));
      if (sharedProjectIds.length > 0) {
        conditions.push(
          or(
            eq(projects.ownerId, actor.id),
            inArray(projects.id, sharedProjectIds)
          )!
        );
      } else {
        conditions.push(eq(projects.ownerId, actor.id));
      }
    }

    const rows = await db
      .select({
        id: projects.id,
        projectCode: projects.projectCode,
        title: projects.title,
        siteAddress: projects.siteAddress,
        clientId: projects.clientId,
        clientName: clients.name,
        ownerId: projects.ownerId,
        ownerName: users.name,
        categories: projects.categories,
        status: projects.status,
        createdAt: projects.createdAt,
        updatedAt: projects.updatedAt,
        documentCount: sql<number>`(SELECT count(*)::int FROM ${documents} d WHERE d.project_id = ${projects.id})`,
      })
      .from(projects)
      .innerJoin(clients, eq(projects.clientId, clients.id))
      .innerJoin(users, eq(projects.ownerId, users.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(projects.updatedAt))
      .limit(100);

    return jsonOk({ projects: rows });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(req: Request) {
  try {
    const actor = await requireRole(['admin', 'bd_manager', 'sales_engineer']);
    const body = await req.json();
    const parsed = createProjectSchema.parse(body);

    let resolvedClientId = parsed.clientId;
    let resolvedClientName = parsed.clientName?.trim() ?? '';

    if (!resolvedClientId) {
      if (!resolvedClientName) {
        return jsonError('Client name or client ID is required', 400);
      }
      const norm = normalizeClientName(resolvedClientName);
      const [existingClient] = await db
        .select({ id: clients.id, name: clients.name })
        .from(clients)
        .where(eq(clients.normalizedName, norm))
        .limit(1);

      if (existingClient) {
        resolvedClientId = existingClient.id;
        resolvedClientName = existingClient.name;
      } else {
        const [newClient] = await db
          .insert(clients)
          .values({
            name: resolvedClientName,
            normalizedName: norm,
            address: parsed.clientAddress?.trim() || parsed.siteAddress?.trim() || '',
          })
          .returning({ id: clients.id, name: clients.name });
        resolvedClientId = newClient!.id;
        resolvedClientName = newClient!.name;
      }
    } else {
      const [existingClient] = await db
        .select({ id: clients.id, name: clients.name })
        .from(clients)
        .where(eq(clients.id, resolvedClientId))
        .limit(1);
      if (!existingClient) return jsonError('Client not found', 404);
      resolvedClientName = existingClient.name;
    }

    const year = new Date().getUTCFullYear();
    const countRes = await db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(projects);
    const seq = (countRes[0]?.cnt ?? 0) + 1;
    const projectCode =
      parsed.projectCode?.trim() || `PRJ-${year}-${String(seq).padStart(4, '0')}`;

    const [created] = await db
      .insert(projects)
      .values({
        projectCode,
        title: parsed.title.trim(),
        clientId: resolvedClientId,
        siteAddress: parsed.siteAddress?.trim() || null,
        ownerId: actor.id,
        categories: parsed.categories,
        status: 'active',
      })
      .returning();

    await writeAuditLog({
      actor,
      action: 'PROJECT_CREATED',
      entityType: 'project',
      entityId: created!.id,
      metadata: { projectCode: created!.projectCode, title: created!.title },
    });

    return jsonOk(
      {
        project: {
          ...created!,
          clientName: resolvedClientName,
          ownerName: actor.name,
          documentCount: 0,
        },
      },
      201
    );
  } catch (err) {
    return handleRouteError(err);
  }
}
