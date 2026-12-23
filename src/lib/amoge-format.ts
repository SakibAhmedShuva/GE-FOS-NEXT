import React from 'react';
import type { DocumentItem, PaymentTerm, RoundingMode } from './types';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/**
 * Formats any ISO date string or Date strictly as DD-MMM-YYYY (e.g., 22-Dec-2026).
 */
export function formatDateAMOGE(value: string | Date | null | undefined): string {
  if (!value) return '-';
  const d = typeof value === 'string' ? new Date(value.includes('T') ? value : `${value}T00:00:00`) : value;
  if (Number.isNaN(d.getTime())) return String(value);
  const day = String(d.getUTCDate()).padStart(2, '0');
  const mon = MONTHS[d.getUTCMonth()];
  const year = d.getUTCFullYear();
  return `${day}-${mon}-${year}`;
}

export function formatMoney(amount: number, currency: 'USD' | 'BDT' = 'USD'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const formatted = safe.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return currency === 'USD' ? `$${formatted}` : `৳${formatted}`;
}

export function formatQty(qty: number): string {
  const safe = Number.isFinite(qty) ? qty : 0;
  if (Number.isInteger(safe)) return String(safe);
  return safe.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 3 });
}

/**
 * Natural Commercial Rounding:
 * - 'int'  -> nearest whole dollar / unit (.00)
 * - 'half' -> nearest .50
 * - 'ten'  -> nearest 10
 */
export function applyCommercialRounding(value: number, mode: RoundingMode): number {
  if (!Number.isFinite(value)) return 0;
  switch (mode) {
    case 'int':
      return Math.round(value);
    case 'half':
      return Math.round(value * 2) / 2;
    case 'ten':
      return Math.round(value / 10) * 10;
    default:
      return Math.round(value * 100) / 100;
  }
}

/**
 * AMOGE $20,000 Payment Terms Guardrail.
 * > $20,000  -> LC at Sight
 * <= $20,000 -> Advance TT
 */
export function getRecommendedPaymentTerm(foreignTotalUsd: number): PaymentTerm {
  return foreignTotalUsd > 20000 ? 'LC_AT_SIGHT' : 'ADVANCE_TT';
}

export function formatPaymentTermLabel(term: PaymentTerm): string {
  return term === 'LC_AT_SIGHT' ? 'LC at Sight' : 'Advance TT';
}

/**
 * Safe concise PI description formatter:
 * "<Short Product Name>, Model: <Model>, Brand: <Brand>, <Country>"
 */
export function formatConcisePiDescription(item: Pick<DocumentItem, 'descriptionHtml' | 'origin'> & { make?: string; model?: string }): string {
  const stripped = item.descriptionHtml
    .replace(/<[^>]+>/g, ' ')
    .replace(/\b(UL|FM|LPCB|CE|EN54)\s*(Listed|Approved|Certified)?\b/gi, '')
    .replace(/\bOrigin\s*:\s*/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  const baseName = stripped.split(/[.,;]/)[0]?.trim() || stripped;
  const parts: string[] = [baseName];
  if (item.model) parts.push(`Model: ${item.model}`);
  if (item.make) parts.push(`Brand: ${item.make}`);
  if (item.origin) parts.push(item.origin);
  return parts.join(', ');
}

const ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
  'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
  'Seventeen', 'Eighteen', 'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function twoDigitsToWords(n: number): string {
  if (n < 20) return ONES[n] ?? '';
  const t = Math.floor(n / 10);
  const o = n % 10;
  return o ? `${TENS[t] ?? ''} ${ONES[o] ?? ''}` : (TENS[t] ?? '');
}

function threeDigitsToWords(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  if (h && r) return `${ONES[h]} Hundred ${twoDigitsToWords(r)}`;
  if (h) return `${ONES[h]} Hundred`;
  return twoDigitsToWords(r);
}

function intToInternationalWords(n: number): string {
  if (n === 0) return 'Zero';
  const parts: string[] = [];
  const billions = Math.floor(n / 1_000_000_000);
  const millions = Math.floor((n % 1_000_000_000) / 1_000_000);
  const thousands = Math.floor((n % 1_000_000) / 1_000);
  const rest = n % 1_000;
  if (billions) parts.push(`${threeDigitsToWords(billions)} Billion`);
  if (millions) parts.push(`${threeDigitsToWords(millions)} Million`);
  if (thousands) parts.push(`${threeDigitsToWords(thousands)} Thousand`);
  if (rest) parts.push(threeDigitsToWords(rest));
  return parts.join(' ').trim();
}

function intToSouthAsianWords(n: number): string {
  if (n === 0) return 'Zero';
  const parts: string[] = [];
  const crore = Math.floor(n / 10_000_000);
  const lac = Math.floor((n % 10_000_000) / 100_000);
  const thousand = Math.floor((n % 100_000) / 1_000);
  const rest = n % 1_000;
  if (crore) parts.push(`${intToSouthAsianWords(crore)} Crore`);
  if (lac) parts.push(`${twoDigitsToWords(lac)} Lac`);
  if (thousand) parts.push(`${twoDigitsToWords(thousand)} Thousand`);
  if (rest) parts.push(threeDigitsToWords(rest));
  return parts.join(' ').trim();
}

/**
 * Exact integer-cents conversion with carry-over:
 * - Zero-pads single-digit cents (05/100)
 * - Never outputs 100/100 on .996+ floats
 * - Uses South Asian Lac/Crore for BDT
 */
export function amountToWordsAMOGE(amount: number, currency: 'USD' | 'BDT'): string {
  const safe = Math.max(0, Number.isFinite(amount) ? amount : 0);
  const totalCents = Math.round(safe * 100);
  const whole = Math.floor(totalCents / 100);
  const cents = totalCents % 100;
  const paddedCents = String(cents).padStart(2, '0');

  if (currency === 'USD') {
    const wholeWords = intToInternationalWords(whole);
    return cents > 0
      ? `USD ${wholeWords} and ${paddedCents}/100 Only`
      : `USD ${wholeWords} Only`;
  }

  const wholeWords = intToSouthAsianWords(whole);
  return cents > 0
    ? `BDT ${wholeWords} and ${paddedCents}/100 Only`
    : `BDT ${wholeWords} Only`;
}

/**
 * Safe React renderer for allowlisted BOQ description tags (<b>, <strong>, <i>, <em>, <br>).
 * Eliminates innerHTML / dangerouslySetInnerHTML XSS completely.
 */
export function renderSafeRichText(raw: string): React.ReactNode {
  if (!raw) return null;
  const tokens = raw.split(/(<\/?(?:b|strong|i|em)>|<br\s*\/?>)/gi);
  let bold = false;
  let italic = false;
  const nodes: React.ReactNode[] = [];

  tokens.forEach((token, idx) => {
    const lower = token.toLowerCase();
    if (lower === '<b>' || lower === '<strong>') {
      bold = true;
    } else if (lower === '</b>' || lower === '</strong>') {
      bold = false;
    } else if (lower === '<i>' || lower === '<em>') {
      italic = true;
    } else if (lower === '</i>' || lower === '</em>') {
      italic = false;
    } else if (lower === '<br>' || lower === '<br/>' || lower === '<br />') {
      nodes.push(React.createElement('br', { key: `br-${idx}` }));
    } else if (token.length > 0) {
      if (bold && italic) {
        nodes.push(
          React.createElement('strong', { key: idx }, React.createElement('em', null, token))
        );
      } else if (bold) {
        nodes.push(React.createElement('strong', { key: idx }, token));
      } else if (italic) {
        nodes.push(React.createElement('em', { key: idx }, token));
      } else {
        nodes.push(React.createElement(React.Fragment, { key: idx }, token));
      }
    }
  });

  return nodes;
}

export function stripHtmlTags(raw: string): string {
  return (raw || '').replace(/<[^>]+>/g, '').trim();
}

export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}
