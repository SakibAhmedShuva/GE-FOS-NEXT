import { z } from 'zod';
import { asc, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { documentItems, documents, signatories } from '@/db/schema';
import {
  assertDocumentAccess,
  requireRole,
  stripSensitiveFields,
} from '@/lib/auth-guard';
import {
  calculateDocumentTotals,
  determinePaymentTerm,
  formatPIDescription,
} from '@/lib/amoge-rules';
import { todayDhakaIso } from '@/lib/document-export-loader';
import {
  formatFullRef,
  generateDocBaseRef,
  handleRouteError,
  isValidUuid,
  jsonError,
  jsonOk,
  writeAuditLog,
} from '@/lib/api-utils';

const convertSchema = z
  .object({
    targetType: z.enum(['PI', 'PO', 'WO', 'CHALLAN', 'DN']).optional(),
    targetDocType: z.enum(['PI', 'PO', 'WO', 'CHALLAN', 'DN']).optional(),
    title: z.string().min(2).max(240).optional(),
  })
  .refine((v) => Boolean(v.targetType || v.targetDocType), {
    message: 'Please choose a document type to convert to.',
  });

/**
 * 1-Click Downstream Conversion: FO -> PI / PO / WO / CHALLAN / DN
 * - Strictly restricts FO -> PO to `admin` ONLY (prevents poUnitUsd leak to non-admins)
 * - Recalculates grandTotalUsd / grandTotalBdt from converted items
 */
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireRole([
      'admin',
      'bd_manager',
      'sales_engineer',
      'accounts',
    ]);
    const { id } = await context.params;
    if (!isValidUuid(id)) return jsonError('Invalid document ID', 400);

    await assertDocumentAccess(actor, id, 'view');

    const body = await req.json();
    const parsed = convertSchema.parse(body);
    const targetType = (parsed.targetType ?? parsed.targetDocType)!;

    // Supplier PO conversion is strictly ADMIN ONLY to protect supplier cost (`poUnitUsd`)
    if (targetType === 'PO' && actor.role !== 'admin') {
      return jsonError(
        'Only Admin users can generate Supplier POs with supplier cost pricing',
        403
      );
    }

    const [sourceDoc] = await db
      .select()
      .from(documents)
      .where(eq(documents.id, id))
      .limit(1);
    if (!sourceDoc) return jsonError('Source document not found', 404);

    const sourceItems = await db
      .select()
      .from(documentItems)
      .where(eq(documentItems.documentId, id))
      .orderBy(asc(documentItems.sortOrder));

    const defaultSigCode = targetType === 'PO' || targetType === 'WO' ? 'SHF' : 'RIF';
    const [sig] = await db
      .select({ id: signatories.id })
      .from(signatories)
      .where(eq(signatories.code, defaultSigCode))
      .limit(1);

    const countRes = await db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(documents)
      .where(eq(documents.docType, targetType));
    const seq = (countRes[0]?.cnt ?? 0) + 1;
    const baseRef = generateDocBaseRef(targetType, seq);
    const fullRef = formatFullRef(baseRef, 1);

    const mappedForInsert = sourceItems.map((it, idx) => {
      const nextForeign =
        targetType === 'PO' && it.poUnitUsd
          ? Number(it.poUnitUsd)
          : it.foreignUnitUsd !== null
            ? Number(it.foreignUnitUsd)
            : null;
      const nextLocal =
        targetType === 'PI'
          ? null
          : it.localUnitBdt !== null
            ? Number(it.localUnitBdt)
            : null;
      const nextInstall =
        targetType === 'PI'
          ? null
          : it.installUnitBdt !== null
            ? Number(it.installUnitBdt)
            : null;

      return {
        sectionName: it.sectionName,
        sortOrder: idx,
        catalogItemId: it.catalogItemId,
        itemCode: it.itemCode,
        descriptionHtml:
          targetType === 'PI'
            ? formatPIDescription({
                descriptionHtml: it.descriptionHtml,
                origin: it.origin,
              })
            : it.descriptionHtml,
        hsCode: it.hsCode,
        origin: it.origin,
        netWeightKg: it.netWeightKg ? Number(it.netWeightKg) : null,
        qty: Number(it.qty),
        unit: it.unit,
        poUnitUsd: actor.role === 'admin' && it.poUnitUsd ? Number(it.poUnitUsd) : null,
        foreignUnitUsd: nextForeign,
        localUnitBdt: nextLocal,
        installUnitBdt: nextInstall,
        deliveredQty: 0,
      };
    });

    const totals = calculateDocumentTotals(mappedForInsert);
    const paymentTerm = determinePaymentTerm(totals.foreignUsdTotal);

    const converted = await db.transaction(async (tx) => {
      const [newDoc] = await tx
        .insert(documents)
        .values({
          projectId: sourceDoc.projectId,
          parentDocId: sourceDoc.id,
          docType: targetType,
          baseRef,
          version: 1,
          fullRef,
          title: parsed.title?.trim() || `${targetType} — ${sourceDoc.title}`,
          status: 'draft',
          issueDate: todayDhakaIso(),
          sentAt: null,
          signatoryId: sig?.id ?? sourceDoc.signatoryId,
          coverAssetId: targetType === 'PI' ? sourceDoc.coverAssetId : null,
          paymentTerm,
          fxRate: sourceDoc.fxRate,
          customsDutyPct: sourceDoc.customsDutyPct,
          vatPct: sourceDoc.vatPct,
          vatManual: sourceDoc.vatManual,
          aitPct: sourceDoc.aitPct,
          aitManual: sourceDoc.aitManual,
          notes: sourceDoc.notes,
          grandTotalUsd: totals.foreignUsdTotal.toFixed(2),
          grandTotalBdt: (totals.localBdtTotal + totals.installBdtTotal).toFixed(2),
          createdById: actor.id,
        })
        .returning();

      const newItems =
        mappedForInsert.length > 0
          ? await tx
              .insert(documentItems)
              .values(
                mappedForInsert.map((it) => ({
                  documentId: newDoc!.id,
                  sectionName: it.sectionName,
                  sortOrder: it.sortOrder,
                  catalogItemId: it.catalogItemId,
                  itemCode: it.itemCode,
                  descriptionHtml: it.descriptionHtml,
                  hsCode: it.hsCode,
                  origin: it.origin,
            netWeightKg: it.netWeightKg !== null ? it.netWeightKg.toFixed(3) : null,
                  qty: it.qty.toFixed(3),
                  unit: it.unit,
            poUnitUsd: it.poUnitUsd !== null ? it.poUnitUsd.toFixed(2) : null,
                  foreignUnitUsd:
                    it.foreignUnitUsd !== null ? it.foreignUnitUsd.toFixed(2) : null,
                  localUnitBdt:
                    it.localUnitBdt !== null ? it.localUnitBdt.toFixed(2) : null,
                  installUnitBdt:
                    it.installUnitBdt !== null ? it.installUnitBdt.toFixed(2) : null,
                  deliveredQty: '0.000',
                }))
              )
              .returning()
          : [];

      return { ...newDoc!, items: newItems };
    });

    await writeAuditLog({
      actor,
      action: 'DOCUMENT_CONVERTED',
      entityType: 'document',
      entityId: converted.id,
      metadata: {
        fromId: sourceDoc.id,
        fromRef: sourceDoc.fullRef,
        toRef: converted.fullRef,
        targetType,
      },
    });

    return jsonOk({ document: stripSensitiveFields(converted, actor.role) }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
