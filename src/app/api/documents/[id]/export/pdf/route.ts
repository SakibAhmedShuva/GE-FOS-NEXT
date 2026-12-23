/**
 * Next.js App Router API Route: GET /api/documents/[id]/export/pdf
 *
 * - Supports `?preview=1` for inline split-screen PDF preview vs attachment download
 * - Uses immutable `snapshotJson` if the document has already been sent
 * - Strips admin-only `poUnitUsd` / `poPrice` for non-admin viewers
 * - Logs every export event in `auditLogs`
 */

import { NextRequest, NextResponse } from 'next/server';

import { generateDocumentPdfBuffer } from '@/lib/pdf-engine';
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

export interface PdfExportRouteDeps {
  getSession: (req: NextRequest) => Promise<AuthenticatedSession | null>;
  loadDocumentForExport: (
    documentId: string,
    session: AuthenticatedSession,
  ) => Promise<StoredDocumentExportRecord | null>;
  logAuditEvent: (entry: {
    userId: string;
    documentId: string;
    action: 'EXPORT_PDF' | 'PREVIEW_PDF';
    metadata: Record<string, unknown>;
  }) => Promise<void>;
}

/**
 * Factory allowing Track 1 to bind its PostgreSQL/Drizzle & BetterAuth implementations
 * while keeping this handler 100% unit-testable and strictly typed.
 */
export function createPdfExportHandler(deps: PdfExportRouteDeps) {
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

    const isPreview = req.nextUrl.searchParams.get('preview') === '1';

    // Use immutable snapshotJson when document is already sent so old PDFs never mutate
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

      const pdfBuffer = await generateDocumentPdfBuffer(safePayload);
      const filename = buildExportFilename(safePayload, 'pdf');

      await deps.logAuditEvent({
        userId: session.userId,
        documentId: record.id,
        action: isPreview ? 'PREVIEW_PDF' : 'EXPORT_PDF',
        metadata: {
          docType: safePayload.docType,
          fullRef: safePayload.fullRef,
          usedImmutableSnapshot: Boolean(record.sentAt && record.snapshotJson),
          filename,
          byteLength: pdfBuffer.byteLength,
        },
      });

      return new NextResponse(new Uint8Array(pdfBuffer), {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `${isPreview ? 'inline' : 'attachment'}; filename="${filename}"`,
          'Content-Length': String(pdfBuffer.byteLength),
          'Cache-Control': 'no-store, max-age=0',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch (err) {
      const status = err && typeof err === 'object' && 'status' in err && typeof (err as { status?: number }).status === 'number' ? (err as { status: number }).status : 500;
      const message = err instanceof Error ? err.message : 'PDF generation failed';
      return NextResponse.json({ error: message }, { status });
    }
  };
}

/**
 * Default Next.js Route Handler wired to Track 1's shared server exports.
 */
async function resolveDefaultDeps(): Promise<PdfExportRouteDeps> {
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
  const handler = createPdfExportHandler(deps);
  return handler(req, context);
}
