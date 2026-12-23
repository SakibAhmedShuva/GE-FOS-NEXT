import { z } from 'zod';
import { desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { documents, projects, reviewRequests, users } from '@/db/schema';
import { assertDocumentAccess, requireAuth, requireRole } from '@/lib/auth-guard';
import {
  handleRouteError,
  jsonError,
  jsonOk,
  pushNotification,
  writeAuditLog,
} from '@/lib/api-utils';

const createReviewSchema = z.object({
  documentId: z.string().uuid(),
  reviewerId: z.string().uuid().nullable().optional(),
  requestNote: z.string().max(1000).nullable().optional(),
  comment: z.string().max(1000).nullable().optional(),
});

export async function GET(req: Request) {
  try {
    const actor = await requireAuth();
    const { searchParams } = new URL(req.url);
    const scope = searchParams.get('scope') ?? (['admin', 'bd_manager'].includes(actor.role) ? 'all' : 'mine');

    const rows = await db
      .select({
        id: reviewRequests.id,
        documentId: reviewRequests.documentId,
        documentRef: documents.fullRef,
        documentTitle: documents.title,
        projectTitle: projects.title,
        requestedById: reviewRequests.requestedById,
        requestedByName: users.name,
        requesterName: users.name,
        requesterEmail: users.email,
        reviewerId: reviewRequests.reviewerId,
        status: reviewRequests.status,
        requestNote: reviewRequests.requestNote,
        comment: reviewRequests.requestNote,
        decisionNote: reviewRequests.decisionNote,
        reviewerComment: reviewRequests.decisionNote,
        decidedAt: reviewRequests.decidedAt,
        createdAt: reviewRequests.createdAt,
        updatedAt: reviewRequests.updatedAt,
      })
      .from(reviewRequests)
      .innerJoin(documents, eq(reviewRequests.documentId, documents.id))
      .innerJoin(projects, eq(documents.projectId, projects.id))
      .innerJoin(users, eq(reviewRequests.requestedById, users.id))
      .where(
        scope === 'all' && ['admin', 'bd_manager'].includes(actor.role)
          ? undefined
          : eq(reviewRequests.requestedById, actor.id)
      )
      .orderBy(desc(reviewRequests.createdAt))
      .limit(100);

    return jsonOk({ reviews: rows });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(req: Request) {
  try {
    const actor = await requireRole(['admin', 'bd_manager', 'sales_engineer']);
    const body = await req.json();
    const parsed = createReviewSchema.parse(body);

    await assertDocumentAccess(actor, parsed.documentId, 'edit');

    const [doc] = await db
      .select({ id: documents.id, fullRef: documents.fullRef, title: documents.title })
      .from(documents)
      .where(eq(documents.id, parsed.documentId))
      .limit(1);
    if (!doc) return jsonError('Document not found', 404);

    const note = parsed.requestNote ?? parsed.comment ?? null;

    const [created] = await db.transaction(async (tx) => {
      await tx
        .update(documents)
        .set({ status: 'in_review', updatedAt: new Date() })
        .where(eq(documents.id, doc.id));

      return tx
        .insert(reviewRequests)
        .values({
          documentId: doc.id,
          requestedById: actor.id,
          reviewerId: parsed.reviewerId ?? null,
          status: 'pending',
          requestNote: note,
        })
        .returning();
    });

    if (parsed.reviewerId) {
      await pushNotification({
        userId: parsed.reviewerId,
        type: 'review_requested',
        title: `Review requested: ${doc.fullRef}`,
        body: `${actor.name} requested approval for "${doc.title}".`,
        linkUrl: `/reviews`,
      });
    }

    await writeAuditLog({
      actor,
      action: 'REVIEW_REQUESTED',
      entityType: 'review_request',
      entityId: created!.id,
      metadata: { documentId: doc.id, fullRef: doc.fullRef },
    });

    return jsonOk({ review: created }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
