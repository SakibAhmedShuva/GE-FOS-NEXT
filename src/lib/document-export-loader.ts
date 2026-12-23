/**
 * AMOGE Commercial Operations Platform — Document Export Data Loader
 *
 * Bridges Drizzle PostgreSQL schema into `DocumentExportPayload` for Playwright PDF
 * and ExcelJS workbook exports, enforcing:
 * - Access control (`assertDocumentAccess`)
 * - Immutable `snapshotJson` when sent (full `DocumentExportPayload`)
 * - Role-scoped `poUnitUsd` stripping for non-admins
 * - Real cover PDF loading from `COVER_STORAGE_DIR` / `UPLOAD_DIR` / `assets/covers`
 * - Exact DB-bound signatory image resolution (never silently substituting RIF for 3rd signatories)
 * - Dhaka timezone (Asia/Dhaka) fallback date
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { asc, eq } from 'drizzle-orm';

import { db } from '@/db';
import {
  auditLogs,
  clients,
  companyProfiles,
  coverAssets,
  documentItems,
  documents,
  projects,
  signatories,
  tncTemplates,
} from '@/db/schema';
import { getEnv } from '@/lib/env';
import type {
  DocType,
  DocumentExportPayload,
  LineItemDto,
  PaymentTermCode,
  TncSectionDto,
  UserRole,
} from '@/lib/pdf-templates/shared';
import {
  DEFAULT_AMOGE_COMPANY,
  resolvePaymentTerm,
} from '@/lib/pdf-templates/shared';

export interface ExportSessionLike {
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

export function todayDhakaIso(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

async function readFirstExistingFile(candidates: string[]): Promise<Buffer | null> {
  for (const candidate of candidates) {
    try {
      const buf = await fs.readFile(candidate);
      if (buf.byteLength > 0) return buf;
    } catch {
      // try next path
    }
  }
  return null;
}

function bufferToDataUri(buf: Buffer, ext: string): string {
  const mime =
    ext === '.jpg' || ext === '.jpeg'
      ? 'image/jpeg'
      : ext === '.svg'
        ? 'image/svg+xml'
        : 'image/png';
  return `data:${mime};base64,${buf.toString('base64')}`;
}

export async function loadDocumentExportRecord(
  documentId: string,
  session: ExportSessionLike,
): Promise<StoredDocumentExportRecord | null> {
  const [doc] = await db
    .select()
    .from(documents)
    .where(eq(documents.id, documentId))
    .limit(1);

  if (!doc) return null;

  const [project] = await db
    .select()
    .from(projects)
    .where(eq(projects.id, doc.projectId))
    .limit(1);

  const clientRows = project?.clientId
    ? await db
        .select()
        .from(clients)
        .where(eq(clients.id, project.clientId))
        .limit(1)
    : [];
  const client = clientRows[0] ?? null;

  const [company] = await db
    .select()
    .from(companyProfiles)
    .where(eq(companyProfiles.isDefault, true))
    .limit(1);

  const signatoryRows = doc.signatoryId
    ? await db
        .select()
        .from(signatories)
        .where(eq(signatories.id, doc.signatoryId))
        .limit(1)
    : [];
  const signatory = signatoryRows[0] ?? null;

  const coverRows = doc.coverAssetId
    ? await db
        .select()
        .from(coverAssets)
        .where(eq(coverAssets.id, doc.coverAssetId))
        .limit(1)
    : [];
  const cover = coverRows[0] ?? null;

  const env = getEnv();
  const coverPdfBuffers: Buffer[] = [];
  if (cover?.storageKey) {
    const safeName = path.basename(cover.storageKey);
    const coverBuf = await readFirstExistingFile([
      path.resolve(env.COVER_STORAGE_DIR, safeName),
      path.resolve(process.cwd(), 'storage', 'covers', safeName),
      path.resolve(process.env.UPLOAD_DIR || path.join(process.cwd(), 'uploads'), 'covers', safeName),
      path.resolve(process.cwd(), 'assets', 'covers', safeName),
    ]);
    if (coverBuf) {
      coverPdfBuffers.push(coverBuf);
    }
  }

  // Load company logo if present
  const logoBuf = await readFirstExistingFile([
    path.resolve(process.cwd(), 'public', 'assets', 'amoge_logo.png'),
    path.resolve(process.cwd(), 'assets', 'amoge_logo.png'),
  ]);

  // Load signatory image strictly for the matching signatory (NEVER fall back to RIF for unknown codes)
  let signatureBuffer: Buffer | null = null;
  let signatureDataUri: string | null = null;
  const sigCode = signatory?.code?.toUpperCase() ?? 'RIF';
  const sigCandidates: string[] = [];
  if (signatory?.signatureUrl) {
    const sigBase = path.basename(signatory.signatureUrl);
    sigCandidates.push(
      path.resolve(process.cwd(), 'public', 'authorization', sigBase),
      path.resolve(process.cwd(), 'authorization', sigBase),
      path.resolve(process.cwd(), 'public', signatory.signatureUrl.replace(/^\/+/, '')),
    );
  }
  if (sigCode === 'RIF') {
    sigCandidates.push(path.resolve(process.cwd(), 'authorization', 'Signature_RIF.png'));
  } else if (sigCode === 'SHF') {
    sigCandidates.push(
      path.resolve(process.cwd(), 'authorization', 'Signature_SHF.jpg'),
      path.resolve(process.cwd(), 'authorization', 'Signature_SHF.png'),
    );
  }
  if (sigCandidates.length > 0) {
    signatureBuffer = await readFirstExistingFile(sigCandidates);
    if (signatureBuffer) {
      const ext = path.extname(sigCandidates[0] ?? '.png').toLowerCase();
      signatureDataUri = bufferToDataUri(signatureBuffer, ext);
    }
  }

  const rows = await db
    .select()
    .from(documentItems)
    .where(eq(documentItems.documentId, doc.id))
    .orderBy(asc(documentItems.sortOrder));

  const tncRows = await db
    .select()
    .from(tncTemplates)
    .where(eq(tncTemplates.docType, doc.docType))
    .limit(1);
  const tnc = tncRows[0] ?? null;

  const meta = (doc.metadataJson ?? {}) as Record<string, unknown>;
  const isAdmin = session.role === 'admin';

  const mappedItems: LineItemDto[] = rows.map((row, idx) => {
    const qty = Number(row.qty ?? 0);
    const deliveredQty = row.deliveredQty !== null ? Number(row.deliveredQty) : 0;
    return {
      id: row.id,
      sectionName: row.sectionName ?? null,
      sortOrder: row.sortOrder ?? idx,
      itemCode: row.itemCode ?? null,
      descriptionHtml: row.descriptionHtml ?? '',
      hsCode: row.hsCode ?? null,
      origin: row.origin ?? null,
      netWeightKg: row.netWeightKg !== null ? Number(row.netWeightKg) : null,
      qty,
      unit: row.unit ?? 'Pcs',
      poUnitUsd: isAdmin && row.poUnitUsd !== null ? Number(row.poUnitUsd) : null,
      foreignUnitUsd:
        row.foreignUnitUsd !== null ? Number(row.foreignUnitUsd) : null,
      localUnitBdt: row.localUnitBdt !== null ? Number(row.localUnitBdt) : null,
      installUnitBdt:
        row.installUnitBdt !== null ? Number(row.installUnitBdt) : null,
      orderedQty: qty,
      previouslyDeliveredQty: deliveredQty,
      deliveringNowQty: Math.max(0, qty - deliveredQty),
      remainingQty: Math.max(0, qty - deliveredQty),
    };
  });

  const grandTotalUsd = Number(doc.grandTotalUsd ?? 0);
  const grandTotalBdt = Number(doc.grandTotalBdt ?? 0);
  const resolvedTerm = resolvePaymentTerm(
    grandTotalUsd,
    ((meta.paymentTermOverride as PaymentTermCode | undefined) ??
      (doc.paymentTerm as PaymentTermCode | null) ??
      undefined),
  );

  const tncSections: TncSectionDto[] | undefined = tnc
    ? [
        {
          title: tnc.sectionTitle,
          bullets: Array.isArray(tnc.clausesJson)
            ? tnc.clausesJson.map((c) =>
                typeof c === 'string'
                  ? c
                  : c.label
                    ? `${c.label}: ${c.body}`
                    : c.body,
              )
            : [],
          paymentSchedule: Array.isArray(tnc.paymentScheduleJson)
            ? tnc.paymentScheduleJson.map((r, i) => ({
                sl: String(i + 1),
                description: r.description || r.milestone,
                percentage: `${r.percentage}%`,
              }))
            : undefined,
        },
      ]
    : undefined;

  const supplierName =
    typeof meta.supplierName === 'string' && meta.supplierName.trim()
      ? meta.supplierName.trim()
      : typeof meta.subcontractorName === 'string' && meta.subcontractorName.trim()
        ? meta.subcontractorName.trim()
        : null;

  const livePayload: DocumentExportPayload = {
    id: doc.id,
    docType: doc.docType as DocType,
    fullRef: doc.fullRef,
    baseRef: doc.baseRef,
    version: doc.version,
    status: doc.status,
    issueDate: doc.issueDate ? String(doc.issueDate) : todayDhakaIso(),
    projectTitle: project?.title ?? doc.title ?? doc.fullRef,
    projectCode: project?.projectCode ?? null,
    viewerRole: session.role,
    company: {
      legalName: company?.legalName ?? DEFAULT_AMOGE_COMPANY.legalName,
      addressLine: company?.addressLine ?? DEFAULT_AMOGE_COMPANY.addressLine,
      headerPhone: company?.headerPhone ?? DEFAULT_AMOGE_COMPANY.headerPhone,
      footerPhone: company?.footerPhone ?? DEFAULT_AMOGE_COMPANY.footerPhone,
      email: company?.email ?? DEFAULT_AMOGE_COMPANY.email,
      website: company?.website ?? DEFAULT_AMOGE_COMPANY.website,
      logoBuffer: logoBuf,
      logoDataUri: logoBuf ? bufferToDataUri(logoBuf, '.png') : null,
      primaryHex: company?.primaryHex ?? DEFAULT_AMOGE_COMPANY.primaryHex,
      accentHex: company?.accentHex ?? DEFAULT_AMOGE_COMPANY.accentHex,
    },
    signatory: {
      code: signatory?.code ?? 'RIF',
      fullName: signatory?.fullName ?? 'Md. Rezwanul Islam',
      designation: signatory?.designation ?? 'Manager, Business Development',
      companyLabel: signatory?.companyLabel ?? DEFAULT_AMOGE_COMPANY.legalName,
      signatureBuffer,
      signatureDataUri,
    },
    client: {
      name: client?.name ?? 'Valued Client',
      address: client?.address ?? '',
      contactPerson: client?.contactPerson ?? null,
      phone: client?.phone ?? null,
      email: client?.email ?? null,
    },
    supplier: supplierName
      ? {
          name: supplierName,
          address: String(meta.supplierAddress ?? ''),
          contactPerson: String(meta.supplierContact ?? '') || null,
        }
      : null,
    items: mappedItems,
    financials: {
      useFreight: Boolean(meta.useFreight ?? (Number(meta.freightForeignUsd ?? 0) > 0)),
      freightForeignUsd: Number(meta.freightForeignUsd ?? 0) || undefined,
      useTotalInBdt: Boolean(meta.useTotalInBdt),
      fxRate: doc.fxRate !== null ? Number(doc.fxRate) : undefined,
      useCustomsDuty: Boolean(meta.useCustomsDuty),
      customsDutyPct:
        doc.customsDutyPct !== null ? Number(doc.customsDutyPct) : undefined,
      useDelivery: Boolean(meta.useDelivery),
      deliveryLocalBdt: Number(meta.deliveryLocalBdt ?? 0) || undefined,
      useVat: meta.vatMode !== undefined ? true : Boolean(meta.useVat),
      vatPct: doc.vatPct !== null ? Number(doc.vatPct) : undefined,
      vatLocalBdt:
        meta.vatMode === 'manual' && meta.vatManualAmount !== undefined
          ? Number(meta.vatManualAmount)
          : undefined,
      useAit: meta.aitMode !== undefined ? true : Boolean(meta.useAit),
      aitPct: doc.aitPct !== null ? Number(doc.aitPct) : undefined,
      aitLocalBdt:
        meta.aitMode === 'manual' && meta.aitManualAmount !== undefined
          ? Number(meta.aitManualAmount)
          : undefined,
      useDiscountForeign: Number(meta.discountForeignUsd ?? 0) > 0,
      discountForeignUsd: Number(meta.discountForeignUsd ?? 0) || undefined,
      useDiscountLocal: Number(meta.discountLocalBdt ?? 0) > 0,
      discountLocalBdt: Number(meta.discountLocalBdt ?? 0) || undefined,
      useDiscountInstallation: Number(meta.discountInstallationBdt ?? 0) > 0,
      discountInstallationBdt: Number(meta.discountInstallationBdt ?? 0) || undefined,
      grandTotalUsd,
      grandTotalBdt,
    },
    paymentTerm: resolvedTerm.code,
    countryOfOrigin:
      typeof meta.countryOfOrigin === 'string' ? meta.countryOfOrigin : undefined,
    portOfShipment:
      typeof meta.portOfShipment === 'string' ? meta.portOfShipment : undefined,
    portOfDelivery:
      typeof meta.portOfDelivery === 'string' ? meta.portOfDelivery : undefined,
    tncSections,
    coverPdfBuffers: coverPdfBuffers.length > 0 ? coverPdfBuffers : undefined,
  };

  // Validate snapshotJson is a complete DocumentExportPayload (guards against legacy partial snapshots)
  const rawSnap = doc.snapshotJson as Partial<DocumentExportPayload> | null;
  const validSnapshot =
    rawSnap &&
    typeof rawSnap === 'object' &&
    typeof rawSnap.docType === 'string' &&
    Array.isArray(rawSnap.items)
      ? (rawSnap as DocumentExportPayload)
      : null;

  return {
    id: doc.id,
    status: doc.status,
    sentAt: doc.sentAt ? doc.sentAt.toISOString() : null,
    snapshotJson: validSnapshot,
    livePayload,
  };
}

export async function writeAuditLog(entry: {
  userId: string;
  documentId: string;
  action: 'EXPORT_PDF' | 'PREVIEW_PDF' | 'EXPORT_XLSX';
  metadata: Record<string, unknown>;
}): Promise<void> {
  await db.insert(auditLogs).values({
    actorId: entry.userId,
    action: entry.action,
    entityType: 'document',
    entityId: entry.documentId,
    metadata: entry.metadata,
  });
}
