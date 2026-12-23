import path from 'node:path';
import fs from 'node:fs';
import ExcelJS from 'exceljs';
import { Pool } from 'pg';

const APP_DIR = path.resolve(__dirname, '..');
const DEFAULT_EXCEL = path.join(APP_DIR, 'price-lists', 'AMOGE_Master_Price_List.xlsx');
const SHEET_NAME = 'Master_Price_List';

function loadEnvFile(envPath: string) {
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!m) continue;
    const key = m[1]!;
    let val = m[2]!.trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

function parseArgs(): { mode: 'new' | 'override'; file: string } {
  const args = process.argv.slice(2);
  let mode: 'new' | 'override' | null = null;
  let file = DEFAULT_EXCEL;
  for (const a of args) {
    if (a.startsWith('--mode=')) {
      const m = a.slice('--mode='.length).trim().toLowerCase();
      if (m === 'new' || m === 'override') mode = m;
    } else if (a.startsWith('--file=')) {
      file = path.resolve(a.slice('--file='.length).trim());
    }
  }
  if (!mode) {
    console.error('Usage: npx tsx scripts/sync-prices.ts --mode=new|override [--file=path/to.xlsx]');
    process.exit(1);
  }
  return { mode, file };
}

function cellStr(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') {
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((r) => r.text).join('').trim();
    }
    if ('result' in val && val.result !== undefined && val.result !== null) {
      return String(val.result).trim();
    }
    if (val instanceof Date) {
      return val.toISOString().slice(0, 10);
    }
  }
  return String(val).trim();
}

function cellNum(val: ExcelJS.CellValue): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'object' && 'result' in val) {
    val = val.result as ExcelJS.CellValue;
  }
  if (typeof val === 'number') return Number.isFinite(val) && val >= 0 ? val : null;
  const cleaned = String(val).replace(/[,$\sBDT]/gi, '').trim();
  if (!cleaned || cleaned === '-' || cleaned === '─') return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function parseBool(val: ExcelJS.CellValue, fallback: boolean): boolean {
  const s = cellStr(val).toUpperCase();
  if (!s) return fallback;
  if (s === 'YES' || s === 'TRUE' || s === '1' || s === 'Y') return true;
  if (s === 'NO' || s === 'FALSE' || s === '0' || s === 'N') return false;
  return fallback;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

interface ParsedRow {
  itemCode: string;
  source: 'foreign' | 'local';
  category: 'FDS' | 'FPS' | 'FD' | 'FC' | 'MISC';
  make: string | null;
  model: string | null;
  approvals: string | null;
  hsCode: string | null;
  origin: string | null;
  netWeightKg: string | null;
  unit: string;
  descriptionText: string;
  descriptionHtml: string;
  poPrice: string | null;
  offerPrice: string | null;
  installPrice: string | null;
  pricingRule: 'standard' | 'half_list_fd';
  isOutdated: boolean;
  outdatedReason: string | null;
  sourceFile: string | null;
  priceDate: string | null;
  isActive: boolean;
}

async function main() {
  loadEnvFile(path.join(APP_DIR, '.env'));
  const { mode, file } = parseArgs();

  if (!fs.existsSync(file)) {
    console.error(`[ERROR] Master Excel not found: ${file}`);
    process.exit(1);
  }
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    console.error('[ERROR] DATABASE_URL missing in .env');
    process.exit(1);
  }

  console.log(`\n[SYNC] Mode: ${mode === 'new' ? 'UPDATE NEW ITEMS ONLY' : 'FULL OVERRIDE (ALL PRICES)'}`);
  console.log(`[SYNC] File: ${file}`);

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const ws = wb.getWorksheet(SHEET_NAME) ?? wb.worksheets[0];
  if (!ws) {
    console.error('[ERROR] Workbook has no worksheets.');
    process.exit(1);
  }

  // Map header row dynamically
  const headerMap = new Map<string, number>();
  const headerRow = ws.getRow(1);
  headerRow.eachCell((cell, colNumber) => {
    const key = cellStr(cell.value).toLowerCase().replace(/\s+/g, '_');
    if (key) headerMap.set(key, colNumber);
  });

  const requiredCols = ['item_code', 'description'];
  for (const rc of requiredCols) {
    if (!headerMap.has(rc)) {
      console.error(`[ERROR] Missing required column "${rc}" in sheet "${ws.name}".`);
      process.exit(1);
    }
  }

  const col = (name: string) => headerMap.get(name) ?? 0;
  const rows: ParsedRow[] = [];
  const seenCodes = new Set<string>();
  let skippedInvalid = 0;

  ws.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const itemCode = cellStr(row.getCell(col('item_code')).value);
    const descText = cellStr(row.getCell(col('description')).value);
    if (!itemCode || !descText) {
      if (itemCode || descText) skippedInvalid++;
      return;
    }
    if (seenCodes.has(itemCode)) {
      console.warn(`[WARN] Duplicate item_code "${itemCode}" at row ${rowNumber} — keeping first occurrence.`);
      skippedInvalid++;
      return;
    }
    seenCodes.add(itemCode);

    const srcRaw = (col('source') ? cellStr(row.getCell(col('source')).value) : 'foreign').toLowerCase();
    const source: 'foreign' | 'local' = srcRaw === 'local' ? 'local' : 'foreign';

    const catRaw = (col('category') ? cellStr(row.getCell(col('category')).value) : 'MISC').toUpperCase();
    const category = (['FDS', 'FPS', 'FD', 'FC', 'MISC'].includes(catRaw) ? catRaw : 'MISC') as ParsedRow['category'];

    const prRaw = (col('pricing_rule') ? cellStr(row.getCell(col('pricing_rule')).value) : 'standard').toLowerCase();
    const pricingRule: 'standard' | 'half_list_fd' = prRaw === 'half_list_fd' ? 'half_list_fd' : 'standard';

    const wt = col('net_weight_kg') ? cellNum(row.getCell(col('net_weight_kg')).value) : null;
    const po = col('po_price') ? cellNum(row.getCell(col('po_price')).value) : null;
    const offer = col('offer_price') ? cellNum(row.getCell(col('offer_price')).value) : null;
    const inst = col('install_price') ? cellNum(row.getCell(col('install_price')).value) : null;

    const cleanOrNull = (name: string) => {
      const c = col(name);
      if (!c) return null;
      const s = cellStr(row.getCell(c).value);
      return s ? s : null;
    };

    rows.push({
      itemCode,
      source,
      category,
      make: cleanOrNull('make'),
      model: cleanOrNull('model'),
      approvals: cleanOrNull('approvals'),
      hsCode: cleanOrNull('hs_code'),
      origin: cleanOrNull('origin'),
      netWeightKg: wt !== null ? wt.toFixed(3) : null,
      unit: cleanOrNull('unit') || 'Nos',
      descriptionText: descText,
      descriptionHtml: escapeHtml(descText),
      poPrice: po !== null ? po.toFixed(2) : null,
      offerPrice: offer !== null ? offer.toFixed(2) : null,
      installPrice: inst !== null ? inst.toFixed(2) : null,
      pricingRule,
      isOutdated: col('is_outdated') ? parseBool(row.getCell(col('is_outdated')).value, false) : false,
      outdatedReason: cleanOrNull('outdated_reason'),
      sourceFile: cleanOrNull('source_file'),
      priceDate: cleanOrNull('price_date'),
      isActive: col('is_active') ? parseBool(row.getCell(col('is_active')).value, true) : true,
    });
  });

  if (rows.length === 0) {
    console.error('[ERROR] No valid rows found in Excel.');
    process.exit(1);
  }

  const freshCount = rows.filter((r) => !r.isOutdated).length;
  const outdatedCount = rows.filter((r) => r.isOutdated).length;
  console.log(`[SYNC] Parsed ${rows.length} unique rows (${freshCount} fresh, ${outdatedCount} outdated/red-tagged, ${skippedInvalid} skipped).`);

  const pool = new Pool({ connectionString: dbUrl });
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Ensure schema columns exist even on fresh DB
    await client.query(`
      ALTER TABLE catalog_items ADD COLUMN IF NOT EXISTS is_outdated boolean NOT NULL DEFAULT false;
      ALTER TABLE catalog_items ADD COLUMN IF NOT EXISTS outdated_reason text;
      ALTER TABLE catalog_items ADD COLUMN IF NOT EXISTS source_file text;
      ALTER TABLE catalog_items ADD COLUMN IF NOT EXISTS price_date text;
    `);

    const existingRes = await client.query<{ item_code: string }>('SELECT item_code FROM catalog_items');
    const existingSet = new Set(existingRes.rows.map((r) => r.item_code));

    let inserted = 0;
    let updated = 0;
    let unchangedSkipped = 0;
    let deactivated = 0;

    if (mode === 'new') {
      const insertSql = `
        INSERT INTO catalog_items (
          item_code, source, category, make, model, approvals, hs_code, origin,
          net_weight_kg, unit, description_html, description_text,
          po_price, offer_price, install_price, pricing_rule,
          is_outdated, outdated_reason, source_file, price_date, is_active, updated_at
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,NOW()
        )
        ON CONFLICT (item_code) DO NOTHING
      `;
      for (const r of rows) {
        if (existingSet.has(r.itemCode)) {
          unchangedSkipped++;
          continue;
        }
        const res = await client.query(insertSql, [
          r.itemCode, r.source, r.category, r.make, r.model, r.approvals, r.hsCode, r.origin,
          r.netWeightKg, r.unit, r.descriptionHtml, r.descriptionText,
          r.poPrice, r.offerPrice, r.installPrice, r.pricingRule,
          r.isOutdated, r.outdatedReason, r.sourceFile, r.priceDate, r.isActive,
        ]);
        if (res.rowCount && res.rowCount > 0) inserted++;
        else unchangedSkipped++;
      }
    } else {
      // Full Override: atomic upsert (preserves row UUIDs & document_items FK links!) + deactivate absent SKUs
      const upsertSql = `
        INSERT INTO catalog_items (
          item_code, source, category, make, model, approvals, hs_code, origin,
          net_weight_kg, unit, description_html, description_text,
          po_price, offer_price, install_price, pricing_rule,
          is_outdated, outdated_reason, source_file, price_date, is_active, updated_at
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,NOW()
        )
        ON CONFLICT (item_code) DO UPDATE SET
          source = EXCLUDED.source,
          category = EXCLUDED.category,
          make = EXCLUDED.make,
          model = EXCLUDED.model,
          approvals = EXCLUDED.approvals,
          hs_code = EXCLUDED.hs_code,
          origin = EXCLUDED.origin,
          net_weight_kg = EXCLUDED.net_weight_kg,
          unit = EXCLUDED.unit,
          description_html = EXCLUDED.description_html,
          description_text = EXCLUDED.description_text,
          po_price = EXCLUDED.po_price,
          offer_price = EXCLUDED.offer_price,
          install_price = EXCLUDED.install_price,
          pricing_rule = EXCLUDED.pricing_rule,
          is_outdated = EXCLUDED.is_outdated,
          outdated_reason = EXCLUDED.outdated_reason,
          source_file = EXCLUDED.source_file,
          price_date = EXCLUDED.price_date,
          is_active = EXCLUDED.is_active,
          updated_at = NOW()
      `;
      for (const r of rows) {
        await client.query(upsertSql, [
          r.itemCode, r.source, r.category, r.make, r.model, r.approvals, r.hsCode, r.origin,
          r.netWeightKg, r.unit, r.descriptionHtml, r.descriptionText,
          r.poPrice, r.offerPrice, r.installPrice, r.pricingRule,
          r.isOutdated, r.outdatedReason, r.sourceFile, r.priceDate, r.isActive,
        ]);
        if (existingSet.has(r.itemCode)) updated++;
        else inserted++;
      }

      const codesArr = rows.map((r) => r.itemCode);
      const deactRes = await client.query(
        `UPDATE catalog_items SET is_active = false, updated_at = NOW()
         WHERE is_active = true AND NOT (item_code = ANY($1::text[]))`,
        [codesArr],
      );
      deactivated = deactRes.rowCount ?? 0;
    }

    const totalRes = await client.query<{ active: number; outdated: number }>(
      `SELECT
         count(*) FILTER (WHERE is_active)::int AS active,
         count(*) FILTER (WHERE is_active AND is_outdated)::int AS outdated
       FROM catalog_items`,
    );
    const activeTotal = totalRes.rows[0]?.active ?? 0;
    const outdatedTotal = totalRes.rows[0]?.outdated ?? 0;

    await client.query(
      `INSERT INTO audit_logs (actor_email, actor_role, action, entity_type, entity_id, metadata)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [
        'cli-sync@amoge.local',
        'admin',
        'CATALOG_BULK_SYNC',
        'catalog_item',
        null,
        JSON.stringify({ mode, file: path.basename(file), inserted, updated, unchangedSkipped, deactivated, activeTotal, outdatedTotal }),
      ],
    );

    await client.query('COMMIT');

    console.log('\n============================================================');
    console.log('  SYNC COMPLETED SUCCESSFULLY');
    console.log('============================================================');
    console.log(`  Mode:            ${mode === 'new' ? 'Update New Items Only' : 'Full Override'}`);
    console.log(`  Inserted:        ${inserted}`);
    console.log(`  Updated:         ${updated}`);
    console.log(`  Skipped (exist): ${unchangedSkipped}`);
    console.log(`  Deactivated:     ${deactivated}`);
    console.log(`  DB Active Total: ${activeTotal} (${activeTotal - outdatedTotal} Fresh, ${outdatedTotal} Outdated/Red-Tagged)`);
    console.log('============================================================\n');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[ERROR] Sync failed — transaction rolled back:', err);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[ERROR]', err);
  process.exit(1);
});
