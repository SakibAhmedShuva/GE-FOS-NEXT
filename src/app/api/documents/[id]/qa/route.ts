import { asc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { documentItems, documents } from '@/db/schema';
import { requireAuth } from '@/lib/auth-guard';
import { runPreFlightQA } from '@/lib/amoge-rules';
import {
  handleRouteError,
  isValidUuid,
  jsonError,
  jsonOk,
} from '@/lib/api-utils';

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAuth();
    const { id } = await context.params;
    if (!isValidUuid(id)) return jsonError('Invalid document ID', 400);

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

    const report = runPreFlightQA(
      {
        docType: doc.docType,
        paymentTerm: doc.paymentTerm,
        coverAssetId: doc.coverAssetId,
        grandTotalUsd: Number(doc.grandTotalUsd ?? 0),
      },
      items.map((it) => ({
        id: it.id,
        documentId: it.documentId,
        sectionName: it.sectionName,
        sortOrder: it.sortOrder,
        catalogItemId: it.catalogItemId,
        itemCode: it.itemCode,
        descriptionHtml: it.descriptionHtml,
        hsCode: it.hsCode,
        origin: it.origin,
        netWeightKg: it.netWeightKg ? Number(it.netWeightKg) : null,
        qty: Number(it.qty),
        unit: it.unit,
        poUnitUsd:
          actor.role === 'admin' && it.poUnitUsd ? Number(it.poUnitUsd) : null,
        foreignUnitUsd: it.foreignUnitUsd ? Number(it.foreignUnitUsd) : null,
        localUnitBdt: it.localUnitBdt ? Number(it.localUnitBdt) : null,
        installUnitBdt: it.installUnitBdt ? Number(it.installUnitBdt) : null,
        deliveredQty: Number(it.deliveredQty),
      }))
    );

    return jsonOk(report);
  } catch (err) {
    return handleRouteError(err);
  }
}
