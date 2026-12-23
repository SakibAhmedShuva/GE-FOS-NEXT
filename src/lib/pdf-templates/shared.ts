/**
 * AMOGE Commercial Operations Platform — Shared PDF/XLSX Export Types & Helpers
 *
 * Centralizes:
 * - Track 1 <-> Track 2 DTO contract (`DocumentExportPayload`)
 * - Strict DD-MMM-YYYY date formatting
 * - Currency wording with integer-cents carry-over (`05/100`, never `100/100`) & South Asian `Lac` / `Crore`
 * - HTML escaping + safe rich-text sanitizer allowlisting only `<b>`, `<i>`, `<br>`
 * - Payment-term $20,000 LC at Sight vs Advance TT rule
 * - Shared A4 corporate CSS, header/footer HTML, top-aligned `○` TnC bullets, and DB-bound signatory renderer
 */

export type DocType = 'FO' | 'PI' | 'PO' | 'WO' | 'CHALLAN' | 'DN';

export type OfferVariant =
  | 'foreign_usd'
  | 'local_bdt'
  | 'dual_currency'
  | 'fire_door'
  | 'fire_curtain';

export type PaymentTermCode = 'LC_AT_SIGHT' | 'ADVANCE_TT';

export type UserRole =
  | 'admin'
  | 'bd_manager'
  | 'sales_engineer'
  | 'accounts'
  | 'viewer';

export interface CompanyProfileDto {
  legalName: string;
  addressLine: string;
  headerPhone: string;
  footerPhone: string;
  email: string;
  website: string;
  logoDataUri?: string | null;
  logoBuffer?: Buffer | null;
  partnerLogoDataUri?: string | null;
  primaryHex: string;
  accentHex: string;
  secondaryAccentHex?: string;
}

export interface SignatoryDto {
  code: string;
  fullName: string;
  designation: string;
  companyLabel: string;
  signatureDataUri?: string | null;
  signatureBuffer?: Buffer | null;
}

export interface ClientInfoDto {
  name: string;
  address: string;
  contactPerson?: string | null;
  phone?: string | null;
  email?: string | null;
}

export interface BankDetailsDto {
  accountName: string;
  bankName: string;
  branch?: string | null;
  accountNumber: string;
  iban?: string | null;
  swiftCode?: string | null;
  currency?: string | null;
  advisingBank?: string | null;
}

export interface LineItemDto {
  id?: string;
  sectionName?: string | null;
  sortOrder?: number;
  itemCode?: string | null;
  descriptionHtml: string;
  shortProductName?: string | null;
  brand?: string | null;
  model?: string | null;
  hsCode?: string | null;
  origin?: string | null;
  netWeightKg?: number | null;
  qty: number;
  unit: string;
  /** Admin-only supplier cost; stripped server-side for non-admins */
  poUnitUsd?: number | null;
  foreignUnitUsd?: number | null;
  localUnitBdt?: number | null;
  installUnitBdt?: number | null;
  /** Partial delivery tracking for Delivery Challans */
  orderedQty?: number | null;
  previouslyDeliveredQty?: number | null;
  deliveringNowQty?: number | null;
  remainingQty?: number | null;
  remarks?: string | null;
}

export interface VisibleColumnsDto {
  foreignPrice?: boolean;
  poPrice?: boolean;
  localSupplyPrice?: boolean;
  installationPrice?: boolean;
  netWeightKg?: boolean;
}

export interface FinancialsDto {
  useFreight?: boolean;
  freightForeignUsd?: number;
  useTotalInBdt?: boolean;
  fxRate?: number;
  totalInBdt?: number;
  useCustomsDuty?: boolean;
  customsDutyPct?: number;
  customsDutyBdt?: number;
  useDelivery?: boolean;
  deliveryLocalBdt?: number;
  useVat?: boolean;
  vatPct?: number;
  vatLocalBdt?: number;
  useAit?: boolean;
  aitPct?: number;
  aitLocalBdt?: number;
  useDiscountForeign?: boolean;
  discountForeignUsd?: number;
  useDiscountLocal?: boolean;
  discountLocalBdt?: number;
  useDiscountInstallation?: boolean;
  discountInstallationBdt?: number;
  /** Grand totals (optional; computed from line items if omitted) */
  grandTotalUsd?: number;
  grandTotalBdt?: number;
}

export interface PaymentScheduleRowDto {
  sl: string;
  description: string;
  percentage: string;
}

export interface TncSectionDto {
  title: string;
  bullets: string[];
  paymentScheduleTitle?: string;
  paymentSchedule?: PaymentScheduleRowDto[];
  closingNote?: string;
}

export interface WorkOrderMilestoneDto {
  sl: string;
  milestone: string;
  deliverable?: string;
  targetDate?: string;
  percentage?: string;
  amountBdt?: number;
}

export interface DemandNoteMetaDto {
  linkedProjectCode?: string | null;
  linkedPoRef?: string | null;
  linkedWoRef?: string | null;
  milestoneLabel: string;
  milestonePct: number;
  contractValueBdt: number;
  previouslyClaimedBdt?: number;
  currentClaimBdt: number;
  retentionBdt?: number;
  netPayableBdt: number;
  useLacNotation?: boolean;
}

export interface DemandNoteLedgerRowDto {
  dnNumber: string;
  issueDate: string;
  projectTitle: string;
  clientName: string;
  linkedRef: string;
  milestoneLabel: string;
  milestonePct: number;
  amountBdt: number;
  status: string;
}

export interface DocumentExportPayload {
  id: string;
  docType: DocType;
  offerVariant?: OfferVariant;
  systemCategory?: 'FDS' | 'FPS' | 'FD' | 'FC' | 'MISC' | string;
  baseRef: string;
  version: number;
  fullRef: string;
  status?: 'draft' | 'in_review' | 'approved' | 'sent' | 'delivered' | 'cancelled';
  /** Explicit ISO date string YYYY-MM-DD or Date; never auto-overwritten on re-export */
  issueDate: string | Date;
  projectTitle?: string | null;
  projectCode?: string | null;
  originalFoRef?: string | null;
  originalPoRef?: string | null;
  client: ClientInfoDto;
  supplier?: ClientInfoDto | null;
  company: CompanyProfileDto;
  signatory: SignatoryDto;
  includeSignature?: boolean;
  viewerRole?: UserRole;
  /** Optional summary page toggle for Financial Offers */
  isSummaryPageEnabled?: boolean;
  visibleColumns?: VisibleColumnsDto;
  items: LineItemDto[];
  financials?: FinancialsDto;
  /** Explicit payment term override; otherwise auto-derived from $20,000 threshold */
  paymentTerm?: PaymentTermCode;
  tncSections?: TncSectionDto[];
  rawTncText?: string | null;
  /** Proforma Invoice specific */
  countryOfOrigin?: string;
  portOfShipment?: string;
  portOfDelivery?: string;
  exWorksLeadTime?: string;
  validityDays?: number;
  incoterm?: string;
  bankDetails?: BankDetailsDto | null;
  /** Work Order specific */
  scopeSummary?: string | null;
  milestones?: WorkOrderMilestoneDto[];
  completionDate?: string | null;
  warrantyPeriod?: string | null;
  /** Demand Note specific */
  demandNote?: DemandNoteMetaDto | null;
  /** Optional DN Summary Ledger rows for XLSX multi-sheet export */
  demandNoteLedger?: DemandNoteLedgerRowDto[];
  /** Optional binary PDF cover/datasheet attachments to merge in-memory */
  coverPdfBuffers?: Array<Uint8Array | Buffer>;
  datasheetPdfBuffers?: Array<Uint8Array | Buffer>;
  /** Optional header/subject notes */
  subject?: string | null;
  notes?: string | null;
}

export const DEFAULT_AMOGE_COMPANY: CompanyProfileDto = {
  legalName: 'AMO Green Energy Limited',
  addressLine: 'House 101, Masjid Road, DOHS Banani, Dhaka-1212',
  headerPhone: '+88029850836',
  footerPhone: '+880 1781-469951',
  email: 'sales@ge-bd.com',
  website: 'www.ge-bd.com',
  primaryHex: '#1B365D',
  accentHex: '#EEE576',
  secondaryAccentHex: '#F2EC98',
};

export const DEFAULT_AMOGE_BANK_DETAILS: BankDetailsDto = {
  accountName: 'AMO GREEN ENERGY LTD',
  bankName: 'Dutch-Bangla Bank PLC',
  branch: 'Gulshan / Local Office, Dhaka (Routing: 090273889)',
  accountNumber: '1011100057053',
  swiftCode: 'DBBLBDDH101',
  currency: 'BDT',
};

export const DEFAULT_NAFFCO_BANK_DETAILS: BankDetailsDto = {
  accountName: 'NAFFCO Electromechanical Co. LLC',
  bankName: 'Abu Dhabi Commercial Bank (ADCB)',
  branch: 'Dubai, UAE',
  accountNumber: '395 66702 1001',
  iban: 'AE17 0030 0003 9566 7021 001',
  swiftCode: 'ADCBAEAA',
  currency: 'USD',
};

export const A4_WIDTH_PT = 595.28;
export const A4_HEIGHT_PT = 841.89;

const MONTHS_SHORT = [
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

/**
 * Formats a date strictly as `DD-MMM-YYYY` (e.g., `22-Dec-2026`).
 * Accepts Date objects, ISO `YYYY-MM-DD`, or RFC 3339 timestamps.
 */
export function formatAmogeDate(input: string | Date | null | undefined): string {
  if (!input) return 'N/A';
  if (typeof input === 'string') {
    const isoDateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.trim());
    if (isoDateOnly) {
      const year = isoDateOnly[1];
      const monthIdx = Number(isoDateOnly[2]) - 1;
      const day = isoDateOnly[3];
      if (monthIdx >= 0 && monthIdx < 12) {
        return `${day}-${MONTHS_SHORT[monthIdx]}-${year}`;
      }
    }
  }
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) {
    return String(input);
  }
  const day = String(d.getUTCDate()).padStart(2, '0');
  const mon = MONTHS_SHORT[d.getUTCMonth()];
  const year = d.getUTCFullYear();
  return `${day}-${mon}-${year}`;
}

export function safeNum(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const cleaned = value.replace(/,/g, '').trim();
    if (!cleaned) return fallback;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

export function formatMoney(value: number, currency: 'USD' | 'BDT' | 'NONE' = 'NONE'): string {
  const n = safeNum(value, 0);
  const absFormatted = Math.abs(n).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const sign = n < 0 ? '-' : '';
  if (currency === 'USD') return `${sign}$${absFormatted}`;
  if (currency === 'BDT') return `${sign}BDT ${absFormatted}`;
  return `${sign}${absFormatted}`;
}

export function formatQty(value: number): string {
  const n = safeNum(value, 0);
  if (Math.abs(n - Math.round(n)) < 1e-6) {
    return String(Math.round(n));
  }
  return n.toLocaleString('en-US', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 3,
  });
}

/**
 * Resolves the AMOGE payment-term guardrail:
 * - Foreign USD total > $20,000  => LC at Sight
 * - Foreign USD total <= $20,000 => Advance TT
 */
export function resolvePaymentTerm(
  foreignTotalUsd: number,
  explicitOverride?: PaymentTermCode,
): { code: PaymentTermCode; label: string; isOverrideWarning: boolean } {
  const recommended: PaymentTermCode = foreignTotalUsd > 20000 ? 'LC_AT_SIGHT' : 'ADVANCE_TT';
  const code = explicitOverride ?? recommended;
  const label = code === 'LC_AT_SIGHT' ? 'LC at Sight' : 'Advance TT';
  const isOverrideWarning = Boolean(explicitOverride && explicitOverride !== recommended);
  return { code, label, isOverrideWarning };
}

/**
 * Escapes HTML special characters to prevent XSS in Playwright PDF rendering.
 */
export function escapeHtml(input: unknown): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Sanitizes rich-text BOQ descriptions: escapes everything except allowlisted
 * `<b>`, `</b>`, `<strong>`, `</strong>`, `<i>`, `</i>`, `<em>`, `</em>`, `<br>`.
 */
export function sanitizeRichTextHtml(input: unknown): string {
  const raw = String(input ?? '').replace(/&nbsp;/g, ' ');
  const tokens = raw.split(/(<[^>]+>)/g);
  const out: string[] = [];

  for (const token of tokens) {
    if (!token) continue;
    if (token.startsWith('<') && token.endsWith('>')) {
      const m = /^<\/?\s*([a-zA-Z0-9]+)(?:\s+[^>]*)?\/?>$/.exec(token.trim());
      if (!m) {
        out.push(escapeHtml(token));
        continue;
      }
      const tag = (m[1] ?? '').toLowerCase();
      const isClosing = token.trim().startsWith('</');
      if (tag === 'br') {
        out.push('<br>');
      } else if (tag === 'b' || tag === 'strong') {
        out.push(isClosing ? '</b>' : '<b>');
      } else if (tag === 'i' || tag === 'em') {
        out.push(isClosing ? '</i>' : '<i>');
      }
      // Strip all other tags silently (e.g., <script>, <img>, <font>, <span>)
    } else {
      out.push(escapeHtml(token));
    }
  }
  return out.join('');
}

/**
 * Converts HTML description to plain text with newline breaks for Excel/PI parsing.
 */
export function htmlToPlainText(input: unknown): string {
  return String(input ?? '')
    .replace(/&nbsp;/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?p[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

/**
 * Converts a number to English words (International scale: Thousand, Million, Billion).
 */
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
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function threeDigitsToWords(n: number): string {
  if (n === 0) return '';
  if (n < 20) return ONES[n] ?? '';
  if (n < 100) {
    const rem = n % 10;
    return `${TENS[Math.floor(n / 10)]}${rem ? ` ${ONES[rem]}` : ''}`;
  }
  const rem = n % 100;
  return `${ONES[Math.floor(n / 100)]} Hundred${rem ? ` ${threeDigitsToWords(rem)}` : ''}`;
}

function intToWordsInternational(num: number): string {
  if (num === 0) return 'Zero';
  const scales = ['', 'Thousand', 'Million', 'Billion', 'Trillion'];
  const parts: string[] = [];
  let remaining = Math.floor(Math.abs(num));
  let scaleIdx = 0;

  while (remaining > 0) {
    const chunk = remaining % 1000;
    if (chunk > 0) {
      const label = scales[scaleIdx] ? ` ${scales[scaleIdx]}` : '';
      parts.unshift(`${threeDigitsToWords(chunk)}${label}`);
    }
    remaining = Math.floor(remaining / 1000);
    scaleIdx += 1;
  }
  return parts.join(' ').trim();
}

function intToWordsSouthAsian(num: number): string {
  if (num === 0) return 'Zero';
  let remaining = Math.floor(Math.abs(num));
  const parts: string[] = [];

  const crore = Math.floor(remaining / 10_000_000);
  if (crore > 0) {
    parts.push(`${intToWordsSouthAsian(crore)} Crore`);
    remaining %= 10_000_000;
  }
  const lac = Math.floor(remaining / 100_000);
  if (lac > 0) {
    parts.push(`${threeDigitsToWords(lac)} Lac`);
    remaining %= 100_000;
  }
  const thousand = Math.floor(remaining / 1_000);
  if (thousand > 0) {
    parts.push(`${threeDigitsToWords(thousand)} Thousand`);
    remaining %= 1_000;
  }
  if (remaining > 0) {
    parts.push(threeDigitsToWords(remaining));
  }
  return parts.join(' ').trim();
}

/**
 * Exact integer-cents carry-over helper.
 * Guarantees `19.996` -> `{ whole: 20, frac: 0 }` (never `19 And 100/100`),
 * and `10.05` -> `{ whole: 10, frac: 5 }` formatted as `05/100`.
 */
function splitWholeAndCents(amount: number): { isNegative: boolean; whole: number; cents: number } {
  const n = safeNum(amount, 0);
  const isNegative = n < 0;
  const totalCents = Math.round(Math.abs(n) * 100);
  return {
    isNegative,
    whole: Math.floor(totalCents / 100),
    cents: totalCents % 100,
  };
}

export function toWordsUsd(amount: number): string {
  const { isNegative, whole, cents } = splitWholeAndCents(amount);
  const prefix = isNegative ? 'Minus ' : '';
  const words = intToWordsInternational(whole);
  if (cents === 0) {
    return `${prefix}USD ${words} Only`;
  }
  const padded = String(cents).padStart(2, '0');
  return `${prefix}USD ${words} And ${padded}/100 Only`;
}

export function toWordsBdt(amount: number, includeLacSummary = false): string {
  const { isNegative, whole, cents } = splitWholeAndCents(amount);
  const prefix = isNegative ? 'Minus ' : '';
  const words = intToWordsSouthAsian(whole);
  let result =
    cents === 0
      ? `${prefix}BDT ${words} Only`
      : `${prefix}BDT ${words} And ${String(cents).padStart(2, '0')}/100 Only`;

  if (includeLacSummary && Math.abs(amount) >= 100_000) {
    const lacs = (Math.abs(amount) / 100_000).toFixed(2);
    result += ` (BDT ${isNegative ? '-' : ''}${lacs} Lac)`;
  }
  return result;
}

/**
 * Renders **bold** `In words:` label followed by **regular** amount text.
 */
export function renderInWordsHtml(label: string, amountWords: string, accentHex = '#F2EC98'): string {
  const cleanLabel = label.replace(/:?\s*$/, '');
  return `<div class="in-words-box" style="background-color:${escapeHtml(accentHex)};"><strong>${escapeHtml(cleanLabel)}:</strong> <span>${escapeHtml(amountWords)}</span></div>`;
}

export function normalizeHex(hex: string | undefined | null, fallback: string): string {
  if (!hex) return fallback;
  const cleaned = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) return `#${cleaned.toUpperCase()}`;
  if (/^[0-9a-fA-F]{8}$/.test(cleaned)) return `#${cleaned.slice(2).toUpperCase()}`;
  return fallback;
}

/**
 * Normalizes legacy `#FFF2EC98` ARGB style strings to standard CSS `#RRGGBB`.
 */
export function cssAccentColor(company: CompanyProfileDto): string {
  return normalizeHex(company.accentHex, '#EEE576');
}

export function cssSecondaryAccentColor(company: CompanyProfileDto): string {
  return normalizeHex(company.secondaryAccentHex, '#F2EC98');
}

/**
 * Renders the shared corporate A4 CSS stylesheet with Unicode/Bengali/`৳` font stack,
 * repeating `<thead>`, print-safe page breaks, and top-aligned `○` TnC bullets.
 */
export function buildSharedA4Css(company: CompanyProfileDto): string {
  const primary = normalizeHex(company.primaryHex, '#1B365D');
  const accent = cssAccentColor(company);
  const accentSoft = cssSecondaryAccentColor(company);

  return `
  @page {
    size: A4 portrait;
    margin: 14mm 12mm 18mm 12mm;
  }

  * {
    box-sizing: border-box;
  }

  html, body {
    margin: 0;
    padding: 0;
    background: #FFFFFF;
    color: #111827;
    font-family: "Noto Sans", "Noto Sans Bengali", "Segoe UI", Arial, Helvetica, sans-serif;
    font-size: 9pt;
    line-height: 1.35;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }

  .doc-container {
    width: 100%;
  }

  .doc-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    padding-bottom: 6px;
    border-bottom: 1.5px solid ${primary};
    margin-bottom: 10px;
  }

  .brand-block {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .brand-logo {
    max-height: 54px;
    max-width: 235px;
    object-fit: contain;
  }

  .partner-logo {
    max-height: 34px;
    max-width: 140px;
    object-fit: contain;
    margin-bottom: 3px;
  }

  .brand-wordmark {
    font-size: 14pt;
    font-weight: 700;
    color: ${primary};
    letter-spacing: 0.2px;
  }

  .brand-tagline {
    font-size: 7.5pt;
    color: #4B5563;
  }

  .header-contact {
    text-align: right;
    font-size: 8pt;
    line-height: 1.35;
    color: #1F2937;
  }

  .doc-banner {
    background-color: ${accent};
    color: #000000;
    font-size: 12.5pt;
    font-weight: 700;
    text-align: center;
    padding: 6px 10px;
    margin: 0 0 10px 0;
    border: 1px solid #C9BE4B;
    text-transform: uppercase;
    letter-spacing: 0.3px;
  }

  .doc-banner-sub {
    background-color: ${accentSoft};
    color: #000000;
    font-size: 10pt;
    font-weight: 700;
    text-align: center;
    padding: 4px 8px;
    margin: 10px 0 6px 0;
    border: 1px solid #D4CB6A;
  }

  .meta-grid {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 10px;
    font-size: 8.8pt;
  }

  .meta-grid td {
    padding: 2px 4px;
    vertical-align: top;
  }

  .meta-label {
    font-weight: 700;
    width: 115px;
    color: #111827;
    white-space: nowrap;
  }

  .meta-two-col {
    display: flex;
    gap: 14px;
    margin-bottom: 10px;
  }

  .meta-card {
    flex: 1;
    border: 1px solid #CBD5E1;
    border-radius: 2px;
    padding: 7px 9px;
    font-size: 8.5pt;
    background: #F8FAFC;
  }

  .meta-card-title {
    font-size: 8pt;
    font-weight: 700;
    text-transform: uppercase;
    color: ${primary};
    border-bottom: 1px solid #CBD5E1;
    padding-bottom: 2px;
    margin-bottom: 4px;
  }

  table.boq-table {
    width: 100%;
    border-collapse: collapse;
    margin: 6px 0 10px 0;
    font-size: 8.2pt;
    table-layout: fixed;
  }

  table.boq-table thead {
    display: table-header-group;
  }

  table.boq-table tfoot {
    display: table-row-group;
  }

  table.boq-table tr {
    page-break-inside: avoid;
    break-inside: avoid;
  }

  table.boq-table th {
    background-color: ${accent};
    color: #000000;
    font-weight: 700;
    border: 1px solid #374151;
    padding: 5px 4px;
    text-align: center;
    vertical-align: middle;
    line-height: 1.2;
  }

  table.boq-table td {
    border: 1px solid #4B5563;
    padding: 4px 5px;
    vertical-align: top;
    word-wrap: break-word;
    overflow-wrap: anywhere;
  }

  .col-sl { text-align: center; vertical-align: middle; }
  .col-desc { text-align: left; vertical-align: top; }
  .col-center { text-align: center; vertical-align: middle; }
  .col-num { text-align: right; vertical-align: middle; font-variant-numeric: tabular-nums; white-space: nowrap; }

  .section-row td {
    background-color: ${accentSoft};
    font-weight: 700;
    color: #111827;
    padding: 4px 6px;
    text-align: left;
  }

  .summary-row td {
    padding: 4px 6px;
    vertical-align: middle;
    border: 1px solid #4B5563;
  }

  .summary-row.bold td {
    font-weight: 700;
  }

  .summary-row.discount td {
    color: #B91C1C;
    font-weight: 700;
  }

  .summary-row.grand-total td {
    background-color: ${accent};
    font-weight: 700;
    font-size: 9pt;
    border: 1px solid #111827;
  }

  .in-words-box {
    border: 1px solid #4B5563;
    padding: 5px 8px;
    margin: 6px 0;
    font-size: 8.6pt;
    text-align: left;
    page-break-inside: avoid;
    break-inside: avoid;
  }

  .in-words-box strong {
    font-weight: 700;
  }

  .in-words-box span {
    font-weight: 400;
  }

  .note-box {
    border: 1px solid #D4CB6A;
    background: #FFFBEB;
    padding: 6px 9px;
    margin: 8px 0;
    font-size: 8.2pt;
    page-break-inside: avoid;
    break-inside: avoid;
  }

  .note-box-title {
    background-color: ${accent};
    font-weight: 700;
    padding: 3px 8px;
    margin: -6px -9px 5px -9px;
    text-align: center;
    border-bottom: 1px solid #D4CB6A;
  }

  .tnc-section {
    margin-top: 8px;
    page-break-inside: avoid;
    break-inside: avoid;
  }

  .tnc-heading {
    background-color: ${accent};
    font-weight: 700;
    font-size: 9.2pt;
    padding: 3px 7px;
    border: 1px solid #C9BE4B;
    margin-bottom: 4px;
  }

  ul.tnc-list {
    list-style: none;
    margin: 0 0 6px 0;
    padding: 0;
  }

  ul.tnc-list li {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    margin-bottom: 3px;
    font-size: 8.3pt;
    line-height: 1.32;
    vertical-align: top;
  }

  ul.tnc-list li .tnc-bullet {
    flex: 0 0 12px;
    font-size: 8.5pt;
    line-height: 1.25;
    text-align: center;
    color: #111827;
  }

  ul.tnc-list li .tnc-text {
    flex: 1 1 auto;
    text-align: left;
  }

  table.payment-table {
    width: 100%;
    border-collapse: collapse;
    margin: 4px 0 8px 0;
    font-size: 8.2pt;
  }

  table.payment-table th {
    background-color: ${accent};
    border: 1px solid #374151;
    padding: 4px;
    font-weight: 700;
    text-align: center;
  }

  table.payment-table td {
    border: 1px solid #4B5563;
    padding: 3.5px 5px;
    vertical-align: top;
  }

  .signature-block {
    margin-top: 18px;
    page-break-inside: avoid;
    break-inside: avoid;
    font-size: 8.8pt;
  }

  .signature-image {
    max-height: 48px;
    max-width: 145px;
    object-fit: contain;
    display: block;
    margin: 4px 0 3px 0;
  }

  .signature-spacer {
    height: 42px;
  }

  .signature-line {
    border-top: 1px solid #111827;
    width: 190px;
    margin-bottom: 3px;
  }

  .dual-signature {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    margin-top: 26px;
    gap: 40px;
    page-break-inside: avoid;
    break-inside: avoid;
  }

  .dual-signature-col {
    flex: 1;
    font-size: 8.6pt;
  }

  .dual-signature-col.right {
    text-align: right;
  }

  .dual-signature-col.right .signature-image {
    margin-left: auto;
  }

  .dual-signature-col.right .signature-line {
    margin-left: auto;
  }

  .page-break {
    page-break-before: always;
    break-before: page;
  }

  .footer-note {
    font-size: 7.5pt;
    color: #4B5563;
    margin-top: 8px;
  }
  `;
}

/**
 * Renders the AMOGE corporate letterhead header.
 * Uses the DB-bound `company` profile (defaults to Banani DOHS address & phones).
 */
export function renderCorporateHeader(
  company: CompanyProfileDto,
  issueDate: string | Date,
): string {
  const formattedDate = formatAmogeDate(issueDate);
  const logoHtml = company.logoDataUri
    ? `<img src="${escapeHtml(company.logoDataUri)}" alt="${escapeHtml(company.legalName)}" class="brand-logo" />`
    : `<div class="brand-wordmark">${escapeHtml(company.legalName)}</div>`;

  return `
  <div class="doc-header">
    <div class="brand-block">
      ${logoHtml}
      <div class="brand-tagline">${escapeHtml(company.addressLine)}</div>
    </div>
    <div class="header-contact">
      <div><strong>Date:</strong> ${escapeHtml(formattedDate)}</div>
      <div><strong>Phone:</strong> ${escapeHtml(company.headerPhone)}</div>
      <div><strong>Web:</strong> ${escapeHtml(company.website)}</div>
    </div>
  </div>
  `;
}

/**
 * Playwright `footerTemplate` HTML (rendered cleanly at the bottom of every A4 page).
 */
export function buildPlaywrightFooterTemplate(company: CompanyProfileDto): string {
  const primary = normalizeHex(company.primaryHex, '#1B365D');
  return `
  <div style="width:100%; font-family:'Noto Sans', Arial, sans-serif; font-size:7pt; color:#374151; padding:0 12mm; box-sizing:border-box;">
    <div style="border-top:1px solid ${primary}; padding-top:3px; display:flex; justify-content:space-between; align-items:flex-start;">
      <div>
        <div><strong>Corporate Office:</strong> ${escapeHtml(company.addressLine)}</div>
        <div>Web: ${escapeHtml(company.website)} | Email: ${escapeHtml(company.email)} | Phone: ${escapeHtml(company.footerPhone)}</div>
      </div>
      <div style="font-style:italic; white-space:nowrap; padding-left:10px;">
        Page <span class="pageNumber"></span>/<span class="totalPages"></span>
      </div>
    </div>
  </div>
  `;
}

/**
 * Playwright empty `headerTemplate` (we render our corporate header inside body HTML for crisp styling).
 */
export const EMPTY_PLAYWRIGHT_HEADER_TEMPLATE = '<div></div>';

/**
 * DB-bound signatory block renderer.
 * Guarantees signature image, printed name, designation, and company always come from the same DB record.
 */
export function renderSignatoryBlock(
  signatory: SignatoryDto,
  includeSignature = true,
  leadText = 'Sincerely,',
): string {
  const imgHtml =
    includeSignature && signatory.signatureDataUri
      ? `<img src="${escapeHtml(signatory.signatureDataUri)}" alt="${escapeHtml(signatory.fullName)} signature" class="signature-image" />`
      : `<div class="signature-spacer"></div>`;

  return `
  <div class="signature-block">
    <div>${escapeHtml(leadText)}</div>
    ${imgHtml}
    <div class="signature-line"></div>
    <div><strong>${escapeHtml(signatory.fullName)}</strong></div>
    <div>${escapeHtml(signatory.designation)}</div>
    <div>${escapeHtml(signatory.companyLabel)}</div>
  </div>
  `;
}

/**
 * Renders top-aligned `○` Terms & Conditions bullet sections + optional payment schedule tables.
 */
export function renderTncSectionsHtml(sections: TncSectionDto[]): string {
  if (!sections.length) return '';

  return sections
    .map((section) => {
      const bulletsHtml = section.bullets
        .map(
          (b) =>
            `<li><span class="tnc-bullet">&#9675;</span><span class="tnc-text">${escapeHtml(b)}</span></li>`,
        )
        .join('');

      let tableHtml = '';
      if (section.paymentSchedule && section.paymentSchedule.length > 0) {
        const rows = section.paymentSchedule
          .map(
            (r) => `
            <tr>
              <td class="col-center" style="width:10%;">${escapeHtml(r.sl)}</td>
              <td class="col-desc" style="width:68%;">${escapeHtml(r.description)}</td>
              <td class="col-center" style="width:22%;">${escapeHtml(r.percentage)}</td>
            </tr>`,
          )
          .join('');
        tableHtml = `
          ${section.paymentScheduleTitle ? `<div class="tnc-heading" style="margin-top:6px;">${escapeHtml(section.paymentScheduleTitle)}</div>` : ''}
          <table class="payment-table">
            <thead>
              <tr>
                <th style="width:10%;">SL</th>
                <th style="width:68%;">Description of Stages of Payment</th>
                <th style="width:22%;">Percentage (%)</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        `;
      }

      const closingHtml = section.closingNote
        ? `<div style="font-size:8.2pt; margin-top:3px;">${escapeHtml(section.closingNote)}</div>`
        : '';

      return `
      <div class="tnc-section">
        <div class="tnc-heading">${escapeHtml(section.title)}</div>
        <ul class="tnc-list">${bulletsHtml}</ul>
        ${tableHtml}
        ${closingHtml}
      </div>
      `;
    })
    .join('');
}

/**
 * Wraps body content into a complete HTML5 document ready for Playwright `page.setContent()`.
 */
export function wrapHtmlDocument(title: string, company: CompanyProfileDto, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <style>${buildSharedA4Css(company)}</style>
</head>
<body>
  <div class="doc-container">
    ${bodyHtml}
  </div>
</body>
</html>`;
}

/**
 * Sanitizes a filename segment for safe Content-Disposition headers.
 */
export function sanitizeFilenameSegment(raw: string | null | undefined, fallback = 'Doc'): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || fallback;
}

/**
 * Builds the standard AMOGE export filename.
 * Examples:
 * - `FO_FC_Acme_2026-001.pdf`
 * - `PO_NAFFCO_22-Dec-2026_001.xlsx`
 */
export function buildExportFilename(
  payload: DocumentExportPayload,
  ext: 'pdf' | 'xlsx',
): string {
  const clientOrSupplier = sanitizeFilenameSegment(
    payload.docType === 'PO' || payload.docType === 'WO'
      ? payload.supplier?.name ?? payload.client.name
      : payload.client.name,
    'Client',
  );
  const shortRef = sanitizeFilenameSegment(
    payload.fullRef.includes('_') ? payload.fullRef.split('_').pop() : payload.fullRef,
    payload.id.slice(0, 8),
  );
  const dateStr = sanitizeFilenameSegment(formatAmogeDate(payload.issueDate), 'Date');

  if (payload.docType === 'FO') {
    const cat = sanitizeFilenameSegment(payload.systemCategory ?? 'GEN', 'GEN');
    return `FO_${cat}_${clientOrSupplier}_${shortRef}.${ext}`;
  }
  if (payload.docType === 'PO') {
    return `PO_${clientOrSupplier}_${dateStr}_${shortRef}.${ext}`;
  }
  if (payload.docType === 'PI') {
    return `PI_${clientOrSupplier}_${dateStr}_${shortRef}.${ext}`;
  }
  if (payload.docType === 'WO') {
    return `WO_${clientOrSupplier}_${dateStr}_${shortRef}.${ext}`;
  }
  if (payload.docType === 'CHALLAN') {
    return `DC_${clientOrSupplier}_${dateStr}_${shortRef}.${ext}`;
  }
  return `DN_${clientOrSupplier}_${dateStr}_${shortRef}.${ext}`;
}
