/**
 * Idempotent Legacy ETL Migration Script for AMOGE Commercial Operations Platform.
 *
 * Migrates:
 *   - authorization/users.csv           -> users (random temp Argon2id password + mustResetPassword = true)
 *   - data_storage/clients.csv        -> clients (deduplicated by normalized name)
 *   - Price List *.xlsx / local_*.xlsx -> catalog_items
 *   - data_storage/projects/*.json    -> projects + documents + document_items
 *   - data_storage/challan.xlsx       -> documents (CHALLAN) + document_items
 *   - assets/covers/*.pdf             -> cover_assets (copies with UUID storage key)
 *
 * Usage:
 *   npx tsx scripts/migrate-legacy.ts --data-dir=./legacy_data
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import ExcelJS from 'exceljs';
import argon2 from 'argon2';
import { eq, sql } from 'drizzle-orm';
import { db, pool } from '../src/db';
import {
  users,
  clients,
  catalogItems,
  projects,
  documents,
  documentItems,
  coverAssets,
} from '../src/db/schema';
import { sanitizeBoqHtml, stripAllHtml } from '../src/lib/auth-guard';
import { determinePaymentTerm } from '../src/lib/amoge-rules';
import { getEnv } from '../src/lib/env';
import type { CatalogCategory, DocStatus, DocType, UserRole } from '../src/types/amoge';

function parseArgs(): { dataDir: string; dryRun: boolean } {
  const args = process.argv.slice(2);
  let dataDir = './legacy_data';
  let dryRun = false;
  for (const arg of args) {
    if (arg.startsWith('--data-dir=')) {
      dataDir = arg.slice('--data-dir='.length);
    } else if (arg === '--dry-run') {
      dryRun = true;
    }
  }
  return { dataDir: path.resolve(dataDir), dryRun };
}

function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function mapLegacyRole(raw: string | undefined): UserRole {
  const val = (raw ?? '').toLowerCase().trim();
  if (val.includes('admin')) return 'admin';
  if (val.includes('manager') || val.includes('bd')) return 'bd_manager';
  if (val.includes('account')) return 'accounts';
  if (val.includes('view')) return 'viewer';
  return 'sales_engineer';
}

function mapLegacyStatus(raw: string | undefined): DocStatus {
  const val = (raw ?? '').toLowerCase().trim();
  if (val === 'delivered') return 'delivered';
  if (val === 'sent') return 'sent';
  if (val === 'approved') return 'approved';
  if (val === 'in_review' || val === 'review' || val === 'pending') return 'in_review';
  if (val === 'cancelled' || val === 'canceled') return 'cancelled';
  return 'draft';
}

function mapLegacyCategory(raw: string | undefined): CatalogCategory {
  const val = (raw ?? '').toUpperCase();
  if (val.includes('CURTAIN') || val === 'FC') return 'FC';
  if (val.includes('DOOR') || val === 'FD') return 'FD';
  if (val.includes('PUMP') || val.includes('SPRINKLER') || val.includes('FPS')) return 'FPS';
  if (val.includes('DETECT') || val.includes('ALARM') || val.includes('FDS')) return 'FDS';
  return 'MISC';
}

function parseCsvText(raw: string): Record<string, string>[] {
  const matrix: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (raw[i + 1] === '"') { cell += '"'; i += 1; } else { inQuotes = false; }
      } else { cell += ch; }
    } else if (ch === '"') { inQuotes = true; }
    else if (ch === ',') { row.push(cell.trim()); cell = ''; }
    else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && raw[i + 1] === '\n') i += 1;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) matrix.push(row);
      row = []; cell = '';
    } else { cell += ch; }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c.length > 0)) matrix.push(row);
  }
  if (matrix.length < 2) return [];
  const headers = matrix[0]!.map((h) => h.trim());
  return matrix.slice(1).map((r) => {
    const rec: Record<string, string> = {};
    headers.forEach((h, idx) => { rec[h] = r[idx] ?? ''; });
    return rec;
  });
}

async function readTabularFile(filePath: string): Promise<Record<string, string>[]> {
  if (!fs.existsSync(filePath)) return [];
  if (filePath.toLowerCase().endsWith('.csv')) {
    return parseCsvText(fs.readFileSync(filePath, 'utf-8'));
  }
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);
  const ws = wb.worksheets[0];
  if (!ws) return [];
  return worksheetToRecords(ws);
}

function worksheetToRecords(ws: ExcelJS.Worksheet): Record<string, string>[] {
  const headers: string[] = [];
  const records: Record<string, string>[] = [];
  ws.eachRow((row, rowNumber) => {
    const vals: string[] = [];
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      const v = cell.value;
      if (v && typeof v === 'object' && 'richText' in v && Array.isArray(v.richText)) {
        vals[colNumber - 1] = v.richText.map((rt: { text: string }) => rt.text).join('').trim();
      } else if (v && typeof v === 'object' && 'result' in v) {
        vals[colNumber - 1] = String((v as { result: unknown }).result ?? '').trim();
      } else {
        vals[colNumber - 1] = v !== null && v !== undefined ? String(v).trim() : '';
      }
    });
    if (rowNumber === 1) {
      vals.forEach((h, i) => { headers[i] = h || `Col${i + 1}`; });
    } else if (headers.length > 0) {
      const rec: Record<string, string> = {};
      headers.forEach((h, i) => { rec[h] = vals[i] ?? ''; });
      records.push(rec);
    }
  });
  return records;
}

function toNum(value: unknown, fallback = 0): number {
  const n = Number(String(value ?? '').replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : fallback;
}

function toIsoDate(value: unknown): string {
  const s = String(value ?? '').trim();
  if (!s) return new Date().toISOString().slice(0, 10);
  const parsed = new Date(s);
  if (Number.isNaN(parsed.getTime())) return new Date().toISOString().slice(0, 10);
  return parsed.toISOString().slice(0, 10);
}

async function migrateUsers(dataDir: string, dryRun: boolean): Promise<string> {
  const filePath = path.join(dataDir, 'authorization', 'users.csv');
  const rows = await readTabularFile(filePath);
  console.log(`[etl:users] Found ${rows.length} rows in ${filePath}`);

  let fallbackOwnerId = '';
  const existingAdmin = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.role, 'admin'))
    .limit(1);
  if (existingAdmin[0]) {
    fallbackOwnerId = existingAdmin[0].id;
  }

  for (const row of rows) {
    const email = (row.email || row.Email || row.username || '').toLowerCase().trim();
    if (!email || !email.includes('@')) continue;
    const name = (row.name || row.Name || email.split('@')[0] || 'User').trim();
    const role = mapLegacyRole(row.role || row.Role);

    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (existing[0]) {
      if (!fallbackOwnerId) fallbackOwnerId = existing[0].id;
      continue;
    }

    if (dryRun) {
      console.log(`  [dry-run] Would insert user: ${email} (${role})`);
      continue;
    }

    // Never import legacy plaintext passwords! Generate random temp password and force reset.
    const randomTemp = crypto.randomBytes(24).toString('base64url');
    const passwordHash = await argon2.hash(randomTemp, {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    });

    const inserted = await db
      .insert(users)
      .values({
        name,
        email,
        passwordHash,
        role,
        isActive: true,
        mustResetPassword: true,
      })
      .onConflictDoNothing({ target: users.email })
      .returning({ id: users.id });

    if (inserted[0] && !fallbackOwnerId) {
      fallbackOwnerId = inserted[0].id;
    }
  }

  if (!fallbackOwnerId) {
    const anyUser = await db.select({ id: users.id }).from(users).limit(1);
    fallbackOwnerId = anyUser[0]?.id ?? '';
  }
  return fallbackOwnerId;
}

async function migrateClients(dataDir: string, dryRun: boolean): Promise<Map<string, string>> {
  const filePath = path.join(dataDir, 'data_storage', 'clients.csv');
  const rows = await readTabularFile(filePath);
  console.log(`[etl:clients] Found ${rows.length} rows in ${filePath}`);
  const map = new Map<string, string>();

  const existingAll = await db
    .select({ id: clients.id, normalizedName: clients.normalizedName })
    .from(clients);
  for (const row of existingAll) {
    map.set(row.normalizedName, row.id);
  }

  for (const row of rows) {
    const name = (
      row.name ||
      row.Name ||
      row.company ||
      row.Company ||
      row['Client Name'] ||
      ''
    ).trim();
    if (!name) continue;
    const norm = normalizeName(name);
    if (!norm || map.has(norm)) continue;

    if (dryRun) {
      console.log(`  [dry-run] Would insert client: ${name}`);
      continue;
    }

    const inserted = await db
      .insert(clients)
      .values({
        name,
        normalizedName: norm,
        address: (row.address || row.Address || '').trim(),
        contactPerson: (row.contact_person || row['Contact Person'] || row.contact || '').trim() || null,
        phone: (row.phone || row.Phone || '').trim() || null,
        email: (row.email || row.Email || '').trim() || null,
      })
      .onConflictDoNothing({ target: clients.normalizedName })
      .returning({ id: clients.id });

    if (inserted[0]) {
      map.set(norm, inserted[0].id);
    }
  }
  return map;
}

async function migrateCatalogExcel(dataDir: string, dryRun: boolean): Promise<void> {
  const candidates = fs
    .readdirSync(dataDir)
    .filter((f) => /\.xlsx$/i.test(f) && (f.toLowerCase().includes('price') || f.toLowerCase().includes('local')));

  for (const filename of candidates) {
    const fullPath = path.join(dataDir, filename);
    const isLocal = filename.toLowerCase().includes('local');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(fullPath);
    console.log(`[etl:catalog] Reading ${filename} (${wb.worksheets.length} sheets)...`);

    for (const sheet of wb.worksheets) {
      const sheetName = sheet.name;
      const rows = worksheetToRecords(sheet);
      let idx = 0;

      for (const row of rows) {
        idx += 1;
        const descRaw = String(
          row.Description ?? row.description ?? row['Item Description'] ?? row.Name ?? ''
        ).trim();
        if (!descRaw) continue;

        const model = String(row.Model ?? row.model ?? row['Model No'] ?? '').trim() || null;
        const make = String(row.Make ?? row.Brand ?? row.make ?? row.brand ?? '').trim() || null;
        const rawCode = String(
          row['Item Code'] ?? row.item_code ?? row.SKU ?? row.Code ?? model ?? ''
        ).trim();
        const itemCode =
          rawCode ||
          `${isLocal ? 'LOC' : 'FOR'}-${sheetName.replace(/[^A-Z0-9]/gi, '').slice(0, 4).toUpperCase()}-${idx}`;
        const hsCode = String(row['H.S. Code'] ?? row['HS Code'] ?? row.hs_code ?? '').trim() || null;
        const origin = String(row.Origin ?? row.origin ?? row['Country of Origin'] ?? '').trim() || null;
        const unit = String(row.Unit ?? row.unit ?? 'Nos').trim() || 'Nos';
        const poPrice = toNum(row['PO Price'] ?? row.po_price ?? row['Cost'] ?? 0, 0);
        const offerPrice = toNum(row['Offer Price'] ?? row.offer_price ?? row['Unit Price'] ?? 0, 0);
        const installPrice = toNum(row['Install Price'] ?? row.install_price ?? row['Installation'] ?? 0, 0);
        const category = mapLegacyCategory(String(row.Category ?? sheetName));
        const descHtml = sanitizeBoqHtml(descRaw);
        const descText = stripAllHtml(descHtml);

        if (dryRun) continue;

        await db
          .insert(catalogItems)
          .values({
            itemCode,
            source: isLocal ? 'local' : 'foreign',
            category,
            make,
            model,
            hsCode,
            origin,
            unit,
            descriptionHtml: descHtml || descRaw,
            descriptionText: descText || descRaw,
            poPrice: poPrice > 0 ? poPrice.toFixed(2) : null,
            offerPrice: offerPrice > 0 ? offerPrice.toFixed(2) : null,
            installPrice: installPrice > 0 ? installPrice.toFixed(2) : null,
            pricingRule: category === 'FD' ? 'half_list_fd' : 'standard',
            isActive: true,
          })
          .onConflictDoNothing({ target: catalogItems.itemCode });
      }
    }
  }
}

async function migrateCovers(dataDir: string, dryRun: boolean): Promise<void> {
  const coversDir = path.join(dataDir, 'assets', 'covers');
  if (!fs.existsSync(coversDir)) {
    console.log(`[etl:covers] No covers directory found at ${coversDir}; skipping.`);
    return;
  }
  const destDir = path.resolve(getEnv().COVER_STORAGE_DIR);
  if (!dryRun) {
    fs.mkdirSync(destDir, { recursive: true });
  }

  const files = fs.readdirSync(coversDir).filter((f) => /\.pdf$/i.test(f));
  console.log(`[etl:covers] Found ${files.length} cover PDFs.`);

  for (const filename of files) {
    const ext = path.extname(filename);
    const storageKey = `${crypto.randomUUID()}${ext.toLowerCase()}`;
    const title = path.basename(filename, ext).replace(/[_-]+/g, ' ').trim();
    const category = mapLegacyCategory(filename);

    if (dryRun) {
      console.log(`  [dry-run] Would copy cover: ${filename} -> ${storageKey}`);
      continue;
    }

    fs.copyFileSync(path.join(coversDir, filename), path.join(destDir, storageKey));
    await db
      .insert(coverAssets)
      .values({
        title,
        category,
        filename,
        storageKey,
        mimeType: 'application/pdf',
        isActive: true,
      })
      .onConflictDoNothing({ target: coverAssets.storageKey });
  }
}

async function migrateProjectsAndDocs(
  dataDir: string,
  clientMap: Map<string, string>,
  fallbackOwnerId: string,
  dryRun: boolean
): Promise<void> {
  const projectsDir = path.join(dataDir, 'data_storage', 'projects');
  if (!fs.existsSync(projectsDir)) {
    console.log(`[etl:projects] Directory not found: ${projectsDir}; skipping.`);
    return;
  }
  if (!fallbackOwnerId && !dryRun) {
    console.warn('[etl:projects] No user available to own migrated projects; run db:seed first.');
    return;
  }

  const files = fs.readdirSync(projectsDir).filter((f) => /\.json$/i.test(f));
  console.log(`[etl:projects] Found ${files.length} legacy project JSON files.`);

  for (const file of files) {
    const raw = fs.readFileSync(path.join(projectsDir, file), 'utf-8');
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      console.warn(`  [warn] Invalid JSON in ${file}; skipping.`);
      continue;
    }

    const baseName = path.basename(file, '.json');
    const refNumber = String(data.referenceNumber ?? data.reference_number ?? baseName).trim();
    const projectTitle = String(data.projectTitle ?? data.projectName ?? data.title ?? refNumber).trim();
    const clientName = String(data.clientName ?? data.companyName ?? 'Unknown Client').trim();
    const clientNorm = normalizeName(clientName) || 'unknown client';

    if (dryRun) {
      console.log(`  [dry-run] Would migrate project/doc: ${refNumber} (${clientName})`);
      continue;
    }

    let clientId = clientMap.get(clientNorm);
    if (!clientId) {
      const inserted = await db
        .insert(clients)
        .values({
          name: clientName,
          normalizedName: clientNorm,
          address: String(data.clientAddress ?? data.address ?? '').trim(),
        })
        .onConflictDoNothing({ target: clients.normalizedName })
        .returning({ id: clients.id });
      if (inserted[0]) {
        clientId = inserted[0].id;
      } else {
        const fetched = await db
          .select({ id: clients.id })
          .from(clients)
          .where(eq(clients.normalizedName, clientNorm))
          .limit(1);
        clientId = fetched[0]!.id;
      }
      clientMap.set(clientNorm, clientId);
    }

    const projectCode = `LEG-${baseName.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24)}`;
    let projectId: string;
    const existingProject = await db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.projectCode, projectCode))
      .limit(1);

    if (existingProject[0]) {
      projectId = existingProject[0].id;
    } else {
      const insertedProj = await db
        .insert(projects)
        .values({
          projectCode,
          title: projectTitle,
          siteAddress: String(data.siteAddress ?? data.clientAddress ?? '').trim() || null,
          clientId,
          ownerId: fallbackOwnerId,
          categories: ['FDS'],
          status: 'active',
        })
        .returning({ id: projects.id });
      projectId = insertedProj[0]!.id;
    }

    const existingDoc = await db
      .select({ id: documents.id })
      .from(documents)
      .where(eq(documents.fullRef, refNumber))
      .limit(1);
    if (existingDoc[0]) continue;

    const rawType = String(data.docType ?? data.type ?? 'FO').toUpperCase();
    const docType: DocType = (['FO', 'PI', 'PO', 'WO', 'CHALLAN', 'DN'].includes(rawType)
      ? rawType
      : 'FO') as DocType;
    const status = mapLegacyStatus(String(data.status ?? 'draft'));
    const itemsRaw = Array.isArray(data.items)
      ? (data.items as Record<string, unknown>[])
      : Array.isArray(data.boqItems)
        ? (data.boqItems as Record<string, unknown>[])
        : [];

    let foreignUsdTotal = 0;
    let localBdtTotal = 0;
    const parsedItems = itemsRaw.map((item, index) => {
      const qty = toNum(item.qty ?? item.quantity ?? 1, 1);
      const foreignUnit = toNum(item.foreignUnitUsd ?? item.offer_price ?? item.unitPrice ?? 0, 0);
      const poUnit = toNum(item.poUnitUsd ?? item.po_price ?? 0, 0);
      const localUnit = toNum(item.localUnitBdt ?? item.localPrice ?? 0, 0);
      const installUnit = toNum(item.installUnitBdt ?? item.installPrice ?? 0, 0);
      foreignUsdTotal += qty * foreignUnit;
      localBdtTotal += qty * (localUnit + installUnit);

      return {
        sectionName: String(item.sectionName ?? item.section ?? 'Section 1: Primary Material Details'),
        sortOrder: index,
        itemCode: String(item.itemCode ?? item.sku ?? item.model ?? '').trim() || null,
        descriptionHtml: sanitizeBoqHtml(
          String(item.descriptionHtml ?? item.description ?? 'Imported Item')
        ),
        hsCode: String(item.hsCode ?? item.hs_code ?? '').trim() || null,
        origin: String(item.origin ?? '').trim() || null,
        netWeightKg: item.netWeightKg ? toNum(item.netWeightKg).toFixed(3) : null,
        qty: qty.toFixed(3),
        unit: String(item.unit ?? 'Nos').trim() || 'Nos',
        poUnitUsd: poUnit > 0 ? poUnit.toFixed(2) : null,
        foreignUnitUsd: foreignUnit > 0 ? foreignUnit.toFixed(2) : null,
        localUnitBdt: localUnit > 0 ? localUnit.toFixed(2) : null,
        installUnitBdt: installUnit > 0 ? installUnit.toFixed(2) : null,
        deliveredQty: status === 'delivered' ? qty.toFixed(3) : '0.000',
      };
    });

    const insertedDoc = await db
      .insert(documents)
      .values({
        projectId,
        docType,
        baseRef: refNumber,
        version: 1,
        fullRef: refNumber,
        title: projectTitle,
        status,
        issueDate: toIsoDate(data.issueDate ?? data.date ?? data.lastModified),
        sentAt: status === 'sent' || status === 'delivered' ? new Date() : null,
        paymentTerm: determinePaymentTerm(foreignUsdTotal),
        fxRate: toNum(data.fxRate ?? data.conversionRate ?? 122, 122).toFixed(4),
        grandTotalUsd: foreignUsdTotal.toFixed(2),
        grandTotalBdt: localBdtTotal.toFixed(2),
        createdById: fallbackOwnerId,
      })
      .returning({ id: documents.id });

    const docId = insertedDoc[0]!.id;
    if (parsedItems.length > 0) {
      await db.insert(documentItems).values(
        parsedItems.map((it) => ({ ...it, documentId: docId }))
      );
    }
  }
}

async function migrateChallans(
  dataDir: string,
  clientMap: Map<string, string>,
  fallbackOwnerId: string,
  dryRun: boolean
): Promise<void> {
  const challanPath = path.join(dataDir, 'data_storage', 'challan.xlsx');
  if (!fs.existsSync(challanPath)) {
    console.log(`[etl:challan] Not found: ${challanPath}; skipping.`);
    return;
  }
  const rows = await readTabularFile(challanPath);
  console.log(`[etl:challan] Found ${rows.length} rows in ${challanPath}`);
  if (dryRun || rows.length === 0 || !fallbackOwnerId) return;

  const grouped = new Map<string, Record<string, string>[]>();
  for (const row of rows) {
    const ref = (row.Ref ?? row['Challan Ref'] ?? row.referenceNumber ?? '').trim();
    if (!ref) continue;
    const list = grouped.get(ref) ?? [];
    list.push(row);
    grouped.set(ref, list);
  }

  for (const [ref, items] of grouped.entries()) {
    const existing = await db
      .select({ id: documents.id })
      .from(documents)
      .where(eq(documents.fullRef, ref))
      .limit(1);
    if (existing[0]) continue;

    const first = items[0]!;
    const clientName = (first.Client ?? first['Client Name'] ?? 'Legacy Challan Client').trim();
    const clientNorm = normalizeName(clientName) || 'legacy challan client';
    let clientId = clientMap.get(clientNorm);
    if (!clientId) {
      const insertedClient = await db
        .insert(clients)
        .values({ name: clientName, normalizedName: clientNorm, address: first.Address ?? '' })
        .onConflictDoNothing({ target: clients.normalizedName })
        .returning({ id: clients.id });
      clientId =
        insertedClient[0]?.id ??
        (
          await db
            .select({ id: clients.id })
            .from(clients)
            .where(eq(clients.normalizedName, clientNorm))
            .limit(1)
        )[0]!.id;
      clientMap.set(clientNorm, clientId);
    }

    const projectCode = `CH-${ref.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24)}`;
    let projectId = (
      await db
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.projectCode, projectCode))
        .limit(1)
    )[0]?.id;

    if (!projectId) {
      const insertedProj = await db
        .insert(projects)
        .values({
          projectCode,
          title: `Challan ${ref}`,
          clientId,
          ownerId: fallbackOwnerId,
          categories: ['MISC'],
          status: 'active',
        })
        .returning({ id: projects.id });
      projectId = insertedProj[0]!.id;
    }

    const insertedDoc = await db
      .insert(documents)
      .values({
        projectId,
        docType: 'CHALLAN',
        baseRef: ref,
        version: 1,
        fullRef: ref,
        title: `Delivery Challan ${ref}`,
        status: 'delivered',
        issueDate: toIsoDate(first.Date ?? first.date),
        sentAt: new Date(),
        createdById: fallbackOwnerId,
      })
      .returning({ id: documents.id });

    await db.insert(documentItems).values(
      items.map((row, idx) => ({
        documentId: insertedDoc[0]!.id,
        sectionName: 'Delivered Items',
        sortOrder: idx,
        descriptionHtml: sanitizeBoqHtml(row.Description ?? row.Item ?? 'Delivered item'),
        qty: toNum(row.Qty ?? row.Quantity ?? 1, 1).toFixed(3),
        deliveredQty: toNum(row.Qty ?? row.Quantity ?? 1, 1).toFixed(3),
        unit: (row.Unit ?? 'Nos').trim() || 'Nos',
      }))
    );
  }
}

async function main() {
  const { dataDir, dryRun } = parseArgs();
  console.log(`[etl] Starting AMOGE legacy migration from: ${dataDir} (dryRun=${dryRun})`);
  await db.execute(sql`CREATE EXTENSION IF NOT EXISTS "pg_trgm"`);
  await db.execute(sql`CREATE EXTENSION IF NOT EXISTS "vector"`);

  const fallbackOwnerId = await migrateUsers(dataDir, dryRun);
  const clientMap = await migrateClients(dataDir, dryRun);
  await migrateCatalogExcel(dataDir, dryRun);
  await migrateCovers(dataDir, dryRun);
  await migrateProjectsAndDocs(dataDir, clientMap, fallbackOwnerId, dryRun);
  await migrateChallans(dataDir, clientMap, fallbackOwnerId, dryRun);

  console.log('[etl] Completed successfully.');
}

main()
  .then(async () => {
    await pool.end();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('[etl] Failed:', err);
    await pool.end();
    process.exit(1);
  });
