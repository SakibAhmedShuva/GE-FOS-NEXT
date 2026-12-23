import { and, asc, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { catalogItems } from '@/db/schema';
import { requireAuth, stripSensitiveFields } from '@/lib/auth-guard';
import { handleRouteError, jsonOk } from '@/lib/api-utils';

/**
 * Hybrid pg_trgm + optional pgvector catalog search with price-range filtering,
 * sorting, and automatic ILIKE fallback if pg_trgm is unavailable.
 * Strictly strips `poPrice` for non-admin roles.
 */
export async function GET(req: Request) {
  try {
    const actor = await requireAuth();
    const { searchParams } = new URL(req.url);
    const q = searchParams.get('q')?.trim() ?? '';
    const source = searchParams.get('source');
    const category = searchParams.get('category');
    const make = searchParams.get('make')?.trim();
    const approvals = searchParams.get('approvals')?.trim();
    const model = searchParams.get('model')?.trim();
    const hsCode = searchParams.get('hsCode')?.trim();
    const vectorParam = searchParams.get('embedding');
    const sortParam = searchParams.get('sort')?.trim() ?? 'relevance';
    const freshness = searchParams.get('freshness')?.trim() ?? 'all';
    const minPriceRaw = searchParams.get('minPrice')?.trim();
    const maxPriceRaw = searchParams.get('maxPrice')?.trim();
    const minPrice =
      minPriceRaw !== undefined && minPriceRaw !== '' && Number.isFinite(Number(minPriceRaw))
        ? Number(minPriceRaw)
        : null;
    const maxPrice =
      maxPriceRaw !== undefined && maxPriceRaw !== '' && Number.isFinite(Number(maxPriceRaw))
        ? Number(maxPriceRaw)
        : null;
    const limit = Math.min(Math.max(Number(searchParams.get('limit') ?? 100), 1), 500);

    // Effective offer price respects Fire Door 50% list rule
    const effectivePriceExpr = sql<number>`CASE WHEN ${catalogItems.pricingRule} = 'half_list_fd' THEN COALESCE(${catalogItems.offerPrice}::numeric, 0) / 2.0 ELSE COALESCE(${catalogItems.offerPrice}::numeric, 0) END`;

    const baseConditions = [eq(catalogItems.isActive, true)];
    if (freshness === 'fresh') {
      baseConditions.push(eq(catalogItems.isOutdated, false));
    } else if (freshness === 'outdated') {
      baseConditions.push(eq(catalogItems.isOutdated, true));
    }
    if (source === 'foreign' || source === 'local') {
      baseConditions.push(eq(catalogItems.source, source));
    }
    if (category && ['FDS', 'FPS', 'FD', 'FC', 'MISC'].includes(category)) {
      baseConditions.push(eq(catalogItems.category, category as 'FDS'));
    }
    if (make) {
      baseConditions.push(ilike(catalogItems.make, `%${make}%`));
    }
    if (approvals) {
      baseConditions.push(ilike(catalogItems.approvals, `%${approvals}%`));
    }
    if (model) {
      baseConditions.push(
        or(
          ilike(catalogItems.model, `%${model}%`),
          ilike(catalogItems.itemCode, `%${model}%`)
        )!
      );
    }
    if (hsCode) {
      baseConditions.push(ilike(catalogItems.hsCode, `%${hsCode}%`));
    }
    if (minPrice !== null) {
      baseConditions.push(sql`${effectivePriceExpr} >= ${minPrice}`);
    }
    if (maxPrice !== null) {
      baseConditions.push(sql`${effectivePriceExpr} <= ${maxPrice}`);
    }

    const runQuery = async (useTrgm: boolean) => {
      const conditions = [...baseConditions];

      if (q) {
        const pattern = `%${q}%`;
        const textMatches = [
          ilike(catalogItems.descriptionText, pattern),
          ilike(catalogItems.itemCode, pattern),
          ilike(catalogItems.model, pattern),
          ilike(catalogItems.make, pattern),
          ilike(catalogItems.approvals, pattern),
          ilike(catalogItems.hsCode, pattern),
        ];
        if (useTrgm) {
          textMatches.push(sql`similarity(${catalogItems.descriptionText}, ${q}) > 0.12`);
        }
        conditions.push(or(...textMatches)!);
      }

      let scoreExpr;
      if (vectorParam && useTrgm) {
        const parsedVec = vectorParam
          .split(',')
          .map((n) => Number(n.trim()))
          .filter((n) => Number.isFinite(n));
        if (parsedVec.length === 384) {
          const vecLiteral = `[${parsedVec.join(',')}]`;
          scoreExpr = sql<number>`CASE WHEN ${catalogItems.embedding} IS NOT NULL THEN (1 - (${catalogItems.embedding} <=> ${vecLiteral}::vector)) * 0.65 + COALESCE(similarity(${catalogItems.descriptionText}, ${q}), 0) * 0.35 ELSE COALESCE(similarity(${catalogItems.descriptionText}, ${q}), 0) END`;
        }
      }

      if (!scoreExpr) {
        if (q && useTrgm) {
          scoreExpr = sql<number>`GREATEST(similarity(${catalogItems.descriptionText}, ${q}), CASE WHEN ${catalogItems.model} ILIKE ${`%${q}%`} THEN 0.95 ELSE 0 END, CASE WHEN ${catalogItems.hsCode} ILIKE ${`%${q}%`} THEN 0.90 ELSE 0 END)`;
        } else if (q) {
          scoreExpr = sql<number>`GREATEST(CASE WHEN ${catalogItems.model} ILIKE ${`%${q}%`} THEN 0.95 ELSE 0 END, CASE WHEN ${catalogItems.hsCode} ILIKE ${`%${q}%`} THEN 0.90 ELSE 0 END, CASE WHEN ${catalogItems.descriptionText} ILIKE ${`%${q}%`} THEN 0.70 ELSE 0 END)`;
        } else {
          scoreExpr = sql<number>`1.0`;
        }
      }

      let orderExpr;
      if (sortParam === 'price_asc') {
        orderExpr = asc(effectivePriceExpr);
      } else if (sortParam === 'price_desc') {
        orderExpr = desc(effectivePriceExpr);
      } else if (sortParam === 'newest') {
        orderExpr = desc(catalogItems.updatedAt);
      } else {
        orderExpr = q ? desc(scoreExpr) : desc(catalogItems.updatedAt);
      }

      const countRows = await db
        .select({ total: sql<number>`count(*)::int` })
        .from(catalogItems)
        .where(and(...conditions));
      const total = countRows[0]?.total ?? 0;

      const items = await db
        .select({
          id: catalogItems.id,
          itemCode: catalogItems.itemCode,
          source: catalogItems.source,
          category: catalogItems.category,
          make: catalogItems.make,
          model: catalogItems.model,
          approvals: catalogItems.approvals,
          hsCode: catalogItems.hsCode,
          origin: catalogItems.origin,
          netWeightKg: catalogItems.netWeightKg,
          unit: catalogItems.unit,
          descriptionHtml: catalogItems.descriptionHtml,
          descriptionText: catalogItems.descriptionText,
          poPrice: catalogItems.poPrice,
          offerPrice: catalogItems.offerPrice,
          installPrice: catalogItems.installPrice,
          pricingRule: catalogItems.pricingRule,
          isOutdated: catalogItems.isOutdated,
          outdatedReason: catalogItems.outdatedReason,
          sourceFile: catalogItems.sourceFile,
          priceDate: catalogItems.priceDate,
          isActive: catalogItems.isActive,
          relevanceScore: scoreExpr,
        })
        .from(catalogItems)
        .where(and(...conditions))
        .orderBy(orderExpr)
        .limit(limit);

      return { items, total };
    };

    let result;
    try {
      result = await runQuery(true);
    } catch {
      // Fallback cleanly if pg_trgm extension is not enabled on the Postgres instance
      result = await runQuery(false);
    }

    const mapped = result.items.map((r) => ({
      ...r,
      netWeightKg: r.netWeightKg !== null ? Number(r.netWeightKg) : null,
      poPrice: r.poPrice !== null ? Number(r.poPrice) : null,
      offerPrice: r.offerPrice !== null ? Number(r.offerPrice) : null,
      installPrice: r.installPrice !== null ? Number(r.installPrice) : null,
      relevanceScore: Number(r.relevanceScore ?? 0),
    }));

    return jsonOk({ items: stripSensitiveFields(mapped, actor.role), total: result.total });
  } catch (err) {
    return handleRouteError(err);
  }
}
