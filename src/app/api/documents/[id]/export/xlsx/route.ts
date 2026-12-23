/**
 * Next.js App Router API Route: GET /api/documents/[id]/export/xlsx
 *
 * - Streams live-formula ExcelJS `.xlsx` workbook
 * - Uses exact AMOGE naming conventions (e.g., `FO_FC_<Client>_<Ref>.xlsx`, `PO_<Supplier>_<Date>_<Ref>.xlsx`)
 * - Uses immutable `snapshotJson` if the document has already been sent
 * - Strips admin-only `poUnitUsd` / `poPrice` for non-admin viewers
 * - Logs every export event in `auditLogs`
 */

import { NextRequest, NextResponse } from 'next/server';

import { generateDocumentXlsxBuffer } from '@/lib/excel-engine';
import {
  type DocumentExportPayload,
  type UserRole,
  buildExportFilename,
} from '@/lib/pdf-templates/shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface AuthenticatedSession {
  userId: string;
  email: string;
  role: UserRole;
}

export interface StoredDocumentExportRecord {
  id: string;
  status: string;
  sentAt: Date | string | null;
  snapshotJson: DocumentExportPayload | null;
  livePayload: DocumentExportPayload;
}

export interface XlsxExportRouteDeps {
  getSession: (req: NextRequest) => Promise<AuthenticatedSession | null>;
  loadDocumentForExport: (
    documentId: string,
    session: AuthenticatedSession,
  ) => Promise<StoredDocumentExportRecord | null>;
  logAuditEvent: (entry: {
    userId: string;
    documentId: string;
    action: 'EXPORT_XLSX';
    metadata: Record<string, unknown>;
  }) => Promise<void>;
}

export function createXlsxExportHandler(deps: XlsxExportRouteDeps) {
  return async function GET(
    req: NextRequest,
    context: { params: Promise<{ id: string }> },
  ): Promise<NextResponse> {
    try {
      const session = await deps.getSession(req);
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await context.params;
    if (!UUID_RE.test(id)) {
      return NextResponse.json({ error: 'Invalid document ID' }, { status: 400 });
    }

    const record = await deps.loadDocumentForExport(id, session);
    if (!record) {
      return NextResponse.json({ error: 'Document not found' }, { status: 404 });
    }

    // Use immutable snapshotJson when document has already been sent
    const basePayload: DocumentExportPayload =
      record.sentAt && record.snapshotJson
        ? record.snapshotJson
        : record.livePayload;

    // Enforce server-side RBAC projection: never leak po_price to non-admin roles
    const isAdmin = session.role === 'admin';
    const safePayload: DocumentExportPayload = {
      ...basePayload,
      viewerRole: session.role,
      visibleColumns: {
        ...basePayload.visibleColumns,
        poPrice: isAdmin ? Boolean(basePayload.visibleColumns?.poPrice) : false,
      },
      items: isAdmin
        ? basePayload.items
        : basePayload.items.map((item) => ({
            ...item,
            poUnitUsd: null,
          })),
    };

      const xlsxBuffer = await generateDocumentXlsxBuffer(safePayload);
      const filename = buildExportFilename(safePayload, 'xlsx');

      await deps.logAuditEvent({
        userId: session.userId,
        documentId: record.id,
        action: 'EXPORT_XLSX',
        metadata: {
          docType: safePayload.docType,
          fullRef: safePayload.fullRef,
          usedImmutableSnapshot: Boolean(record.sentAt && record.snapshotJson),
          filename,
          byteLength: xlsxBuffer.byteLength,
        },
      });

      return new NextResponse(new Uint8Array(xlsxBuffer), {
        status: 200,
        headers: {
          'Content-Type':
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Content-Length': String(xlsxBuffer.byteLength),
          'Cache-Control': 'no-store, max-age=0',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch (err) {
      const status = err && typeof err === 'object' && 'status' in err && typeof (err as { status?: number }).status === 'number' ? (err as { status: number }).status : 500;
      const message = err instanceof Error ? err.message : 'Excel generation failed';
      return NextResponse.json({ error: message }, { status });
    }
  };
}

async function resolveDefaultDeps(): Promise<XlsxExportRouteDeps> {
  const [{ requireSession, assertDocumentAccess }, { loadDocumentExportRecord, writeAuditLog }] =
    await Promise.all([
      import('@/lib/auth-guard'),
      import('@/lib/document-export-loader'),
    ]);

  return {
    getSession: requireSession,
    loadDocumentForExport: async (documentId, session) => {
      await assertDocumentAccess(
        { id: session.userId, email: session.email, name: '', role: session.role, isActive: true, mustResetPassword: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
        documentId,
        'view',
      );
      return loadDocumentExportRecord(documentId, session);
    },
    logAuditEvent: writeAuditLog,
  };
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const deps = await resolveDefaultDeps();
  const handler = createXlsxExportHandler(deps);
  return handler(req, context);
}
