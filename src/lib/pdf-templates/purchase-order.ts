/**
 * AMOGE Supplier / Local Purchase Order (PO) HTML Template
 *
 * Fixes all legacy `pdf_gen.py` PO bugs:
 * - Restores missing `QTY` column (now `SL | Description | Unit | Qty | Unit Rate | Total`)
 * - Proper multi-page breaks with repeating `<thead>` and `break-inside: avoid` rows
 * - Left-aligned Description, centered SL/Unit/Qty, right-aligned currency
 * - DB-bound signatory image & printed name/designation (never SHF image over RIF name)
 */

import {
  type DocumentExportPayload,
  cssSecondaryAccentColor,
  escapeHtml,
  formatMoney,
  formatQty,
  renderCorporateHeader,
  renderInWordsHtml,
  renderSignatoryBlock,
  safeNum,
  sanitizeRichTextHtml,
  toWordsBdt,
  toWordsUsd,
  wrapHtmlDocument,
} from './shared';

export function renderPurchaseOrderHtml(payload: DocumentExportPayload): string {
  const company = payload.company;
  const accentSoft = cssSecondaryAccentColor(company);
  const supplier = payload.supplier ?? payload.client;

  const isUsd =
    payload.items.some((i) => safeNum(i.poUnitUsd, 0) > 0 || safeNum(i.foreignUnitUsd, 0) > 0) &&
    !payload.items.some((i) => safeNum(i.localUnitBdt, 0) > 0);
  const currency: 'USD' | 'BDT' = isUsd ? 'USD' : 'BDT';

  let subtotal = 0;
  const rowsHtml = payload.items
    .map((item, idx) => {
      const qty = safeNum(item.qty, 0);
      const rate = isUsd
        ? safeNum(item.poUnitUsd ?? item.foreignUnitUsd, 0)
        : safeNum(item.localUnitBdt ?? item.installUnitBdt, 0);
      const lineTotal = qty * rate;
      subtotal += lineTotal;

      return `
        <tr>
          <td class="col-sl">${idx + 1}</td>
          <td class="col-desc">${sanitizeRichTextHtml(item.descriptionHtml)}</td>
          <td class="col-center">${escapeHtml(item.unit || 'Pcs')}</td>
          <td class="col-center">${escapeHtml(formatQty(qty))}</td>
          <td class="col-num">${escapeHtml(formatMoney(rate, currency))}</td>
          <td class="col-num">${escapeHtml(formatMoney(lineTotal, currency))}</td>
        </tr>
      `;
    })
    .join('');

  const fin = payload.financials ?? {};
  const vat = !isUsd && fin.useVat ? safeNum(fin.vatLocalBdt, 0) : 0;
  const delivery = !isUsd && fin.useDelivery ? safeNum(fin.deliveryLocalBdt, 0) : 0;
  const discount = isUsd
    ? fin.useDiscountForeign
      ? safeNum(fin.discountForeignUsd, 0)
      : 0
    : fin.useDiscountLocal
      ? safeNum(fin.discountLocalBdt, 0)
      : 0;

  const grandTotal = subtotal + vat + delivery - discount;
  const wordsText = isUsd ? toWordsUsd(grandTotal) : toWordsBdt(grandTotal, true);

  const summaryRows: string[] = [];
  if (vat > 0 || delivery > 0 || discount > 0) {
    summaryRows.push(`<tr class="summary-row bold"><td colspan="5" style="text-align:right;">Sub Total:</td><td class="col-num">${escapeHtml(formatMoney(subtotal, currency))}</td></tr>`);
    if (delivery > 0) {
      summaryRows.push(`<tr class="summary-row"><td colspan="5" style="text-align:right;">Delivery Charge:</td><td class="col-num">${escapeHtml(formatMoney(delivery, currency))}</td></tr>`);
    }
    if (vat > 0) {
      summaryRows.push(`<tr class="summary-row"><td colspan="5" style="text-align:right;">VAT:</td><td class="col-num">${escapeHtml(formatMoney(vat, currency))}</td></tr>`);
    }
    if (discount > 0) {
      summaryRows.push(`<tr class="summary-row discount"><td colspan="5" style="text-align:right;">Discount:</td><td class="col-num">${escapeHtml(formatMoney(-discount, currency))}</td></tr>`);
    }
  }
  summaryRows.push(`<tr class="summary-row grand-total"><td colspan="5" style="text-align:right;">Grand Total (${currency}):</td><td class="col-num">${escapeHtml(formatMoney(grandTotal, currency))}</td></tr>`);

  const bodyHtml = `
    ${renderCorporateHeader(company, payload.issueDate)}
    <div class="doc-banner">Purchase Order</div>

    <div class="meta-two-col">
      <div class="meta-card">
        <div class="meta-card-title">To Supplier / Vendor</div>
        <div><strong>${escapeHtml(supplier.name)}</strong></div>
        <div>${escapeHtml(supplier.address)}</div>
        ${supplier.contactPerson ? `<div>Attn: ${escapeHtml(supplier.contactPerson)}</div>` : ''}
        ${supplier.phone ? `<div>Tel: ${escapeHtml(supplier.phone)}</div>` : ''}
      </div>
      <div class="meta-card">
        <div class="meta-card-title">PO Reference &amp; Project</div>
        <div><strong>PO Ref:</strong> ${escapeHtml(payload.fullRef)}</div>
        ${payload.originalFoRef ? `<div><strong>Source FO Ref:</strong> ${escapeHtml(payload.originalFoRef)}</div>` : ''}
        <div><strong>For Client:</strong> ${escapeHtml(payload.client.name)}</div>
        ${payload.projectTitle ? `<div><strong>Project:</strong> ${escapeHtml(payload.projectTitle)}</div>` : ''}
        <div><strong>Currency:</strong> ${currency}</div>
      </div>
    </div>

    <table class="boq-table">
      <thead>
        <tr>
          <th style="width:6%;">SL</th>
          <th style="width:48%;">Item Description</th>
          <th style="width:9%;">Unit</th>
          <th style="width:9%;">Qty</th>
          <th style="width:14%;">Unit Rate (${currency})</th>
          <th style="width:14%;">Total (${currency})</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
        ${summaryRows.join('')}
      </tbody>
    </table>

    ${renderInWordsHtml('In words', wordsText, accentSoft)}

    ${
      isUsd
        ? `<div class="note-box">
            <div><strong>Agent Commission:</strong> Agent Commission (PI Value - PO Value) to be paid in the UAE Account.</div>
            <div style="margin-top:3px;"><strong>Requisitioner:</strong> S H Fahim (Head of Business)</div>
          </div>`
        : ''
    }

    ${
      payload.notes
        ? `<div class="note-box"><strong>Remarks / Delivery Instructions:</strong> ${escapeHtml(payload.notes)}</div>`
        : ''
    }

    ${renderSignatoryBlock(payload.signatory, payload.includeSignature ?? true, 'Authorized By,')}
  `;

  return wrapHtmlDocument(`Purchase Order - ${payload.fullRef}`, company, bodyHtml);
}
