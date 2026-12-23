import { z } from 'zod';
import { desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { catalogItems } from '@/db/schema';
import {
  requireAuth,
  requireRole,
  stripSensitiveFields,
} from '@/lib/auth-guard';
import { sanitizeBoqHtml, stripAllHtml } from '@/lib/html-sanitize';
import {
  handleRouteError,
  jsonError,
  jsonOk,
  writeAuditLog,
} from '@/lib/api-utils';

const catalogItemSchema = z.object({
  itemCode: z.string().min(1).max(80),
  source: z.enum(['foreign', 'local']).default('foreign'),
  category: z.enum(['FDS', 'FPS', 'FD', 'FC', 'MISC']).default('FDS'),
  make: z.string().max(100).nullable().optional(),
  model: z.string().max(100).nullable().optional(),
  approvals: z.string().max(160).nullable().optional(),
  hsCode: z.string().max(40).nullable().optional(),
  origin: z.string().max(80).nullable().optional(),
  netWeightKg: z.number().nonnegative().nullable().optional(),
  unit: z.string().min(1).max(40).default('Nos'),
  descriptionHtml: z.string().min(1),
  poPrice: z.number().nonnegative().nullable().optional(),
  offerPrice: z.number().nonnegative().nullable().optional(),
  installPrice: z.number().nonnegative().nullable().optional(),
  pricingRule: z.enum(['standard', 'half_list_fd']).default('standard'),
  isOutdated: z.boolean().default(false),
  outdatedReason: z.string().max(240).nullable().optional(),
  sourceFile: z.string().max(240).nullable().optional(),
  priceDate: z.string().max(40).nullable().optional(),
  isActive: z.boolean().default(true),
});

const patchCatalogSchema = catalogItemSchema.partial().extend({
  id: z.string().uuid(),
});

export async function GET() {
  try {
    const actor = await requireAuth();
    const rows = await db
      .select()
      .from(catalogItems)
      .orderBy(desc(catalogItems.updatedAt))
      .limit(200);

    return jsonOk(stripSensitiveFields(rows, actor.role));
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(req: Request) {
  try {
    const actor = await requireRole(['admin']);
    const body = await req.json();
    const parsed = catalogItemSchema.parse(body);

    const descHtml = sanitizeBoqHtml(parsed.descriptionHtml);
    const descText = stripAllHtml(descHtml);

    const [created] = await db
      .insert(catalogItems)
      .values({
        itemCode: parsed.itemCode.trim(),
        source: parsed.source,
        category: parsed.category,
        make: parsed.make ?? null,
        model: parsed.model ?? null,
        approvals: parsed.approvals ?? null,
        hsCode: parsed.hsCode ?? null,
        origin: parsed.origin ?? null,
        netWeightKg:
          parsed.netWeightKg !== null && parsed.netWeightKg !== undefined
            ? parsed.netWeightKg.toFixed(3)
            : null,
        unit: parsed.unit.trim(),
        descriptionHtml: descHtml,
        descriptionText: descText,
        poPrice:
          parsed.poPrice !== null && parsed.poPrice !== undefined
            ? parsed.poPrice.toFixed(2)
            : null,
        offerPrice:
          parsed.offerPrice !== null && parsed.offerPrice !== undefined
            ? parsed.offerPrice.toFixed(2)
            : null,
        installPrice:
          parsed.installPrice !== null && parsed.installPrice !== undefined
            ? parsed.installPrice.toFixed(2)
            : null,
        pricingRule: parsed.pricingRule,
        isOutdated: parsed.isOutdated,
        outdatedReason: parsed.outdatedReason ?? null,
        sourceFile: parsed.sourceFile ?? null,
        priceDate: parsed.priceDate ?? null,
        isActive: parsed.isActive,
      })
      .returning();

    await writeAuditLog({
      actor,
      action: 'CATALOG_ITEM_CREATED',
      entityType: 'catalog_item',
      entityId: created!.id,
      metadata: { itemCode: created!.itemCode },
    });

    return jsonOk(created, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const actor = await requireRole(['admin']);
    const body = await req.json();
    const parsed = patchCatalogSchema.parse(body);
    const { id, ...rest } = parsed;

    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (rest.itemCode !== undefined) updates.itemCode = rest.itemCode.trim();
    if (rest.source !== undefined) updates.source = rest.source;
    if (rest.category !== undefined) updates.category = rest.category;
    if (rest.make !== undefined) updates.make = rest.make;
    if (rest.model !== undefined) updates.model = rest.model;
    if (rest.approvals !== undefined) updates.approvals = rest.approvals;
    if (rest.hsCode !== undefined) updates.hsCode = rest.hsCode;
    if (rest.origin !== undefined) updates.origin = rest.origin;
    if (rest.unit !== undefined) updates.unit = rest.unit.trim();
    if (rest.pricingRule !== undefined) updates.pricingRule = rest.pricingRule;
    if (rest.isOutdated !== undefined) updates.isOutdated = rest.isOutdated;
    if (rest.outdatedReason !== undefined) updates.outdatedReason = rest.outdatedReason;
    if (rest.sourceFile !== undefined) updates.sourceFile = rest.sourceFile;
    if (rest.priceDate !== undefined) updates.priceDate = rest.priceDate;
    if (rest.isActive !== undefined) updates.isActive = rest.isActive;
    if (rest.descriptionHtml !== undefined) {
      const html = sanitizeBoqHtml(rest.descriptionHtml);
      updates.descriptionHtml = html;
      updates.descriptionText = stripAllHtml(html);
    }
    if (rest.netWeightKg !== undefined) {
      updates.netWeightKg =
        rest.netWeightKg !== null ? rest.netWeightKg.toFixed(3) : null;
    }
    if (rest.poPrice !== undefined) {
      updates.poPrice = rest.poPrice !== null ? rest.poPrice.toFixed(2) : null;
    }
    if (rest.offerPrice !== undefined) {
      updates.offerPrice =
        rest.offerPrice !== null ? rest.offerPrice.toFixed(2) : null;
    }
    if (rest.installPrice !== undefined) {
      updates.installPrice =
        rest.installPrice !== null ? rest.installPrice.toFixed(2) : null;
    }

    const [updated] = await db
      .update(catalogItems)
      .set(updates)
      .where(eq(catalogItems.id, id))
      .returning();

    if (!updated) return jsonError('Catalog item not found', 404);

    await writeAuditLog({
      actor,
      action: 'CATALOG_ITEM_UPDATED',
      entityType: 'catalog_item',
      entityId: id,
      metadata: { itemCode: updated.itemCode },
    });

    return jsonOk(updated);
  } catch (err) {
    return handleRouteError(err);
  }
}
