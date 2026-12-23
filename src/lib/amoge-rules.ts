import type {
  DocumentDTO,
  DocumentItemDTO,
  FireDoorBundleInput,
  FireDoorBundleResult,
  PaymentTerm,
  QAIssue,
  QAReport,
  RoundingMode,
} from '@/types/amoge';
function stripAllHtml(raw: string): string {
  return raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

export const LC_THRESHOLD_USD = 20_000;

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
] as const;

const TENS = [
  '',
  '',
  'Twenty',
  'Thirty',
  'Forty',
  'Fifty',
  'Sixty',
  'Seventy',
  'Eighty',
  'Ninety',
] as const;

function convertBelowThousand(n: number): string {
  const parts: string[] = [];
  const hundreds = Math.floor(n / 100);
  const rem = n % 100;
  if (hundreds > 0) {
    parts.push(`${ONES[hundreds]} Hundred`);
  }
  if (rem > 0) {
    if (rem < 20) {
      parts.push(ONES[rem] ?? '');
    } else {
      const t = Math.floor(rem / 10);
      const o = rem % 10;
      parts.push(o > 0 ? `${TENS[t]} ${ONES[o]}` : (TENS[t] ?? ''));
    }
  }
  return parts.join(' ').trim();
}

function convertIntegerInternational(num: number): string {
  if (num === 0) return 'Zero';
  const scales = ['', 'Thousand', 'Million', 'Billion', 'Trillion'];
  const groups: number[] = [];
  let remaining = num;
  while (remaining > 0) {
    groups.push(remaining % 1000);
    remaining = Math.floor(remaining / 1000);
  }
  const words: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const groupVal = groups[i] ?? 0;
    if (groupVal === 0) continue;
    const chunk = convertBelowThousand(groupVal);
    const scale = scales[i] ?? '';
    words.push(scale ? `${chunk} ${scale}` : chunk);
  }
  return words.join(' ').trim();
}

/**
 * South Asian numbering system: Crore (10^7), Lac (10^5), Thousand (10^3), Hundred (10^2).
 * Always outputs `Lac` (NEVER `Lakh`).
 */
function convertIntegerSouthAsian(num: number): string {
  if (num === 0) return 'Zero';
  const parts: string[] = [];
  let remaining = num;

  const crore = Math.floor(remaining / 10_000_000);
  if (crore > 0) {
    parts.push(`${convertIntegerSouthAsian(crore)} Crore`);
    remaining %= 10_000_000;
  }

  const lac = Math.floor(remaining / 100_000);
  if (lac > 0) {
    parts.push(`${convertBelowThousand(lac)} Lac`);
    remaining %= 100_000;
  }

  const thousand = Math.floor(remaining / 1_000);
  if (thousand > 0) {
    parts.push(`${convertBelowThousand(thousand)} Thousand`);
    remaining %= 1_000;
  }

  if (remaining > 0) {
    parts.push(convertBelowThousand(remaining));
  }

  return parts.join(' ').trim();
}

/**
 * AMOGE $20,000 Payment Terms rule:
 * - Foreign USD total > 20,000  => 'LC_AT_SIGHT'
 * - Foreign USD total <= 20,000 => 'ADVANCE_TT'
 */
export function determinePaymentTerm(foreignUsdTotal: number): PaymentTerm {
  return foreignUsdTotal > LC_THRESHOLD_USD ? 'LC_AT_SIGHT' : 'ADVANCE_TT';
}

/**
 * Strict DD-MMM-YYYY formatting (e.g., 22-Dec-2026).
 * Uses UTC components when given an ISO date string `YYYY-MM-DD` to avoid timezone shifts.
 */
export function formatDateDDMMMYYYY(date: Date | string): string {
  if (typeof date === 'string') {
    const isoDateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
    if (isoDateOnly) {
      const year = Number(isoDateOnly[1]);
      const monthIdx = Number(isoDateOnly[2]) - 1;
      const day = String(Number(isoDateOnly[3])).padStart(2, '0');
      const month = SHORT_MONTHS[monthIdx];
      if (!month) throw new Error(`Invalid month in date string: ${date}`);
      return `${day}-${month}-${year}`;
    }
    const parsed = new Date(date);
    if (Number.isNaN(parsed.getTime())) {
      throw new Error(`Invalid date string: ${date}`);
    }
    const day = String(parsed.getUTCDate()).padStart(2, '0');
    const month = SHORT_MONTHS[parsed.getUTCMonth()]!;
    return `${day}-${month}-${parsed.getUTCFullYear()}`;
  }

  if (Number.isNaN(date.getTime())) {
    throw new Error('Invalid Date instance');
  }
  const day = String(date.getUTCDate()).padStart(2, '0');
  const month = SHORT_MONTHS[date.getUTCMonth()]!;
  return `${day}-${month}-${date.getUTCFullYear()}`;
}

/**
 * USD Amount in words with exact integer-cent math (`Math.round(amount * 100)`),
 * carry-over protection (never `100/100`), zero-padded `XX/100`, and NEVER `"Cents"`.
 * Example: 1234.05 => "US Dollars One Thousand Two Hundred Thirty Four and 05/100 Only"
 */
export function amountToWordsUSD(amount: number): string {
  if (!Number.isFinite(amount)) {
    throw new Error(`Invalid USD amount: ${amount}`);
  }
  const isNegative = amount < 0;
  const totalCents = Math.round(Math.abs(amount) * 100);
  const dollars = Math.floor(totalCents / 100);
  const cents = totalCents % 100;
  const centsStr = String(cents).padStart(2, '0');
  const dollarWords = convertIntegerInternational(dollars);
  const prefix = isNegative ? 'Minus ' : '';
  return `${prefix}US Dollars ${dollarWords} and ${centsStr}/100 Only`;
}

/**
 * BDT Amount in words using South Asian `Lac` / `Crore` notation (NEVER `Lakh`).
 * Uses integer paisa math with carry-over.
 */
export function amountToWordsBDT(amount: number): string {
  if (!Number.isFinite(amount)) {
    throw new Error(`Invalid BDT amount: ${amount}`);
  }
  const isNegative = amount < 0;
  const totalPaisa = Math.round(Math.abs(amount) * 100);
  const taka = Math.floor(totalPaisa / 100);
  const paisa = totalPaisa % 100;
  const takaWords = convertIntegerSouthAsian(taka);
  const prefix = isNegative ? 'Minus ' : '';
  if (paisa > 0) {
    const paisaWords = convertBelowThousand(paisa);
    return `${prefix}BDT ${takaWords} and ${paisaWords} Paisa Only`;
  }
  return `${prefix}BDT ${takaWords} Only`;
}

/**
 * Natural Commercial Rounding:
 * - 'whole': nearest whole unit (.00)
 * - 'half': nearest 0.50 (.00 or .50)
 * - 'ten': nearest 10 (e.g., 143.37 -> 140, 146 -> 150)
 */
export function applyCommercialRounding(
  value: number,
  mode: RoundingMode
): number {
  if (!Number.isFinite(value)) return 0;
  switch (mode) {
    case 'whole':
      return Math.round(value);
    case 'half':
      return Math.round(value * 2) / 2;
    case 'ten':
      return Math.round(value / 10) * 10;
    default: {
      const _exhaustive: never = mode;
      throw new Error(`Unsupported rounding mode: ${String(_exhaustive)}`);
    }
  }
}

/**
 * NAFFCO Fire Door Bundle Calculator:
 * - Actual Supply Unit Price = listPriceUsd / 2
 * - UL-120 => 2-Hour, UL-180 => 3-Hour
 * - Single Leaf => 1 Vision Panel (VP) + 1 EMDH
 * - Double Leaf => 1 Vision Panel (VP) + 2 EMDH
 */
export function calculateFireDoorBundle(
  input: FireDoorBundleInput
): FireDoorBundleResult {
  const qty = Math.max(1, input.qty);
  const fireRatingLabel = input.rating === 'UL-120' ? '2-Hour' : '3-Hour';
  const supplyUnitPriceUsd = Math.round((input.listPriceUsd / 2) * 100) / 100;
  const vpCountPerDoor = 1;
  const emdhCountPerDoor = input.leafType === 'double' ? 2 : 1;
  const totalVpQty = vpCountPerDoor * qty;
  const totalEmdhQty = emdhCountPerDoor * qty;
  const brand = input.brand?.trim() || 'NAFFCO';
  const origin = input.origin?.trim() || 'UAE';
  const model = input.model?.trim() || (input.rating === 'UL-120' ? 'NFD-120' : 'NFD-180');
  const leafLabel = input.leafType === 'double' ? 'Double Leaf' : 'Single Leaf';
  const vpUnitPriceUsd = input.vpUnitPriceUsd ?? 0;
  const emdhUnitPriceUsd = input.emdhUnitPriceUsd ?? 0;

  const items: DocumentItemDTO[] = [
    {
      sectionName: 'Section 1: Fire Rated Doors',
      sortOrder: 0,
      itemCode: `${model}-${input.leafType === 'double' ? 'DL' : 'SL'}`,
      descriptionHtml: `<b>Fire Rated Steel Door (${input.rating}, ${fireRatingLabel}, ${leafLabel})</b>, Size: ${input.widthMm}mm x ${input.heightMm}mm, Model: ${model}, Brand: ${brand}, ${origin}`,
      hsCode: '7308.30.00',
      origin,
      netWeightKg: null,
      qty,
      unit: 'Set',
      foreignUnitUsd: supplyUnitPriceUsd,
      localUnitBdt: null,
      installUnitBdt: null,
      deliveredQty: 0,
    },
    {
      sectionName: 'Section 1a: Door Accessories',
      sortOrder: 1,
      itemCode: 'FD-VP',
      descriptionHtml: `<b>Vision Panel (VP)</b> for ${fireRatingLabel} ${leafLabel} Fire Door, Brand: ${brand}, ${origin}`,
      hsCode: '8302.42.90',
      origin,
      netWeightKg: null,
      qty: totalVpQty,
      unit: 'Nos',
      foreignUnitUsd: vpUnitPriceUsd,
      localUnitBdt: null,
      installUnitBdt: null,
      deliveredQty: 0,
    },
    {
      sectionName: 'Section 1a: Door Accessories',
      sortOrder: 2,
      itemCode: 'FD-EMDH',
      descriptionHtml: `<b>Electromagnetic Door Holder (EMDH)</b> for ${leafLabel} Fire Door, Brand: ${brand}, ${origin}`,
      hsCode: '8302.42.90',
      origin,
      netWeightKg: null,
      qty: totalEmdhQty,
      unit: 'Nos',
      foreignUnitUsd: emdhUnitPriceUsd,
      localUnitBdt: null,
      installUnitBdt: null,
      deliveredQty: 0,
    },
  ];

  const totalSupplyUsd =
    Math.round(
      (supplyUnitPriceUsd * qty +
        vpUnitPriceUsd * totalVpQty +
        emdhUnitPriceUsd * totalEmdhQty) *
        100
    ) / 100;

  return {
    fireRatingLabel,
    supplyUnitPriceUsd,
    vpCountPerDoor,
    emdhCountPerDoor,
    totalVpQty,
    totalEmdhQty,
    items,
    totalSupplyUsd,
  };
}

/**
 * Formats a Proforma Invoice (PI) line item concisely:
 * `<Short Product Name>, Model: <Model>, Brand: <Brand>, <Country>`
 * Strips verbose adjectives, `Origin:` labels, `UL Listed`, and `FM Approved`.
 */
export function formatPIDescription(item: {
  name?: string | null;
  descriptionHtml?: string | null;
  model?: string | null;
  brand?: string | null;
  make?: string | null;
  origin?: string | null;
}): string {
  const rawName = item.name?.trim() || stripAllHtml(item.descriptionHtml ?? '');
  let cleaned = rawName
    // Strip existing Model/Brand/Origin tails so we don't duplicate
    .replace(/,?\s*(?:Model|Brand|Make|Origin|Country of Origin)\s*:\s*[^,]+/gi, '')
    // Strip UL/FM approval tags
    .replace(/\b(?:UL\s*Listed|UL\/FM\s*Approved|FM\s*Approved|UL-?\d+[A-Z]?|EN\s*\d+|BS\s*EN(?:\s*\d+)?)\b/gi, '')
    // Strip common verbose marketing adjectives
    .replace(
      /\b(?:high[- ]quality|heavy[- ]duty|premium|advanced|state-of-the-art|reliable|superior|industrial[- ]grade|durable|approved|certified|complete with all accessories)\b/gi,
      ''
    )
    .replace(/\(\s*[,;/-]*\s*\)/g, '')
    .replace(/\s*,\s*,+/g, ', ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;-]+|[\s,;-]+$/g, '');

  const origin = (item.origin ?? '').replace(/^Origin\s*:\s*/i, '').trim();
  const brand = (item.brand ?? item.make ?? '').trim();
  const model = (item.model ?? '').trim();

  if (origin) {
    const escapedOrigin = origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    cleaned = cleaned
      .replace(new RegExp(`,?\\s*${escapedOrigin}$`, 'i'), '')
      .replace(/^[\s,;-]+|[\s,;-]+$/g, '');
  }

  const parts: string[] = [cleaned || 'Fire Safety Equipment'];
  if (model) parts.push(`Model: ${model}`);
  if (brand) parts.push(`Brand: ${brand}`);
  if (origin) parts.push(origin);
  return parts.join(', ');
}

/**
 * Sent-Only Revision Guard:
 * Draft edits are saved in-place. A new V2/V3 revision may ONLY be created
 * after the prior version has been explicitly marked Sent (`sentAt !== null`).
 */
export function assertCanCreateRevision(doc: {
  sentAt: Date | string | null | undefined;
  fullRef?: string;
}): void {
  if (!doc.sentAt) {
    const label = doc.fullRef ? ` (${doc.fullRef})` : '';
    throw new Error(
      `Cannot create a revision${label}: document has not been marked as Sent yet. Save your draft edits instead.`
    );
  }
}

/**
 * Computes foreign USD total and local/installation BDT total from BOQ line items.
 */
export function calculateDocumentTotals(items: DocumentItemDTO[]): {
  foreignUsdTotal: number;
  localBdtTotal: number;
  installBdtTotal: number;
} {
  let foreignCents = 0;
  let localPaisa = 0;
  let installPaisa = 0;
  for (const item of items) {
    const qty = Number(item.qty) || 0;
    if (item.foreignUnitUsd !== null && item.foreignUnitUsd !== undefined) {
      foreignCents += Math.round(qty * Number(item.foreignUnitUsd) * 100);
    }
    if (item.localUnitBdt !== null && item.localUnitBdt !== undefined) {
      localPaisa += Math.round(qty * Number(item.localUnitBdt) * 100);
    }
    if (item.installUnitBdt !== null && item.installUnitBdt !== undefined) {
      installPaisa += Math.round(qty * Number(item.installUnitBdt) * 100);
    }
  }
  return {
    foreignUsdTotal: foreignCents / 100,
    localBdtTotal: localPaisa / 100,
    installBdtTotal: installPaisa / 100,
  };
}

/**
 * 1-Click Pre-Export QA Pre-Flight Checker.
 * Flags errors (blocking) and warnings (non-blocking).
 */
export function runPreFlightQA(
  doc: Pick<
    DocumentDTO,
    'docType' | 'paymentTerm' | 'coverAssetId' | 'grandTotalUsd'
  >,
  items: DocumentItemDTO[]
): QAReport {
  const issues: QAIssue[] = [];

  if (items.length === 0) {
    issues.push({
      code: 'EMPTY_BOQ',
      severity: 'error',
      message: 'Document contains zero line items.',
    });
  }

  if ((doc.docType === 'FO' || doc.docType === 'PI') && !doc.coverAssetId) {
    issues.push({
      code: 'MISSING_COVER',
      severity: 'warning',
      message: 'No cover page selected for this document.',
      field: 'coverAssetId',
    });
  }

  const seenSkus = new Map<string, number>();

  items.forEach((item, index) => {
    const rowNum = index + 1;

    if (!item.unit || !item.unit.trim()) {
      issues.push({
        code: 'MISSING_UNIT',
        severity: 'error',
        message: `Row ${rowNum} is missing a unit of measure.`,
        itemIndex: index,
        field: 'unit',
      });
    }

    const qty = Number(item.qty);
    if (!Number.isFinite(qty) || qty <= 0) {
      issues.push({
        code: 'INVALID_QTY',
        severity: 'error',
        message: `Row ${rowNum} must have a positive quantity.`,
        itemIndex: index,
        field: 'qty',
      });
    }

    const hasForeign = Number(item.foreignUnitUsd ?? 0) > 0;
    const hasLocal = Number(item.localUnitBdt ?? 0) > 0;
    const hasInstall = Number(item.installUnitBdt ?? 0) > 0;

    if (!hasForeign && !hasLocal && !hasInstall && doc.docType !== 'CHALLAN') {
      issues.push({
        code: 'ZERO_PRICE',
        severity: 'error',
        message: `Row ${rowNum} has zero unit price across Foreign USD, Local BDT, and Installation.`,
        itemIndex: index,
        field: 'foreignUnitUsd',
      });
    }

    if (doc.docType === 'PI' && (!item.hsCode || !item.hsCode.trim())) {
      issues.push({
        code: 'MISSING_HS_CODE',
        severity: 'error',
        message: `Row ${rowNum} is missing a mandatory H.S. Code for Proforma Invoice.`,
        itemIndex: index,
        field: 'hsCode',
      });
    }

    if (item.itemCode && item.itemCode.trim()) {
      const key = item.itemCode.trim().toUpperCase();
      if (seenSkus.has(key)) {
        issues.push({
          code: 'DUPLICATE_SKU',
          severity: 'warning',
          message: `Row ${rowNum} duplicates SKU "${key}" (first seen at row ${seenSkus.get(key)! + 1}).`,
          itemIndex: index,
          field: 'itemCode',
        });
      } else {
        seenSkus.set(key, index);
      }
    }

    // Outlier markup check (when admin poUnitUsd is present)
    if (
      item.poUnitUsd !== undefined &&
      item.poUnitUsd !== null &&
      item.poUnitUsd > 0 &&
      item.foreignUnitUsd !== null &&
      item.foreignUnitUsd > 0
    ) {
      const ratio = item.foreignUnitUsd / item.poUnitUsd;
      if (ratio < 1.05) {
        issues.push({
          code: 'LOW_MARKUP_OUTLIER',
          severity: 'warning',
          message: `Row ${rowNum} markup is very low (${((ratio - 1) * 100).toFixed(1)}%). Verify margin.`,
          itemIndex: index,
        });
      } else if (ratio > 3.0) {
        issues.push({
          code: 'HIGH_MARKUP_OUTLIER',
          severity: 'warning',
          message: `Row ${rowNum} markup is unusually high (${((ratio - 1) * 100).toFixed(1)}%). Verify unit price.`,
          itemIndex: index,
        });
      }
    }
  });

  const totals = calculateDocumentTotals(items);
  const foreignTotal =
    totals.foreignUsdTotal > 0 ? totals.foreignUsdTotal : Number(doc.grandTotalUsd ?? 0);
  const recommendedPaymentTerm = determinePaymentTerm(foreignTotal);

  if (
    (doc.docType === 'FO' || doc.docType === 'PI') &&
    foreignTotal > 0 &&
    doc.paymentTerm !== recommendedPaymentTerm
  ) {
    issues.push({
      code: 'PAYMENT_TERM_MISMATCH',
      severity: 'warning',
      message: `Foreign USD total is $${foreignTotal.toFixed(2)}. Policy requires "${recommendedPaymentTerm}" (currently "${doc.paymentTerm}").`,
      field: 'paymentTerm',
    });
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;

  return {
    ok: errorCount === 0,
    errorCount,
    warningCount,
    issues,
    recommendedPaymentTerm,
    checkedAt: new Date().toISOString(),
  };
}
