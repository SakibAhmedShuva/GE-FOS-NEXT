import { z } from 'zod';
import { asc, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { documentItems, documents } from '@/db/schema';
import {
  assertDocumentAccess,
  requireAuth,
  requireRole,
  stripSensitiveFields,
} from '@/lib/auth-guard';
import { sanitizeBoqHtml } from '@/lib/html-sanitize';
import { calculateDocumentTotals } from '@/lib/amoge-rules';
import {
  handleRouteError,
  isValidUuid,
  jsonError,
  jsonOk,
  writeAuditLog,
} from '@/lib/api-utils';
import { documentItemInputSchema } from '../route';

const patchDocSchema = z
  .object({
    title: z.string().min(2).max(240).optional(),
    issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    signatoryId: z.string().uuid().nullable().optional(),
    coverAssetId: z.string().uuid().nullable().optional(),
    paymentTerm: z.enum(['LC_AT_SIGHT', 'ADVANCE_TT']).optional(),
    paymentTermOverride: z.enum(['LC_AT_SIGHT', 'ADVANCE_TT']).nullable().optional(),
    fxRate: z.number().positive().optional(),
    customsDutyPct: z.number().nonnegative().optional(),
    vatPct: z.number().nonnegative().optional(),
    vatManual: z.boolean().optional(),
    vatMode: z.enum(['auto', 'manual']).optional(),
    vatManualAmount: z.number().nonnegative().optional(),
    aitPct: z.number().nonnegative().optional(),
    aitManual: z.boolean().optional(),
    aitMode: z.enum(['auto', 'manual']).optional(),
    aitManualAmount: z.number().nonnegative().optional(),
    globalMarkupPct: z.number().optional(),
    roundingMode: z.enum(['none', 'whole', 'half', 'ten']).optional(),
    // PO / WO / DN / PI extended domain fields persisted into metadataJson
    supplierName: z.string().max(240).nullable().optional(),
    supplierAddress: z.string().max(500).nullable().optional(),
    supplierContact: z.string().max(240).nullable().optional(),
    subcontractorName: z.string().max(240).nullable().optional(),
    woMilestones: z
      .array(
        z.object({
          title: z.string(),
          percentage: z.number(),
          dueDate: z.string().optional(),
        }),
      )
      .optional(),
    dnMilestonePct: z.number().min(0).max(100).optional(),
    dnBillAmountBdt: z.number().nonnegative().optional(),
    dnBillNo: z.string().max(120).optional(),
    freightForeignUsd: z.number().nonnegative().optional(),
    useFreight: z.boolean().optional(),
    countryOfOrigin: z.string().max(120).optional(),
    portOfShipment: z.string().max(160).optional(),
    portOfDelivery: z.string().max(160).optional(),
    status: z
      .enum(['draft', 'in_review', 'approved', 'sent', 'delivered', 'cancelled'])
      .optional(),
    notes: z.string().max(2000).nullable().optional(),
    items: z.array(documentItemInputSchema).optional(),
  })
  .passthrough();

const METADATA_KEYS = [
  'paymentTermOverride',
  'vatMode',
  'vatManualAmount',
  'aitMode',
  'aitManualAmount',
  'globalMarkupPct',
  'roundingMode',
  'supplierName',
  'supplierAddress',
  'supplierContact',
  'subcontractorName',
  'woMilestones',
  'dnMilestonePct',
  'dnBillAmountBdt',
  'dnBillNo',
  'freightForeignUsd',
  'useFreight',
  'countryOfOrigin',
  'portOfShipment',
  'portOfDelivery',
] as const;

function hydrateDocumentResponse(
  doc: typeof documents.$inferSelect,
  items: (typeof documentItems.$inferSelect)[],
) {
  const meta = (doc.metadataJson ?? {}) as Record<string, unknown>;
  return {
    ...meta,
    ...doc,
    items: items.map((it) => ({
      ...it,
      qty: Number(it.qty),
      poUnitUsd: it.poUnitUsd !== null ? Number(it.poUnitUsd) : null,
      foreignUnitUsd: it.foreignUnitUsd !== null ? Number(it.foreignUnitUsd) : null,
      localUnitBdt: it.localUnitBdt !== null ? Number(it.localUnitBdt) : null,
      installUnitBdt: it.installUnitBdt !== null ? Number(it.installUnitBdt) : null,
      netWeightKg: it.netWeightKg !== null ? Number(it.netWeightKg) : null,
      deliveredQty: Number(it.deliveredQty ?? 0),
      previouslyDeliveredQty: Number(it.deliveredQty ?? 0),
    })),
  };
}

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAuth();
    const { id } = await context.params;
    if (!isValidUuid(id)) return jsonError('Invalid document ID', 400);

    await assertDocumentAccess(actor, id, 'view');

    const [doc] = await db
      .select()
      .from(documents)
      .where(eq(documents.id, id))
      .limit(1);

    if (!doc) return jsonError('Document not found', 404);

    const items = await db
      .select()
      .from(documentItems)
      .where(eq(documentItems.documentId, id))
      .orderBy(asc(documentItems.sortOrder));

    const hydrated = hydrateDocumentResponse(doc, items);

    // Include DN Summary ledger for Demand Note documents
    let ledger: Array<Record<string, unknown>> | undefined;
    if (doc.docType === 'DN') {
      const dnDocs = await db
        .select()
        .from(documents)
        .where(eq(documents.docType, 'DN'))
        .orderBy(desc(documents.createdAt))
        .limit(100);
      ledger = dnDocs.map((d) => {
        const m = (d.metadataJson ?? {}) as Record<string, unknown>;
        return {
          id: d.id,
          fullRef: d.fullRef,
          issueDate: d.issueDate,
          title: d.title,
          dnBillNo: m.dnBillNo ?? d.fullRef,
          dnMilestonePct: m.dnMilestonePct ?? 0,
          amountBdt: Number(m.dnBillAmountBdt ?? d.grandTotalBdt ?? 0),
          status: d.status,
        };
      });
    }

    return jsonOk({
      document: stripSensitiveFields(hydrated, actor.role),
      ...(ledger ? { ledger } : {}),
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
    const actor = await requireRole([
      'admin',
      'bd_manager',
      'sales_engineer',
      'accounts',
    ]);
    const { id } = await context.params;
    if (!isValidUuid(id)) return jsonError('Invalid document ID', 400);

    await assertDocumentAccess(actor, id, 'edit');

    const [existing] = await db
      .select()
      .from(documents)
      .where(eq(documents.id, id))
      .limit(1);
    if (!existing) return jsonError('Document not found', 404);

    // Enforce Sent-Document Immutability (must create V2/V3 revision instead)
    if (existing.sentAt !== null || existing.status === 'sent' || existing.status === 'delivered') {
      return jsonError(
        `Document ${existing.fullRef} has already been sent and is immutable. Create a new revision (V${existing.version + 1}) instead.`,
        409,
      );
    }

    const body = await req.json();
    const parsed = patchDocSchema.parse(body);

    // Merge extended domain fields into metadataJson
    const nextMetadata: Record<string, unknown> = {
      ...((existing.metadataJson ?? {}) as Record<string, unknown>),
    };
    for (const key of METADATA_KEYS) {
      if (parsed[key] !== undefined) {
        nextMetadata[key] = parsed[key];
      }
    }

    const updatedResult = await db.transaction(async (tx) => {
      let grandTotalUsd = existing.grandTotalUsd;
      let grandTotalBdt = existing.grandTotalBdt;
      let nextItems: (typeof documentItems.$inferSelect)[];

      if (parsed.items !== undefined) {
        const sanitized = parsed.items.map((it, idx) => ({
          ...it,
          sortOrder: idx,
          descriptionHtml: sanitizeBoqHtml(it.descriptionHtml),
        }));

        const existingItems = await tx
          .select()
          .from(documentItems)
          .where(eq(documentItems.documentId, id));
        const existingPoByCode = new Map<string, string | null>();
        for (const ei of existingItems) {
          if (ei.itemCode) existingPoByCode.set(ei.itemCode, ei.poUnitUsd);
        }

        await tx.delete(documentItems).where(eq(documentItems.documentId, id));

        if (sanitized.length > 0) {
          nextItems = await tx
            .insert(documentItems)
            .values(
              sanitized.map((it) => {
                const resolvedPo =
                  actor.role === 'admin' && it.poUnitUsd !== undefined
                    ? it.poUnitUsd !== null
                      ? it.poUnitUsd.toFixed(2)
                      : null
                    : (it.itemCode ? existingPoByCode.get(it.itemCode) : null) ?? null;
                const resolvedDelivered =
                  it.previouslyDeliveredQty !== undefined
                    ? it.previouslyDeliveredQty
                    : (it.deliveredQty ?? 0);
                return {
                  documentId: id,
                  sectionName: it.sectionName,
                  sortOrder: it.sortOrder,
                  catalogItemId: it.catalogItemId ?? null,
                  itemCode: it.itemCode ?? null,
                  descriptionHtml: it.descriptionHtml,
                  hsCode: it.hsCode ?? null,
                  origin: it.origin ?? null,
                  netWeightKg:
                    it.netWeightKg !== null && it.netWeightKg !== undefined
                      ? it.netWeightKg.toFixed(3)
                      : null,
                  qty: it.qty.toFixed(3),
                  unit: it.unit.trim(),
                  poUnitUsd: resolvedPo,
                  foreignUnitUsd:
                    it.foreignUnitUsd !== null && it.foreignUnitUsd !== undefined
                      ? it.foreignUnitUsd.toFixed(2)
                      : null,
                  localUnitBdt:
                    it.localUnitBdt !== null && it.localUnitBdt !== undefined
                      ? it.localUnitBdt.toFixed(2)
                      : null,
                  installUnitBdt:
                    it.installUnitBdt !== null && it.installUnitBdt !== undefined
                      ? it.installUnitBdt.toFixed(2)
                      : null,
                  deliveredQty: resolvedDelivered.toFixed(3),
                };
              })
            )
            .returning();
        } else {
          nextItems = [];
        }

        const totals = calculateDocumentTotals(
          sanitized.map((it) => ({
            ...it,
            foreignUnitUsd: it.foreignUnitUsd ?? null,
            localUnitBdt: it.localUnitBdt ?? null,
            installUnitBdt: it.installUnitBdt ?? null,
          }))
        );
        grandTotalUsd = totals.foreignUsdTotal.toFixed(2);
        grandTotalBdt = (totals.localBdtTotal + totals.installBdtTotal).toFixed(2);
      } else {
        nextItems = await tx
          .select()
          .from(documentItems)
          .where(eq(documentItems.documentId, id))
          .orderBy(asc(documentItems.sortOrder));
      }

      if (
        existing.docType === 'DN' &&
        typeof parsed.dnBillAmountBdt === 'number'
      ) {
        grandTotalBdt = parsed.dnBillAmountBdt.toFixed(2);
      }

      const [doc] = await tx
        .update(documents)
        .set({
          ...(parsed.title !== undefined ? { title: parsed.title.trim() } : {}),
          ...(parsed.issueDate !== undefined ? { issueDate: parsed.issueDate } : {}),
          ...(parsed.signatoryId !== undefined
            ? { signatoryId: parsed.signatoryId }
            : {}),
          ...(parsed.coverAssetId !== undefined
            ? { coverAssetId: parsed.coverAssetId }
            : {}),
          ...(parsed.paymentTerm !== undefined
            ? { paymentTerm: parsed.paymentTerm }
            : parsed.paymentTermOverride
              ? { paymentTerm: parsed.paymentTermOverride }
              : {}),
          ...(parsed.fxRate !== undefined ? { fxRate: parsed.fxRate.toFixed(4) } : {}),
          ...(parsed.customsDutyPct !== undefined
            ? { customsDutyPct: parsed.customsDutyPct.toFixed(2) }
            : {}),
          ...(parsed.vatPct !== undefined ? { vatPct: parsed.vatPct.toFixed(2) } : {}),
          ...(parsed.vatManual !== undefined
            ? { vatManual: parsed.vatManual }
            : parsed.vatMode !== undefined
              ? { vatManual: parsed.vatMode === 'manual' }
              : {}),
          ...(parsed.aitPct !== undefined ? { aitPct: parsed.aitPct.toFixed(2) } : {}),
          ...(parsed.aitManual !== undefined
            ? { aitManual: parsed.aitManual }
            : parsed.aitMode !== undefined
              ? { aitManual: parsed.aitMode === 'manual' }
              : {}),
          ...(parsed.status !== undefined && parsed.status !== 'sent'
            ? { status: parsed.status }
            : {}),
          ...(parsed.notes !== undefined ? { notes: parsed.notes } : {}),
          metadataJson: nextMetadata,
          grandTotalUsd,
          grandTotalBdt,
          updatedAt: new Date(),
        })
        .where(eq(documents.id, id))
        .returning();

      return hydrateDocumentResponse(doc!, nextItems);
    });

    await writeAuditLog({
      actor,
      action: 'DOCUMENT_UPDATED',
      entityType: 'document',
      entityId: id,
      metadata: {
        fullRef: updatedResult.fullRef,
        updatedItemsCount: parsed.items?.length,
      },
    });

    return jsonOk({ document: stripSensitiveFields(updatedResult, actor.role) });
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
    if (!isValidUuid(id)) return jsonError('Invalid document ID', 400);

    await assertDocumentAccess(actor, id, 'edit');

    const [deleted] = await db
      .delete(documents)
      .where(eq(documents.id, id))
      .returning({ id: documents.id, fullRef: documents.fullRef });

    if (!deleted) return jsonError('Document not found', 404);

    await writeAuditLog({
      actor,
      action: 'DOCUMENT_DELETED',
      entityType: 'document',
      entityId: id,
      metadata: { fullRef: deleted.fullRef },
    });

    return jsonOk({ deleted: true, id });
  } catch (err) {
    return handleRouteError(err);
  }
}
