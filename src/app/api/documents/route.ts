import { z } from 'zod';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  companyProfiles,
  documentItems,
  documents,
  projects,
  signatories,
} from '@/db/schema';
import {
  assertProjectAccess,
  requireAuth,
  requireRole,
  stripSensitiveFields,
} from '@/lib/auth-guard';
import { sanitizeBoqHtml } from '@/lib/html-sanitize';
import {
  calculateDocumentTotals,
  determinePaymentTerm,
} from '@/lib/amoge-rules';
import { todayDhakaIso } from '@/lib/document-export-loader';
import {
  formatFullRef,
  generateDocBaseRef,
  handleRouteError,
  jsonError,
  jsonOk,
  writeAuditLog,
} from '@/lib/api-utils';

export const documentItemInputSchema = z.object({
  id: z.string().optional(),
  sectionName: z.string().max(200).default('Section 1: Primary Material Details'),
  sortOrder: z.number().int().min(0).default(0),
  catalogItemId: z.string().uuid().nullable().optional(),
  itemCode: z.string().max(80).nullable().optional(),
  descriptionHtml: z.string().min(1),
  hsCode: z.string().max(40).nullable().optional(),
  origin: z.string().max(80).nullable().optional(),
  netWeightKg: z.number().nonnegative().nullable().optional(),
  qty: z.number().nonnegative(),
  unit: z.string().min(1).max(40).default('Nos'),
  poUnitUsd: z.number().nonnegative().nullable().optional(),
  foreignUnitUsd: z.number().nonnegative().nullable().optional(),
  localUnitBdt: z.number().nonnegative().nullable().optional(),
  installUnitBdt: z.number().nonnegative().nullable().optional(),
  deliveredQty: z.number().nonnegative().default(0),
  previouslyDeliveredQty: z.number().nonnegative().optional(),
  deliveringNowQty: z.number().nonnegative().optional(),
});

const createDocSchema = z.object({
  projectId: z.string().uuid(),
  docType: z.enum(['FO', 'PI', 'PO', 'WO', 'CHALLAN', 'DN']),
  title: z.string().min(2).max(240).optional(),
  issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  signatoryId: z.string().uuid().nullable().optional(),
  coverAssetId: z.string().uuid().nullable().optional(),
  paymentTerm: z.enum(['LC_AT_SIGHT', 'ADVANCE_TT']).optional(),
  fxRate: z.number().positive().optional(),
  customsDutyPct: z.number().nonnegative().optional(),
  vatPct: z.number().nonnegative().optional(),
  vatManual: z.boolean().optional(),
  aitPct: z.number().nonnegative().optional(),
  aitManual: z.boolean().optional(),
  notes: z.string().max(2000).nullable().optional(),
  items: z.array(documentItemInputSchema).default([]),
});

export async function GET(req: Request) {
  try {
    const actor = await requireAuth();
    const { searchParams } = new URL(req.url);
    const projectId = searchParams.get('projectId');
    const docType = searchParams.get('docType');
    const status = searchParams.get('status');

    if (projectId) {
      await assertProjectAccess(actor, projectId, 'view');
    }

    const conditions = [];
    if (projectId) conditions.push(eq(documents.projectId, projectId));
    if (docType && ['FO', 'PI', 'PO', 'WO', 'CHALLAN', 'DN'].includes(docType)) {
      conditions.push(eq(documents.docType, docType as 'FO'));
    }
    if (
      status &&
      ['draft', 'in_review', 'approved', 'sent', 'delivered', 'cancelled'].includes(status)
    ) {
      conditions.push(eq(documents.status, status as 'draft'));
    }

    const rows = await db
      .select()
      .from(documents)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(documents.updatedAt))
      .limit(100);

    return jsonOk({ documents: stripSensitiveFields(rows, actor.role) });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(req: Request) {
  try {
    const actor = await requireRole([
      'admin',
      'bd_manager',
      'sales_engineer',
      'accounts',
    ]);
    const body = await req.json();
    const parsed = createDocSchema.parse(body);

    await assertProjectAccess(actor, parsed.projectId, 'edit');

    const [proj] = await db
      .select({ title: projects.title })
      .from(projects)
      .where(eq(projects.id, parsed.projectId))
      .limit(1);
    if (!proj) return jsonError('Project not found', 404);

    const [company] = await db
      .select()
      .from(companyProfiles)
      .where(eq(companyProfiles.isDefault, true))
      .limit(1);

    let signatoryId = parsed.signatoryId ?? null;
    if (!signatoryId) {
      const defaultSigCode =
        parsed.docType === 'PO' || parsed.docType === 'WO' ? 'SHF' : 'RIF';
      const [sig] = await db
        .select({ id: signatories.id })
        .from(signatories)
        .where(eq(signatories.code, defaultSigCode))
        .limit(1);
      signatoryId = sig?.id ?? null;
    }

    const countRes = await db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(documents)
      .where(eq(documents.docType, parsed.docType));
    const seq = (countRes[0]?.cnt ?? 0) + 1;
    const baseRef = generateDocBaseRef(parsed.docType, seq);
    const fullRef = formatFullRef(baseRef, 1);

    const normalizedItems = parsed.items.map((item, idx) => ({
      ...item,
      sortOrder: idx,
      descriptionHtml: sanitizeBoqHtml(item.descriptionHtml),
    }));

    const totals = calculateDocumentTotals(
      normalizedItems.map((it) => ({
        ...it,
        foreignUnitUsd: it.foreignUnitUsd ?? null,
        localUnitBdt: it.localUnitBdt ?? null,
        installUnitBdt: it.installUnitBdt ?? null,
      }))
    );

    const paymentTerm =
      parsed.paymentTerm ?? determinePaymentTerm(totals.foreignUsdTotal);
    const issueDate = parsed.issueDate ?? todayDhakaIso();
    const resolvedTitle =
      parsed.title?.trim() || `${proj.title} — ${parsed.docType}`;

    const result = await db.transaction(async (tx) => {
      const [doc] = await tx
        .insert(documents)
        .values({
          projectId: parsed.projectId,
          docType: parsed.docType,
          baseRef,
          version: 1,
          fullRef,
          title: resolvedTitle,
          status: 'draft',
          issueDate,
          sentAt: null,
          signatoryId,
          coverAssetId: parsed.coverAssetId ?? null,
          paymentTerm,
          fxRate: String(parsed.fxRate ?? Number(company?.defaultFxRate ?? 122)),
          customsDutyPct: String(
            parsed.customsDutyPct ?? Number(company?.defaultCustomsDutyPct ?? 35)
          ),
          vatPct: String(parsed.vatPct ?? Number(company?.defaultVatPct ?? 7.5)),
          vatManual: parsed.vatManual ?? false,
          aitPct: String(parsed.aitPct ?? Number(company?.defaultAitPct ?? 5)),
          aitManual: parsed.aitManual ?? false,
          notes: parsed.notes ?? null,
          grandTotalUsd: totals.foreignUsdTotal.toFixed(2),
          grandTotalBdt: (totals.localBdtTotal + totals.installBdtTotal).toFixed(2),
          createdById: actor.id,
        })
        .returning();

      let insertedItems: (typeof documentItems.$inferSelect)[] = [];
      if (normalizedItems.length > 0) {
        insertedItems = await tx
          .insert(documentItems)
          .values(
            normalizedItems.map((it) => ({
              documentId: doc!.id,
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
              poUnitUsd:
                actor.role === 'admin' &&
                it.poUnitUsd !== null &&
                it.poUnitUsd !== undefined
                  ? it.poUnitUsd.toFixed(2)
                  : null,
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
              deliveredQty: (it.previouslyDeliveredQty ?? it.deliveredQty ?? 0).toFixed(3),
            }))
          )
          .returning();
      }

      return { ...doc!, items: insertedItems };
    });

    await writeAuditLog({
      actor,
      action: 'DOCUMENT_CREATED',
      entityType: 'document',
      entityId: result.id,
      metadata: { fullRef: result.fullRef, docType: result.docType },
    });

    return jsonOk({ document: stripSensitiveFields(result, actor.role) }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
