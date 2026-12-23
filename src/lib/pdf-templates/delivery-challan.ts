/**
 * AMOGE Delivery Challan HTML Template
 *
 * Includes partial-delivery tracking:
 * `SL | Item Description | Unit | Ordered Qty | Previously Delivered | Delivering Now | Remaining Qty`
 * Dual signature block: Received By (Client/Site) & Authorized Signature (DB-bound).
 */

import {
  type DocumentExportPayload,
  escapeHtml,
  formatQty,
  renderCorporateHeader,
  safeNum,
  sanitizeRichTextHtml,
  wrapHtmlDocument,
} from './shared';

export function renderDeliveryChallanHtml(payload: DocumentExportPayload): string {
  const company = payload.company;

  const challanRef = payload.fullRef.startsWith('DC_')
    ? payload.fullRef.split('_')[1] ?? payload.fullRef
    : payload.fullRef;

  const rowsHtml = payload.items
    .map((item, idx) => {
      const ordered = safeNum(item.orderedQty ?? item.qty, 0);
      const prev = safeNum(item.previouslyDeliveredQty, 0);
      const now = safeNum(item.deliveringNowQty ?? item.qty, 0);
      const remaining =
        item.remainingQty != null
          ? safeNum(item.remainingQty, 0)
          : Math.max(0, ordered - prev - now);

      return `
        <tr>
          <td class="col-sl">${idx + 1}</td>
          <td class="col-desc">${sanitizeRichTextHtml(item.descriptionHtml)}</td>
          <td class="col-center">${escapeHtml(item.unit || 'Pcs')}</td>
          <td class="col-center">${escapeHtml(formatQty(ordered))}</td>
          <td class="col-center">${escapeHtml(formatQty(prev))}</td>
          <td class="col-center"><strong>${escapeHtml(formatQty(now))}</strong></td>
          <td class="col-center">${escapeHtml(formatQty(remaining))}</td>
        </tr>
      `;
    })
    .join('');

  const sigImg =
    (payload.includeSignature ?? true) && payload.signatory.signatureDataUri
      ? `<img src="${escapeHtml(payload.signatory.signatureDataUri)}" alt="${escapeHtml(payload.signatory.fullName)} signature" class="signature-image" />`
      : `<div class="signature-spacer"></div>`;

  const bodyHtml = `
    ${renderCorporateHeader(company, payload.issueDate)}
    <div class="doc-banner">Delivery Challan</div>

    <table class="meta-grid">
      <tr><td class="meta-label">Challan No:</td><td><strong>${escapeHtml(challanRef)}</strong></td></tr>
      ${payload.originalFoRef ? `<tr><td class="meta-label">Reference FO / PO:</td><td>${escapeHtml(payload.originalFoRef)}</td></tr>` : ''}
      <tr><td class="meta-label">Client:</td><td>${escapeHtml(payload.client.name)}</td></tr>
      <tr><td class="meta-label">Delivery Address:</td><td>${escapeHtml(payload.client.address)}</td></tr>
      ${payload.client.contactPerson ? `<tr><td class="meta-label">Site Contact:</td><td>${escapeHtml(payload.client.contactPerson)}${payload.client.phone ? ` (${escapeHtml(payload.client.phone)})` : ''}</td></tr>` : ''}
    </table>

    <table class="boq-table">
      <thead>
        <tr>
          <th style="width:6%;">SL</th>
          <th style="width:44%;">Item Description</th>
          <th style="width:9%;">Unit</th>
          <th style="width:10%;">Ordered Qty</th>
          <th style="width:11%;">Previously Delivered</th>
          <th style="width:10%;">Delivering Now</th>
          <th style="width:10%;">Remaining Qty</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
      </tbody>
    </table>

    ${
      payload.notes
        ? `<div class="note-box"><strong>Delivery Note:</strong> ${escapeHtml(payload.notes)}</div>`
        : ''
    }

    <div class="dual-signature">
      <div class="dual-signature-col">
        <div class="signature-spacer"></div>
        <div class="signature-line"></div>
        <div><strong>Received By</strong></div>
        <div>Name, Signature &amp; Site Stamp</div>
        <div>Date: ______________________</div>
      </div>
      <div class="dual-signature-col right">
        ${sigImg}
        <div class="signature-line"></div>
        <div><strong>${escapeHtml(payload.signatory.fullName)}</strong></div>
        <div>${escapeHtml(payload.signatory.designation)}</div>
        <div>${escapeHtml(payload.signatory.companyLabel)}</div>
      </div>
    </div>
  `;

  return wrapHtmlDocument(`Delivery Challan - ${payload.fullRef}`, company, bodyHtml);
}
