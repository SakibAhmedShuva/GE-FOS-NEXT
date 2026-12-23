import path from 'node:path';
import crypto from 'node:crypto';
import ExcelJS from 'exceljs';
import pdfParse from 'pdf-parse';
import { eq, ilike, or } from 'drizzle-orm';
import { db } from '@/db';
import { catalogItems } from '@/db/schema';
import { requireAuth, stripSensitiveFields } from '@/lib/auth-guard';
import { handleRouteError, jsonError, jsonOk } from '@/lib/api-utils';
import type { CatalogItemDTO, CopilotParsedItem } from '@/types/amoge';

interface RawExtractedLine {
  description: string;
  model: string | null;
  qty: number;
  unit: string;
  unitPrice: number | null;
  hsCode: string | null;
}

function toNum(v: unknown, fallback = 0): number {
  const n = Number(String(v ?? '').replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? n : fallback;
}

function parseCsvMatrix(raw: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (raw[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r') {
      if (raw[i + 1] === '\n') i += 1;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  return rows;
}

function rowsToExtractedLines(rows: Record<string, unknown>[]): RawExtractedLine[] {
  const lines: RawExtractedLine[] = [];
  for (const row of rows) {
    const desc = String(
      row.Description ?? row.description ?? row['Item Description'] ?? row.Item ?? row.Name ?? ''
    ).trim();
    if (!desc || desc.length < 3) continue;

    const model =
      String(row.Model ?? row.model ?? row['Model No'] ?? row.PartNo ?? '').trim() || null;
    const qty = Math.max(0.001, toNum(row.Qty ?? row.qty ?? row.Quantity ?? 1, 1));
    const unit = String(row.Unit ?? row.unit ?? 'Nos').trim() || 'Nos';
    const rawPrice = toNum(
      row['Unit Price'] ?? row.Price ?? row['List Price'] ?? row.Rate ?? row.price ?? 0,
      0
    );
    const hsCode =
      String(row['H.S. Code'] ?? row['HS Code'] ?? row.hs_code ?? '').trim() || null;

    lines.push({
      description: desc,
      model,
      qty,
      unit,
      unitPrice: rawPrice > 0 ? rawPrice : null,
      hsCode,
    });
  }
  return lines;
}

async function extractLinesFromExcel(buffer: Buffer, ext: string): Promise<RawExtractedLine[]> {
  if (ext === '.csv') {
    const matrix = parseCsvMatrix(buffer.toString('utf-8'));
    if (matrix.length < 2) return [];
    const headers = matrix[0]!.map((h) => h.trim());
    const records: Record<string, unknown>[] = [];
    for (let r = 1; r < matrix.length; r += 1) {
      const rec: Record<string, unknown> = {};
      headers.forEach((h, idx) => {
        rec[h] = matrix[r]?.[idx] ?? '';
      });
      records.push(rec);
    }
    return rowsToExtractedLines(records);
  }

  const wb = new ExcelJS.Workbook();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await wb.xlsx.load(buffer as any);
  const ws = wb.worksheets[0];
  if (!ws) return [];

  const headers: string[] = [];
  const records: Record<string, unknown>[] = [];
  ws.eachRow((row, rowNumber) => {
    const vals: string[] = [];
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      const rawVal = cell.value;
      let text = '';
      if (rawVal && typeof rawVal === 'object' && 'richText' in rawVal && Array.isArray(rawVal.richText)) {
        text = rawVal.richText.map((rt: { text: string }) => rt.text).join('');
      } else if (rawVal && typeof rawVal === 'object' && 'result' in rawVal) {
        text = String((rawVal as { result: unknown }).result ?? '');
      } else if (rawVal !== null && rawVal !== undefined) {
        text = String(rawVal);
      }
      vals[colNumber - 1] = text.trim();
    });

    if (rowNumber === 1) {
      for (let i = 0; i < vals.length; i += 1) {
        headers[i] = vals[i] || `Col${i + 1}`;
      }
    } else if (headers.length > 0) {
      const rec: Record<string, unknown> = {};
      headers.forEach((h, idx) => {
        rec[h] = vals[idx] ?? '';
      });
      records.push(rec);
    }
  });

  return rowsToExtractedLines(records);
}

function extractLinesFromPdfText(text: string): RawExtractedLine[] {
  const lines: RawExtractedLine[] = [];
  const rawLines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 8);

  const linePattern =
    /^(?:\d+[\.)]\s+)?(.+?)\s+(\d+(?:\.\d{1,3})?)\s+(Nos|No|Set|Sets|Lot|Mtr|M|Pcs|Pc|Roll|Rolls|Kg|Ea)\b(?:\s+\$?([\d,]+(?:\.\d{1,2})?))?/i;

  for (const raw of rawLines) {
    const match = linePattern.exec(raw);
    if (!match) continue;
    const desc = (match[1] ?? '').trim();
    if (desc.length < 3) continue;
    const qty = toNum(match[2], 1);
    const unit = (match[3] ?? 'Nos').trim();
    const price = match[4] ? toNum(match[4], 0) : 0;

    const modelMatch = /\b(?:Model[:\s]+)?([A-Z]{2,5}[-/][A-Z0-9-]{2,15})\b/i.exec(desc);
    const hsMatch = /\b(\d{4}\.\d{2}\.\d{2})\b/.exec(raw);

    lines.push({
      description: desc,
      model: modelMatch ? modelMatch[1]! : null,
      qty: qty > 0 ? qty : 1,
      unit,
      unitPrice: price > 0 ? price : null,
      hsCode: hsMatch ? hsMatch[1]! : null,
    });
  }
  return lines;
}

function computeTokenConfidence(queryText: string, candidateText: string, exactModel: boolean): number {
  if (exactModel) return 96;
  const qTokens = new Set(
    queryText
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2)
  );
  if (qTokens.size === 0) return 0;
  const cLower = candidateText.toLowerCase();
  let hits = 0;
  for (const t of qTokens) {
    if (cLower.includes(t)) hits += 1;
  }
  return Math.min(92, Math.round((hits / qTokens.size) * 100));
}

/**
 * Parses an uploaded Excel (.xlsx/.csv) or PDF RFQ / NAFFCO quote
 * and matches extracted line items against `catalogItems` with confidence scores.
 */
export async function POST(req: Request) {
  try {
    const actor = await requireAuth();
    const formData = await req.formData();
    const file = formData.get('file');

    if (!(file instanceof File)) {
      return jsonError('Missing file field (Excel or PDF RFQ/quote required)', 400);
    }

    const MAX_COPILOT_FILE_BYTES = 15 * 1024 * 1024;
    if (file.size <= 0 || file.size > MAX_COPILOT_FILE_BYTES) {
      return jsonError('File exceeds maximum allowed size of 15 MB', 413);
    }

    const ext = path.extname(file.name).toLowerCase();
    const buffer = Buffer.from(await file.arrayBuffer());
    let extracted: RawExtractedLine[] = [];

    if (ext === '.xlsx' || ext === '.csv') {
      extracted = await extractLinesFromExcel(buffer, ext);
    } else if (ext === '.pdf') {
      const parsedPdf = await pdfParse(buffer);
      extracted = extractLinesFromPdfText(parsedPdf.text);
    } else {
      return jsonError('Unsupported file type. Upload .xlsx, .csv, or .pdf.', 400);
    }

    const results: CopilotParsedItem[] = [];

    for (const line of extracted.slice(0, 150)) {
      const keywords = line.description
        .replace(/[^a-zA-Z0-9\s-]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3)
        .slice(0, 3);

      const conditions = [];
      if (line.model) {
        conditions.push(ilike(catalogItems.model, `%${line.model}%`));
        conditions.push(ilike(catalogItems.itemCode, `%${line.model}%`));
      }
      for (const kw of keywords) {
        conditions.push(ilike(catalogItems.descriptionText, `%${kw}%`));
      }

      const candidates =
        conditions.length > 0
          ? await db
              .select()
              .from(catalogItems)
              .where(or(...conditions))
              .limit(10)
          : [];

      let bestMatch: CatalogItemDTO | null = null;
      let bestScore = 0;

      for (const cand of candidates) {
        if (!cand.isActive) continue;
        const exactModel = Boolean(
          line.model &&
            cand.model &&
            cand.model.toLowerCase() === line.model.toLowerCase()
        );
        const score = computeTokenConfidence(
          line.description,
          `${cand.descriptionText} ${cand.model ?? ''} ${cand.make ?? ''}`,
          exactModel
        );
        if (score > bestScore) {
          bestScore = score;
          bestMatch = {
            id: cand.id,
            itemCode: cand.itemCode,
            source: cand.source,
            category: cand.category,
            make: cand.make,
            model: cand.model,
            approvals: cand.approvals,
            hsCode: cand.hsCode,
            origin: cand.origin,
            netWeightKg: cand.netWeightKg ? Number(cand.netWeightKg) : null,
            unit: cand.unit,
            descriptionHtml: cand.descriptionHtml,
            descriptionText: cand.descriptionText,
            poPrice: cand.poPrice ? Number(cand.poPrice) : null,
            offerPrice: cand.offerPrice ? Number(cand.offerPrice) : null,
            installPrice: cand.installPrice ? Number(cand.installPrice) : null,
            pricingRule: cand.pricingRule,
            isActive: cand.isActive,
            relevanceScore: score / 100,
          };
        }
      }

      const confidenceBand =
        bestScore >= 75 ? 'high' : bestScore >= 40 ? 'medium' : 'low';

      results.push({
        rawDescription: line.description,
        model: line.model,
        qty: line.qty,
        unit: line.unit,
        unitPrice: line.unitPrice,
        hsCode: line.hsCode ?? bestMatch?.hsCode ?? null,
        matchedCatalogItem: bestMatch,
        confidence: bestScore,
        confidenceBand,
      });
    }

    await db
      .select({ id: catalogItems.id })
      .from(catalogItems)
      .where(eq(catalogItems.isActive, true))
      .limit(1);

    const lines = results.map((r) => ({
      id: crypto.randomUUID(),
      description: r.rawDescription,
      model: r.model ?? r.matchedCatalogItem?.model ?? '',
      qty: r.qty,
      unit: r.unit,
      extractedUnitPrice: r.unitPrice,
      hsCode: r.hsCode ?? '',
      origin: r.matchedCatalogItem?.origin ?? 'UAE',
      matchedCatalogItemId: r.matchedCatalogItem?.id ?? null,
      matchedItemCode: r.matchedCatalogItem?.itemCode ?? null,
      matchedOfferPrice: r.matchedCatalogItem?.offerPrice ?? null,
      confidence: r.confidenceBand,
      confidenceScore: r.confidence / 100,
      selected: true,
    }));

    return jsonOk(
      stripSensitiveFields(
        {
          filename: path.basename(file.name),
          totalExtracted: extracted.length,
          lines,
          items: results,
        },
        actor.role
      )
    );
  } catch (err) {
    return handleRouteError(err);
  }
}
