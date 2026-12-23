import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { documents } from '@/db/schema';
import {
  assertDocumentAccess,
  requireRole,
  stripSensitiveFields,
} from '@/lib/auth-guard';
import { loadDocumentExportRecord } from '@/lib/document-export-loader';
import {
  handleRouteError,
  isValidUuid,
  jsonError,
  jsonOk,
  writeAuditLog,
} from '@/lib/api-utils';

/**
 * Marks a document as Sent and freezes the COMPLETE `DocumentExportPayload`
 * (including `docType`, `fullRef`, `items`, `financials`, `company`, `signatory`, `tncSections`)
 * into `snapshotJson` so future PDF/XLSX exports never crash or drift.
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

    const [doc] = await db
      .select()
      .from(documents)
      .where(eq(documents.id, id))
      .limit(1);
    if (!doc) return jsonError('Document not found', 404);

    if (doc.sentAt) {
      return jsonError(
        `Document ${doc.fullRef} is already marked Sent at ${doc.sentAt.toISOString()}`,
        409
      );
    }

    // Build full export-ready snapshot payload (excluding binary Buffers for JSONB storage)
    const exportRec = await loadDocumentExportRecord(id, {
      userId: actor.id,
      email: actor.email,
      role: actor.role,
    });
    if (!exportRec) return jsonError('Document not found', 404);

    const now = new Date();
    const { coverPdfBuffers: _omitCovers, ...serializablePayload } = exportRec.livePayload;
    void _omitCovers;

    const fullSnapshot = {
      ...serializablePayload,
      status: 'sent' as const,
      company: {
        ...serializablePayload.company,
        logoBuffer: null,
      },
      signatory: {
        ...serializablePayload.signatory,
        signatureBuffer: null,
      },
      frozenAt: now.toISOString(),
      frozenByUserId: actor.id,
    };

    const [updated] = await db
      .update(documents)
      .set({
        status: 'sent',
        sentAt: now,
        snapshotJson: fullSnapshot as unknown as Record<string, unknown>,
        updatedAt: now,
      })
      .where(eq(documents.id, id))
      .returning();

    await writeAuditLog({
      actor,
      action: 'DOCUMENT_SENT_SNAPSHOT_FROZEN',
      entityType: 'document',
      entityId: id,
      metadata: {
        fullRef: updated!.fullRef,
        sentAt: now.toISOString(),
        itemCount: exportRec.livePayload.items.length,
      },
    });

    return jsonOk({
      document: stripSensitiveFields(
        { ...updated!, items: exportRec.livePayload.items },
        actor.role
      ),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
