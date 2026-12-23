import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { companyProfiles, signatories, tncTemplates } from '@/db/schema';
import { requireAuth, requireRole } from '@/lib/auth-guard';
import { handleRouteError, jsonOk, writeAuditLog } from '@/lib/api-utils';

const companyPatchSchema = z.object({
  id: z.string().optional(),
  legalName: z.string().min(2).max(200).optional(),
  shortName: z.string().min(1).max(40).optional(),
  addressLine: z.string().min(5).max(400).optional(),
  headerPhone: z.string().min(4).max(40).optional(),
  footerPhone: z.string().min(4).max(40).optional(),
  email: z.string().email().optional(),
  website: z.string().min(3).max(120).optional(),
  logoUrl: z.string().nullable().optional(),
  primaryHex: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  accentHex: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  defaultFxRate: z.coerce.number().positive().optional(),
  defaultCustomsDutyPct: z.coerce.number().nonnegative().optional(),
  defaultVatPct: z.coerce.number().nonnegative().optional(),
  defaultAitPct: z.coerce.number().nonnegative().optional(),
});

const settingsPatchSchema = z.object({
  company: companyPatchSchema.optional(),
  profile: companyPatchSchema.optional(),
  signatory: z
    .object({
      id: z.string().uuid().optional(),
      code: z.string().min(2).max(16),
      fullName: z.string().min(2).max(120),
      designation: z.string().min(2).max(120),
      companyLabel: z.string().min(2).max(160).default('AMO Green Energy Limited'),
      signatureUrl: z.string().nullable().optional(),
      defaultDocTypes: z
        .array(z.enum(['FO', 'PI', 'PO', 'WO', 'CHALLAN', 'DN']))
        .default([]),
      isActive: z.boolean().default(true),
    })
    .optional(),
  tnc: z
    .object({
      id: z.string().uuid(),
      sectionTitle: z.string().min(2).max(200).optional(),
      clausesJson: z
        .array(z.object({ label: z.string(), body: z.string() }))
        .optional(),
      clauses: z.array(z.string()).optional(),
      paymentScheduleJson: z
        .array(
          z.object({
            milestone: z.string(),
            percentage: z.number(),
            description: z.string(),
          })
        )
        .optional(),
      isActive: z.boolean().optional(),
    })
    .optional(),
});

function formatTncForClient(row: typeof tncTemplates.$inferSelect) {
  const rawClauses = Array.isArray(row.clausesJson) ? row.clausesJson : [];
  const clauses = rawClauses.map((c) =>
    c.label ? `${c.label}: ${c.body}` : c.body
  );
  return {
    ...row,
    clauses,
  };
}

export async function GET() {
  try {
    await requireAuth();
    const [company] = await db
      .select()
      .from(companyProfiles)
      .where(eq(companyProfiles.isDefault, true))
      .limit(1);

    const allSignatories = await db.select().from(signatories);
    const allTnc = await db.select().from(tncTemplates);

    const normalizedCompany = company
      ? {
          ...company,
          defaultFxRate: Number(company.defaultFxRate ?? 122),
          defaultCustomsDutyPct: Number(company.defaultCustomsDutyPct ?? 35),
          defaultVatPct: Number(company.defaultVatPct ?? 0),
          defaultAitPct: Number(company.defaultAitPct ?? 0),
        }
      : null;

    return jsonOk({
      profile: normalizedCompany,
      company: normalizedCompany,
      signatories: allSignatories,
      tncTemplates: allTnc.map(formatTncForClient),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const actor = await requireRole(['admin']);
    const body = await req.json();
    const parsed = settingsPatchSchema.parse(body);
    const result: Record<string, unknown> = {};

    const companyPayload = parsed.company ?? parsed.profile;
    if (companyPayload) {
      const {
        id,
        defaultFxRate,
        defaultCustomsDutyPct,
        defaultVatPct,
        defaultAitPct,
        ...rest
      } = companyPayload;
      const isUuid =
        typeof id === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
      const whereClause = isUuid
        ? eq(companyProfiles.id, id)
        : eq(companyProfiles.isDefault, true);
      const [updatedCompany] = await db
        .update(companyProfiles)
        .set({
          ...rest,
          ...(defaultFxRate !== undefined
            ? { defaultFxRate: defaultFxRate.toFixed(4) }
            : {}),
          ...(defaultCustomsDutyPct !== undefined
            ? { defaultCustomsDutyPct: defaultCustomsDutyPct.toFixed(2) }
            : {}),
          ...(defaultVatPct !== undefined
            ? { defaultVatPct: defaultVatPct.toFixed(2) }
            : {}),
          ...(defaultAitPct !== undefined
            ? { defaultAitPct: defaultAitPct.toFixed(2) }
            : {}),
          updatedAt: new Date(),
        })
        .where(whereClause)
        .returning();
      result.company = updatedCompany ?? null;
      result.profile = updatedCompany ?? null;
    }

    if (parsed.signatory) {
      const sig = parsed.signatory;
      if (sig.id) {
        const [updatedSig] = await db
          .update(signatories)
          .set({
            code: sig.code.toUpperCase(),
            fullName: sig.fullName,
            designation: sig.designation,
            companyLabel: sig.companyLabel,
            signatureUrl: sig.signatureUrl ?? null,
            defaultDocTypes: sig.defaultDocTypes,
            isActive: sig.isActive,
            updatedAt: new Date(),
          })
          .where(eq(signatories.id, sig.id))
          .returning();
        result.signatory = updatedSig ?? null;
      } else {
        const [createdSig] = await db
          .insert(signatories)
          .values({
            code: sig.code.toUpperCase(),
            fullName: sig.fullName,
            designation: sig.designation,
            companyLabel: sig.companyLabel,
            signatureUrl: sig.signatureUrl ?? null,
            defaultDocTypes: sig.defaultDocTypes,
            isActive: sig.isActive,
          })
          .returning();
        result.signatory = createdSig;
      }
    }

    if (parsed.tnc) {
      const { id, clauses, clausesJson, ...tncRest } = parsed.tnc;
      const resolvedClausesJson =
        clausesJson ??
        (clauses
          ? clauses
              .map((line) => line.trim())
              .filter(Boolean)
              .map((line) => {
                const idx = line.indexOf(':');
                if (idx > 0 && idx < 48) {
                  return {
                    label: line.slice(0, idx).trim(),
                    body: line.slice(idx + 1).trim(),
                  };
                }
                return { label: '', body: line };
              })
          : undefined);

      const [updatedTnc] = await db
        .update(tncTemplates)
        .set({
          ...tncRest,
          ...(resolvedClausesJson !== undefined
            ? { clausesJson: resolvedClausesJson }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(tncTemplates.id, id))
        .returning();
      result.tnc = updatedTnc ? formatTncForClient(updatedTnc) : null;
    }

    await writeAuditLog({
      actor,
      action: 'ADMIN_SETTINGS_UPDATED',
      entityType: 'settings',
      metadata: { sections: Object.keys(result) },
    });

    return jsonOk(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
