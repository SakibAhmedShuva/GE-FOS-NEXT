/**
 * AMOGE / NAFFCO Proforma Invoice (PI) HTML Template
 *
 * Enforces AMOGE 2026 PI rules:
 * - Mandatory `H.S. Code` column immediately right of `Description`
 * - Concise PI description format: `<Short Product Name>, Model: <Model>, Brand: <Brand>, <Country>`
 * - Optional `Net Weight (KG)` column
 * - Mandatory `Country of Origin: UAE / UK / USA`
 * - ZERO displayed discounts (any discount is absorbed into unit rates before export)
 * - ADCB / bank / LC / TT terms
 */

import { formatPIDescription } from '@/lib/amoge-rules';
import {
  DEFAULT_NAFFCO_BANK_DETAILS,
  type DocumentExportPayload,
  type LineItemDto,
  cssSecondaryAccentColor,
  escapeHtml,
  formatMoney,
  formatQty,
  htmlToPlainText,
  renderCorporateHeader,
  renderInWordsHtml,
  renderSignatoryBlock,
  resolvePaymentTerm,
  safeNum,
  toWordsUsd,
  wrapHtmlDocument,
} from './shared';

/**
 * Formats an item into AMOGE's concise NAFFCO PI description string:
 * `<Short Product Name>, Model: <Model>, Brand: <Brand>, <Country>`
 * Strips verbose marketing adjectives, `Origin:` labels, and UL/FM tags.
 */
export function formatConcisePiDescription(item: LineItemDto, defaultOrigin = 'UAE'): string {
  return formatPIDescription({
    name: item.shortProductName ?? null,
    descriptionHtml: item.descriptionHtml,
    model: item.model ?? null,
    brand: item.brand ?? null,
    origin: item.origin || defaultOrigin,
  });
}

export function renderProformaInvoiceHtml(payload: DocumentExportPayload): string {
  const company = payload.company;
  const accentSoft = cssSecondaryAccentColor(company);
  const showNetWeight = Boolean(payload.visibleColumns?.netWeightKg) ||
    payload.items.some((i) => safeNum(i.netWeightKg, 0) > 0);
  const originLabel = payload.countryOfOrigin?.trim() || 'UAE / UK / USA';
  const portShipment = payload.portOfShipment?.replace(/Jabel\s+Ali/i, 'Jebel Ali') || 'Jebel Ali, Dubai, UAE';
  const portDelivery = payload.portOfDelivery || 'Chattogram Sea Port, Bangladesh';
  const freightUsd = payload.financials?.useFreight
    ? safeNum(payload.financials.freightForeignUsd, 0)
    : 0;
  const incoterm =
    payload.incoterm || (freightUsd > 0 ? 'CFR Chattogram' : 'Ex-Works');

  let subtotalUsd = 0;
  let totalWeightKg = 0;

  // PI rule: Zero displayed discounts — compute directly from unit rates
  const rowsHtml = payload.items
    .map((item, idx) => {
      const qty = safeNum(item.qty, 0);
      const rate = safeNum(item.foreignUnitUsd, 0);
      const lineTotal = qty * rate;
      const unitWeight = safeNum(item.netWeightKg, 0);
      subtotalUsd += lineTotal;
      totalWeightKg += qty * unitWeight;

      const desc = formatConcisePiDescription(item, 'UAE');
      return `
        <tr>
          <td class="col-sl">${idx + 1}</td>
          <td class="col-desc">${escapeHtml(desc)}</td>
          <td class="col-center" style="font-family:monospace; font-size:7.8pt;">${escapeHtml(item.hsCode || '-')}</td>
          <td class="col-center">${escapeHtml(item.unit || 'Nos')}</td>
          <td class="col-num">${escapeHtml(formatQty(qty))}</td>
          ${showNetWeight ? `<td class="col-num">${unitWeight > 0 ? escapeHtml(unitWeight.toFixed(2)) : '-'}</td>` : ''}
          <td class="col-num">${escapeHtml(formatMoney(rate, 'USD'))}</td>
          <td class="col-num">${escapeHtml(formatMoney(lineTotal, 'USD'))}</td>
        </tr>
      `;
    })
    .join('');

  const grandTotalUsd = subtotalUsd + freightUsd;
  const paymentInfo = resolvePaymentTerm(grandTotalUsd, payload.paymentTerm);

  const labelColSpan = showNetWeight ? 7 : 6;
  const totalCols = showNetWeight ? 8 : 7;

  const bank = payload.bankDetails ?? DEFAULT_NAFFCO_BANK_DETAILS;

  const bankRowsHtml = `
    <table class="meta-grid" style="margin-top:4px; border:1px solid #CBD5E1; background:#F8FAFC;">
      <tr><td class="meta-label" style="width:140px;">Beneficiary Name:</td><td>${escapeHtml(bank.accountName)}</td></tr>
      <tr><td class="meta-label">Bank Name:</td><td>${escapeHtml(bank.bankName)}${bank.branch ? `, ${escapeHtml(bank.branch)}` : ''}</td></tr>
      <tr><td class="meta-label">Account Number:</td><td>${escapeHtml(bank.accountNumber)}</td></tr>
      ${bank.iban ? `<tr><td class="meta-label">IBAN:</td><td>${escapeHtml(bank.iban)}</td></tr>` : ''}
      ${bank.swiftCode ? `<tr><td class="meta-label">SWIFT Code:</td><td>${escapeHtml(bank.swiftCode)}</td></tr>` : ''}
      ${bank.currency ? `<tr><td class="meta-label">Currency:</td><td>${escapeHtml(bank.currency)}</td></tr>` : ''}
      ${bank.advisingBank ? `<tr><td class="meta-label">Advising Bank:</td><td>${escapeHtml(bank.advisingBank)}</td></tr>` : ''}
    </table>
  `;

  const partnerBannerHtml = company.partnerLogoDataUri
    ? `<div style="text-align:right; margin-bottom:4px;"><img src="${escapeHtml(company.partnerLogoDataUri)}" alt="NAFFCO" class="partner-logo" /></div>`
    : '';

  const bodyHtml = `
    ${renderCorporateHeader(company, payload.issueDate)}
    ${partnerBannerHtml}
    <div class="doc-banner">Proforma Invoice</div>

    <div class="meta-two-col">
      <div class="meta-card">
        <div class="meta-card-title">Consignee / Buyer</div>
        <div><strong>${escapeHtml(payload.client.name)}</strong></div>
        <div>${escapeHtml(payload.client.address)}</div>
        ${payload.client.contactPerson ? `<div>Attn: ${escapeHtml(payload.client.contactPerson)}</div>` : ''}
        ${payload.client.phone ? `<div>Tel: ${escapeHtml(payload.client.phone)}</div>` : ''}
      </div>
      <div class="meta-card">
        <div class="meta-card-title">Invoice Details</div>
        <div><strong>PI No:</strong> ${escapeHtml(payload.fullRef)}</div>
        ${payload.originalFoRef ? `<div><strong>Ref Offer:</strong> ${escapeHtml(payload.originalFoRef)}</div>` : ''}
        <div><strong>Country of Origin:</strong> ${escapeHtml(originLabel)}</div>
        <div><strong>Port of Shipment:</strong> ${escapeHtml(portShipment)}</div>
        <div><strong>Port of Delivery:</strong> ${escapeHtml(portDelivery)}</div>
        <div><strong>Terms:</strong> ${escapeHtml(incoterm)} | <strong>${escapeHtml(paymentInfo.label)}</strong></div>
      </div>
    </div>

    <table class="boq-table">
      <thead>
        <tr>
          <th style="width:5%;">SL</th>
          <th style="width:${showNetWeight ? '35%' : '42%'};">Description</th>
          <th style="width:12%;">H.S. Code</th>
          <th style="width:7%;">Unit</th>
          <th style="width:7%;">Qty</th>
          ${showNetWeight ? '<th style="width:9%;">Net Wt (KG)</th>' : ''}
          <th style="width:12%;">Unit Price (USD)</th>
          <th style="width:13%;">Total Amount (USD)</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
        ${
          freightUsd > 0
            ? `<tr class="summary-row bold"><td colspan="${labelColSpan}" style="text-align:right;">Subtotal (Ex-Works):</td><td class="col-num">${escapeHtml(formatMoney(subtotalUsd, 'USD'))}</td></tr>
               <tr class="summary-row"><td colspan="${labelColSpan}" style="text-align:right;">Sea Freight:</td><td class="col-num">${escapeHtml(formatMoney(freightUsd, 'USD'))}</td></tr>`
            : ''
        }
        ${
          showNetWeight && totalWeightKg > 0
            ? `<tr class="summary-row"><td colspan="${totalCols}" style="text-align:right; font-size:7.8pt;">Total Estimated Net Weight: <strong>${escapeHtml(totalWeightKg.toFixed(2))} KG</strong></td></tr>`
            : ''
        }
        <tr class="summary-row grand-total">
          <td colspan="${labelColSpan}" style="text-align:right;">Grand Total (${escapeHtml(incoterm)}, USD):</td>
          <td class="col-num">${escapeHtml(formatMoney(grandTotalUsd, 'USD'))}</td>
        </tr>
      </tbody>
    </table>

    ${renderInWordsHtml('In words', toWordsUsd(grandTotalUsd), accentSoft)}

    <div class="doc-banner-sub" style="text-align:left; padding-left:8px;">Commercial &amp; Shipping Terms</div>
    <ul class="tnc-list">
      <li><span class="tnc-bullet">&#9675;</span><span class="tnc-text"><strong>Country of Origin:</strong> ${escapeHtml(originLabel)}</span></li>
      <li><span class="tnc-bullet">&#9675;</span><span class="tnc-text"><strong>Payment Terms:</strong> ${escapeHtml(paymentInfo.label)} (${paymentInfo.code === 'LC_AT_SIGHT' ? 'Irrevocable Letter of Credit at Sight' : '100% Advance Telegraphic Transfer'})</span></li>
      <li><span class="tnc-bullet">&#9675;</span><span class="tnc-text"><strong>Port of Loading:</strong> ${escapeHtml(portShipment)} &nbsp;|&nbsp; <strong>Destination:</strong> ${escapeHtml(portDelivery)}</span></li>
      <li><span class="tnc-bullet">&#9675;</span><span class="tnc-text"><strong>Shipment / Ex-Works:</strong> ${escapeHtml(payload.exWorksLeadTime || (paymentInfo.code === 'LC_AT_SIGHT' ? '98 days from the date of LC' : '98 days from the date of TT'))}</span></li>
      <li><span class="tnc-bullet">&#9675;</span><span class="tnc-text"><strong>Validity:</strong> ${escapeHtml(String(payload.validityDays ?? 14))} Days from the date of issue.</span></li>
    </ul>

    <div class="doc-banner-sub" style="text-align:left; padding-left:8px;">Beneficiary Bank Details (ADCB / TT / LC)</div>
    ${bankRowsHtml}

    ${renderSignatoryBlock(payload.signatory, payload.includeSignature ?? true, 'For &amp; On Behalf Of,')}
  `;

  return wrapHtmlDocument(`Proforma Invoice - ${payload.fullRef}`, company, bodyHtml);
}
