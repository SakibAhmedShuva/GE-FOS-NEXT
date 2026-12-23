import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { documents, reviewRequests } from '@/db/schema';
import { requireRole } from '@/lib/auth-guard';
import {
  handleRouteError,
  isValidUuid,
  jsonError,
  jsonOk,
  pushNotification,
  writeAuditLog,
} from '@/lib/api-utils';

const decisionSchema = z.object({
  status: z.enum(['approved', 'changes_requested', 'rejected']),
  decisionNote: z.string().max(1000).nullable().optional(),
  reviewerComment: z.string().max(1000).nullable().optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireRole(['admin', 'bd_manager']);
    const { id } = await context.params;
    if (!isValidUuid(id)) return jsonError('Invalid review ID', 400);

    const body = await req.json();
    const parsed = decisionSchema.parse(body);
    const note = parsed.decisionNote ?? parsed.reviewerComment ?? null;

    const [existing] = await db
      .select()
      .from(reviewRequests)
      .where(eq(reviewRequests.id, id))
      .limit(1);
    if (!existing) return jsonError('Review request not found', 404);

    const now = new Date();
    const [updated] = await db.transaction(async (tx) => {
      const nextDocStatus = parsed.status === 'approved' ? 'approved' : 'draft';
      await tx
        .update(documents)
        .set({ status: nextDocStatus, updatedAt: now })
        .where(eq(documents.id, existing.documentId));

      return tx
        .update(reviewRequests)
        .set({
          status: parsed.status,
          reviewerId: actor.id,
          decisionNote: note,
          decidedAt: now,
          updatedAt: now,
        })
        .where(eq(reviewRequests.id, id))
        .returning();
    });

    await pushNotification({
      userId: existing.requestedById,
      type: 'review_decided',
      title: `Review ${parsed.status.replace('_', ' ')}`,
      body: note || `${actor.name} marked your review as ${parsed.status.replace('_', ' ')}.`,
      linkUrl: `/offers/${existing.documentId}`,
    });

    await writeAuditLog({
      actor,
      action: 'REVIEW_DECIDED',
      entityType: 'review_request',
      entityId: id,
      metadata: { status: parsed.status, documentId: existing.documentId },
    });

    return jsonOk({ review: updated });
  } catch (err) {
    return handleRouteError(err);
  }
}
