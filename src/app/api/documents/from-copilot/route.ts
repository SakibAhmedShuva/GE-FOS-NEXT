import { z } from 'zod';
import { eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  clients,
  companyProfiles,
  documentItems,
  documents,
  projects,
  signatories,
} from '@/db/schema';
import {
  assertProjectAccess,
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
  jsonOk,
  writeAuditLog,
} from '@/lib/api-utils';

const copilotLineSchema = z.object({
  sectionName: z.string().max(200).optional(),
  catalogItemId: z.string().uuid().nullable().optional(),
  itemCode: z.string().max(80).nullable().optional(),
  descriptionHtml: z.string().min(1).optional(),
  description: z.string().min(1).optional(),
  rawText: z.string().optional(),
  hsCode: z.string().max(40).nullable().optional(),
  origin: z.string().max(80).nullable().optional(),
  qty: z.number().positive().default(1),
  unit: z.string().min(1).max(40).default('Nos'),
  foreignUnitUsd: z.number().nonnegative().nullable().optional(),
  unitPriceUsd: z.number().nonnegative().nullable().optional(),
  localUnitBdt: z.number().nonnegative().nullable().optional(),
  installUnitBdt: z.number().nonnegative().nullable().optional(),
});

const fromCopilotSchema = z.object({
  projectId: z.string().uuid().optional(),
  projectTitle: z.string().min(2).max(200).optional(),
  clientName: z.string().min(2).max(200).optional(),
  title: z.string().min(2).max(240).optional(),
  lines: z.array(copilotLineSchema).min(1),
});

export async function POST(req: Request) {
  try {
    const actor = await requireRole(['admin', 'bd_manager', 'sales_engineer']);
    const parsed = fromCopilotSchema.parse(await req.json());

    let projectId = parsed.projectId;
    if (projectId) {
      await assertProjectAccess(actor, projectId, 'edit');
    } else {
      const clientName = parsed.clientName?.trim() || 'Copilot RFQ Client';
      const existingClients = await db
        .select()
        .from(clients)
        .where(eq(clients.name, clientName))
        .limit(1);

      let clientId = existingClients[0]?.id;
      if (!clientId) {
        const [newClient] = await db
          .insert(clients)
          .values({
            name: clientName,
            normalizedName: clientName.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(),
            address: 'Dhaka, Bangladesh',
          })
          .returning();
        clientId = newClient!.id;
      }

      const year = new Date().getUTCFullYear();
      const cnt = await db.select({ c: sql<number>`count(*)::int` }).from(projects);
      const seq = (cnt[0]?.c ?? 0) + 1;
      const [newProj] = await db
        .insert(projects)
        .values({
          projectCode: `PRJ-${year}-${String(seq).padStart(4, '0')}`,
          title: parsed.projectTitle?.trim() || parsed.title?.trim() || 'Copilot Imported Offer',
          clientId,
          ownerId: actor.id,
          categories: ['FDS'],
          status: 'active',
        })
        .returning();
      projectId = newProj!.id;
    }

    const [company] = await db
      .select()
      .from(companyProfiles)
      .where(eq(companyProfiles.isDefault, true))
      .limit(1);

    const [sig] = await db
      .select({ id: signatories.id })
      .from(signatories)
      .where(eq(signatories.code, 'RIF'))
      .limit(1);

    const countRes = await db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(documents)
      .where(eq(documents.docType, 'FO'));
    const seq = (countRes[0]?.cnt ?? 0) + 1;
    const baseRef = generateDocBaseRef('FO', seq);
    const fullRef = formatFullRef(baseRef, 1);

    const normalized = parsed.lines.map((line, idx) => ({
      sectionName: line.sectionName || 'Section 1: Primary Material Details',
      sortOrder: idx,
      catalogItemId: line.catalogItemId ?? null,
      itemCode: line.itemCode ?? null,
      descriptionHtml: sanitizeBoqHtml(
        line.descriptionHtml || line.description || line.rawText || `Item ${idx + 1}`,
      ),
      hsCode: line.hsCode ?? null,
      origin: line.origin ?? null,
      qty: line.qty,
      unit: line.unit || 'Nos',
      foreignUnitUsd: line.foreignUnitUsd ?? line.unitPriceUsd ?? null,
      localUnitBdt: line.localUnitBdt ?? null,
      installUnitBdt: line.installUnitBdt ?? null,
      deliveredQty: 0,
    }));

    const totals = calculateDocumentTotals(normalized);
    const paymentTerm = determinePaymentTerm(totals.foreignUsdTotal);

    const result = await db.transaction(async (tx) => {
      const [doc] = await tx
        .insert(documents)
        .values({
          projectId: projectId!,
          docType: 'FO',
          baseRef,
          version: 1,
          fullRef,
          title: parsed.title?.trim() || parsed.projectTitle?.trim() || `Financial Offer — ${fullRef}`,
          status: 'draft',
          issueDate: todayDhakaIso(),
          sentAt: null,
          signatoryId: sig?.id ?? null,
          paymentTerm,
          fxRate: String(Number(company?.defaultFxRate ?? 122)),
          customsDutyPct: String(Number(company?.defaultCustomsDutyPct ?? 35)),
          vatPct: String(Number(company?.defaultVatPct ?? 7.5)),
          aitPct: String(Number(company?.defaultAitPct ?? 5)),
          grandTotalUsd: totals.foreignUsdTotal.toFixed(2),
          grandTotalBdt: (totals.localBdtTotal + totals.installBdtTotal).toFixed(2),
          createdById: actor.id,
        })
        .returning();

      const insertedItems = await tx
        .insert(documentItems)
        .values(
          normalized.map((it) => ({
            documentId: doc!.id,
            sectionName: it.sectionName,
            sortOrder: it.sortOrder,
            catalogItemId: it.catalogItemId,
            itemCode: it.itemCode,
            descriptionHtml: it.descriptionHtml,
            hsCode: it.hsCode,
            origin: it.origin,
            qty: it.qty.toFixed(3),
            unit: it.unit,
            foreignUnitUsd:
              it.foreignUnitUsd !== null ? it.foreignUnitUsd.toFixed(2) : null,
            localUnitBdt:
              it.localUnitBdt !== null ? it.localUnitBdt.toFixed(2) : null,
            installUnitBdt:
              it.installUnitBdt !== null ? it.installUnitBdt.toFixed(2) : null,
            deliveredQty: '0.000',
          })),
        )
        .returning();

      return { ...doc!, items: insertedItems };
    });

    await writeAuditLog({
      actor,
      action: 'DOCUMENT_CREATED_FROM_COPILOT',
      entityType: 'document',
      entityId: result.id,
      metadata: { fullRef: result.fullRef, lineCount: normalized.length },
    });

    return jsonOk({ document: stripSensitiveFields(result, actor.role) }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
