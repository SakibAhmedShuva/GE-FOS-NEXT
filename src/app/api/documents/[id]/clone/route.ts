import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/db';
import { auditLogs, documentItems, documents } from '@/db/schema';
import {
  assertDocumentAccess,
  requireRole,
  stripSensitiveFields,
} from '@/lib/auth-guard';
import { todayDhakaIso } from '@/lib/document-export-loader';
import {
  handleRouteError,
  isValidUuid,
  jsonError,
  jsonOk,
} from '@/lib/api-utils';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const cloneSchema = z.object({
  fullRef: z.string().trim().min(2).max(120),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireRole(['admin', 'bd_manager', 'sales_engineer', 'accounts']);
    const { id } = await context.params;
    if (!isValidUuid(id)) {
      return jsonError('Invalid document ID', 400);
    }

    await assertDocumentAccess(user, id, 'view');

    const parsed = cloneSchema.safeParse(await req.json());
    if (!parsed.success) {
      return jsonError('Invalid reference number', 400, parsed.error.flatten());
    }

    const [source] = await db
      .select()
      .from(documents)
      .where(eq(documents.id, id))
      .limit(1);

    if (!source) {
      return jsonError('Document not found', 404);
    }

    const sourceItems = await db
      .select()
      .from(documentItems)
      .where(eq(documentItems.documentId, source.id))
      .orderBy(asc(documentItems.sortOrder));

    const newRef = parsed.data.fullRef;
    const result = await db.transaction(async (tx) => {
      const [cloned] = await tx
        .insert(documents)
        .values({
          projectId: source.projectId,
          parentDocId: source.id,
          docType: source.docType,
          title: source.title,
          baseRef: newRef,
          version: 1,
          fullRef: newRef,
          status: 'draft',
          issueDate: todayDhakaIso(),
          sentAt: null,
          signatoryId: source.signatoryId,
          coverAssetId: source.coverAssetId,
          paymentTerm: source.paymentTerm,
          fxRate: source.fxRate,
          customsDutyPct: source.customsDutyPct,
          vatPct: source.vatPct,
          vatManual: source.vatManual,
          aitPct: source.aitPct,
          aitManual: source.aitManual,
          notes: source.notes,
          metadataJson: source.metadataJson,
          grandTotalUsd: source.grandTotalUsd,
          grandTotalBdt: source.grandTotalBdt,
          snapshotJson: null,
          createdById: user.id,
        })
        .returning();

      const insertedItems =
        sourceItems.length > 0
          ? await tx
              .insert(documentItems)
              .values(
                sourceItems.map((item) => ({
                  documentId: cloned!.id,
                  sectionName: item.sectionName,
                  sortOrder: item.sortOrder,
                  catalogItemId: item.catalogItemId,
                  itemCode: item.itemCode,
                  descriptionHtml: item.descriptionHtml,
                  hsCode: item.hsCode,
                  origin: item.origin,
                  netWeightKg: item.netWeightKg,
                  qty: item.qty,
                  unit: item.unit,
                  // Never clone supplier cost (`poUnitUsd`) for non-admins
                  poUnitUsd: user.role === 'admin' ? item.poUnitUsd : null,
                  foreignUnitUsd: item.foreignUnitUsd,
                  localUnitBdt: item.localUnitBdt,
                  installUnitBdt: item.installUnitBdt,
                  deliveredQty: '0.000',
                })),
              )
              .returning()
          : [];

      return { ...cloned!, items: insertedItems };
    });

    await db.insert(auditLogs).values({
      actorId: user.id,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'DOCUMENT_CLONED',
      entityType: 'document',
      entityId: result.id,
      metadata: { sourceDocumentId: source.id, fullRef: newRef },
    });

    return jsonOk({ document: stripSensitiveFields(result, user.role) }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
