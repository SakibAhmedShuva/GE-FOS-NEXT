/**
 * AMOGE Work Order (WO) HTML Template (`AMOGE/WO/<NUMBER>`)
 *
 * Includes:
 * - Subcontractor / vendor details
 * - Scope summary & BOQ / line items
 * - Scope milestones & payment schedule table
 * - Dual acceptance signature block (AMOGE + Subcontractor Acceptance)
 */

import {
  type DocumentExportPayload,
  cssSecondaryAccentColor,
  escapeHtml,
  formatAmogeDate,
  formatMoney,
  formatQty,
  renderCorporateHeader,
  renderInWordsHtml,
  renderTncSectionsHtml,
  safeNum,
  sanitizeRichTextHtml,
  toWordsBdt,
  wrapHtmlDocument,
} from './shared';

export function renderWorkOrderHtml(payload: DocumentExportPayload): string {
  const company = payload.company;
  const accentSoft = cssSecondaryAccentColor(company);
  const vendor = payload.supplier ?? payload.client;

  let subtotalBdt = 0;
  const itemsHtml = payload.items
    .map((item, idx) => {
      const qty = safeNum(item.qty, 0);
      const rate = safeNum(item.installUnitBdt ?? item.localUnitBdt, 0);
      const lineTotal = qty * rate;
      subtotalBdt += lineTotal;
      return `
        <tr>
          <td class="col-sl">${idx + 1}</td>
          <td class="col-desc">${sanitizeRichTextHtml(item.descriptionHtml)}</td>
          <td class="col-center">${escapeHtml(item.unit || 'Job')}</td>
          <td class="col-center">${escapeHtml(formatQty(qty))}</td>
          <td class="col-num">${escapeHtml(formatMoney(rate, 'BDT'))}</td>
          <td class="col-num">${escapeHtml(formatMoney(lineTotal, 'BDT'))}</td>
        </tr>
      `;
    })
    .join('');

  const milestonesHtml =
    payload.milestones && payload.milestones.length > 0
      ? `
        <div class="doc-banner-sub" style="text-align:left; padding-left:8px;">Scope Milestones &amp; Payment Schedule</div>
        <table class="payment-table">
          <thead>
            <tr>
              <th style="width:7%;">SL</th>
              <th style="width:33%;">Milestone / Stage</th>
              <th style="width:28%;">Deliverable / Condition</th>
              <th style="width:12%;">Target Date</th>
              <th style="width:8%;">%</th>
              <th style="width:12%;">Amount (BDT)</th>
            </tr>
          </thead>
          <tbody>
            ${payload.milestones
              .map(
                (m) => `
                <tr>
                  <td class="col-center">${escapeHtml(m.sl)}</td>
                  <td class="col-desc">${escapeHtml(m.milestone)}</td>
                  <td class="col-desc">${escapeHtml(m.deliverable || '-')}</td>
                  <td class="col-center">${m.targetDate ? escapeHtml(formatAmogeDate(m.targetDate)) : '-'}</td>
                  <td class="col-center">${escapeHtml(m.percentage || '-')}</td>
                  <td class="col-num">${m.amountBdt != null ? escapeHtml(formatMoney(m.amountBdt, 'BDT')) : '-'}</td>
                </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      `
      : '';

  const tncHtml =
    payload.tncSections && payload.tncSections.length > 0
      ? renderTncSectionsHtml(payload.tncSections)
      : renderTncSectionsHtml([
          {
            title: 'Work Order Terms & Conditions:',
            bullets: [
              'All works shall be executed strictly as per approved drawings, specifications, and site engineer instructions.',
              'Safety gear (PPE) and site discipline must be maintained by the subcontractor at all times.',
              'Work completion must adhere to the agreed milestone schedule; delays without valid force majeure may attract deductions.',
              'Payment shall be released upon joint measurement, quality verification, and submission of running bill / demand note.',
            ],
          },
        ]);

  const sigImg =
    (payload.includeSignature ?? true) && payload.signatory.signatureDataUri
      ? `<img src="${escapeHtml(payload.signatory.signatureDataUri)}" alt="${escapeHtml(payload.signatory.fullName)} signature" class="signature-image" />`
      : `<div class="signature-spacer"></div>`;

  const bodyHtml = `
    ${renderCorporateHeader(company, payload.issueDate)}
    <div class="doc-banner">Work Order</div>

    <div class="meta-two-col">
      <div class="meta-card">
        <div class="meta-card-title">Subcontractor / Vendor</div>
        <div><strong>${escapeHtml(vendor.name)}</strong></div>
        <div>${escapeHtml(vendor.address)}</div>
        ${vendor.contactPerson ? `<div>Attn: ${escapeHtml(vendor.contactPerson)}</div>` : ''}
        ${vendor.phone ? `<div>Tel: ${escapeHtml(vendor.phone)}</div>` : ''}
      </div>
      <div class="meta-card">
        <div class="meta-card-title">Work Order Details</div>
        <div><strong>WO No:</strong> ${escapeHtml(payload.fullRef)}</div>
        ${payload.projectTitle ? `<div><strong>Project:</strong> ${escapeHtml(payload.projectTitle)}</div>` : ''}
        <div><strong>Client / Site:</strong> ${escapeHtml(payload.client.name)}</div>
        ${payload.completionDate ? `<div><strong>Target Completion:</strong> ${escapeHtml(formatAmogeDate(payload.completionDate))}</div>` : ''}
        ${payload.warrantyPeriod ? `<div><strong>Warranty:</strong> ${escapeHtml(payload.warrantyPeriod)}</div>` : ''}
      </div>
    </div>

    ${
      payload.scopeSummary
        ? `<div class="note-box"><strong>Scope Summary:</strong> ${escapeHtml(payload.scopeSummary)}</div>`
        : ''
    }

    <table class="boq-table">
      <thead>
        <tr>
          <th style="width:6%;">SL</th>
          <th style="width:48%;">Work Description</th>
          <th style="width:9%;">Unit</th>
          <th style="width:9%;">Qty</th>
          <th style="width:14%;">Unit Rate (BDT)</th>
          <th style="width:14%;">Total Amount (BDT)</th>
        </tr>
      </thead>
      <tbody>
        ${itemsHtml}
        <tr class="summary-row grand-total">
          <td colspan="5" style="text-align:right;">Total Work Order Value (BDT):</td>
          <td class="col-num">${escapeHtml(formatMoney(subtotalBdt, 'BDT'))}</td>
        </tr>
      </tbody>
    </table>

    ${renderInWordsHtml('In words', toWordsBdt(subtotalBdt, true), accentSoft)}
    ${milestonesHtml}
    ${tncHtml}

    <div class="dual-signature">
      <div class="dual-signature-col">
        <div><strong>Accepted By (Subcontractor / Vendor)</strong></div>
        <div class="signature-spacer"></div>
        <div class="signature-line"></div>
        <div><strong>${escapeHtml(vendor.contactPerson || vendor.name)}</strong></div>
        <div>Signature, Name &amp; Company Seal</div>
        <div>Date: ______________________</div>
      </div>
      <div class="dual-signature-col right">
        <div><strong>Issued By (${escapeHtml(company.legalName)})</strong></div>
        ${sigImg}
        <div class="signature-line"></div>
        <div><strong>${escapeHtml(payload.signatory.fullName)}</strong></div>
        <div>${escapeHtml(payload.signatory.designation)}</div>
        <div>${escapeHtml(payload.signatory.companyLabel)}</div>
      </div>
    </div>
  `;

  return wrapHtmlDocument(`Work Order - ${payload.fullRef}`, company, bodyHtml);
}
