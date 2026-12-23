import { asc, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { documentItems, documents } from '@/db/schema';
import {
  assertDocumentAccess,
  requireRole,
  stripSensitiveFields,
} from '@/lib/auth-guard';
import { assertCanCreateRevision } from '@/lib/amoge-rules';
import { todayDhakaIso } from '@/lib/document-export-loader';
import {
  formatFullRef,
  handleRouteError,
  isValidUuid,
  jsonError,
  jsonOk,
  writeAuditLog,
} from '@/lib/api-utils';

/**
 * Creates a new revision (V2, V3, ...) ONLY if the prior version has been explicitly marked Sent.
 */
export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireRole(['admin', 'bd_manager', 'sales_engineer']);
    const { id } = await context.params;
    if (!isValidUuid(id)) return jsonError('Invalid document ID', 400);

    await assertDocumentAccess(actor, id, 'edit');

    const [sourceDoc] = await db
      .select()
      .from(documents)
      .where(eq(documents.id, id))
      .limit(1);
    if (!sourceDoc) return jsonError('Document not found', 404);

    try {
      assertCanCreateRevision(sourceDoc);
    } catch (ruleErr) {
      return jsonError(
        ruleErr instanceof Error ? ruleErr.message : 'Revision not allowed on unsent draft',
        409
      );
    }

    const maxVerRes = await db
      .select({ maxVer: sql<number>`COALESCE(MAX(${documents.version}), 1)::int` })
      .from(documents)
      .where(eq(documents.baseRef, sourceDoc.baseRef));
    const nextVersion = (maxVerRes[0]?.maxVer ?? sourceDoc.version) + 1;
    const fullRef = formatFullRef(sourceDoc.baseRef, nextVersion);

    const sourceItems = await db
      .select()
      .from(documentItems)
      .where(eq(documentItems.documentId, id))
      .orderBy(asc(documentItems.sortOrder));

    const revised = await db.transaction(async (tx) => {
      const [newDoc] = await tx
        .insert(documents)
        .values({
          projectId: sourceDoc.projectId,
          parentDocId: sourceDoc.id,
          docType: sourceDoc.docType,
          baseRef: sourceDoc.baseRef,
          version: nextVersion,
          fullRef,
          title: sourceDoc.title,
          status: 'draft',
          issueDate: todayDhakaIso(),
          sentAt: null,
          signatoryId: sourceDoc.signatoryId,
          coverAssetId: sourceDoc.coverAssetId,
          paymentTerm: sourceDoc.paymentTerm,
          fxRate: sourceDoc.fxRate,
          customsDutyPct: sourceDoc.customsDutyPct,
          vatPct: sourceDoc.vatPct,
          vatManual: sourceDoc.vatManual,
          aitPct: sourceDoc.aitPct,
          aitManual: sourceDoc.aitManual,
          notes: sourceDoc.notes,
          metadataJson: sourceDoc.metadataJson,
          grandTotalUsd: sourceDoc.grandTotalUsd,
          grandTotalBdt: sourceDoc.grandTotalBdt,
          snapshotJson: null,
          createdById: actor.id,
        })
        .returning();

      const copiedItems =
        sourceItems.length > 0
          ? await tx
              .insert(documentItems)
              .values(
                sourceItems.map((it) => ({
                  documentId: newDoc!.id,
                  sectionName: it.sectionName,
                  sortOrder: it.sortOrder,
                  catalogItemId: it.catalogItemId,
                  itemCode: it.itemCode,
                  descriptionHtml: it.descriptionHtml,
                  hsCode: it.hsCode,
                  origin: it.origin,
                  netWeightKg: it.netWeightKg,
                  qty: it.qty,
                  unit: it.unit,
                  poUnitUsd: it.poUnitUsd,
                  foreignUnitUsd: it.foreignUnitUsd,
                  localUnitBdt: it.localUnitBdt,
                  installUnitBdt: it.installUnitBdt,
                  deliveredQty: '0.000',
                }))
              )
              .returning()
          : [];

      return { ...newDoc!, items: copiedItems };
    });

    await writeAuditLog({
      actor,
      action: 'DOCUMENT_REVISED',
      entityType: 'document',
      entityId: revised.id,
      metadata: {
        fromRef: sourceDoc.fullRef,
        toRef: revised.fullRef,
        version: nextVersion,
      },
    });

    return jsonOk({ document: stripSensitiveFields(revised, actor.role) }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
