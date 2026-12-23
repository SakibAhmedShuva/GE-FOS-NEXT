/**
 * AMOGE Demand Note HTML Template (`RunningBill/<DN_NUMBER>`)
 *
 * Includes:
 * - Linked Project / PO / WO reference
 * - Milestone percentage & cumulative billing breakdown
 * - BDT `Lac` amount in words
 * - DB-bound signatory block
 */

import {
  DEFAULT_AMOGE_BANK_DETAILS,
  type DocumentExportPayload,
  cssSecondaryAccentColor,
  escapeHtml,
  formatMoney,
  renderCorporateHeader,
  renderInWordsHtml,
  renderSignatoryBlock,
  safeNum,
  toWordsBdt,
  wrapHtmlDocument,
} from './shared';

export function renderDemandNoteHtml(payload: DocumentExportPayload): string {
  const company = payload.company;
  const accentSoft = cssSecondaryAccentColor(company);
  const dn = payload.demandNote;

  const contractValueBdt = safeNum(dn?.contractValueBdt, 0);
  const previouslyClaimedBdt = safeNum(dn?.previouslyClaimedBdt, 0);
  const currentClaimBdt = safeNum(
    dn?.currentClaimBdt,
    payload.financials?.grandTotalBdt ?? 0,
  );
  const retentionBdt = safeNum(dn?.retentionBdt, 0);
  const netPayableBdt = safeNum(dn?.netPayableBdt, currentClaimBdt - retentionBdt);
  const milestonePct = safeNum(dn?.milestonePct, 0);
  const milestoneLabel = dn?.milestoneLabel || 'Running Bill Milestone Claim';
  const useLac = dn?.useLacNotation ?? true;

  const lacValue = (netPayableBdt / 100_000).toFixed(2);

  const bodyHtml = `
    ${renderCorporateHeader(company, payload.issueDate)}
    <div class="doc-banner">Demand Note / Running Bill</div>

    <div class="meta-two-col">
      <div class="meta-card">
        <div class="meta-card-title">Billed To</div>
        <div><strong>${escapeHtml(payload.client.name)}</strong></div>
        <div>${escapeHtml(payload.client.address)}</div>
        ${payload.client.contactPerson ? `<div>Attn: ${escapeHtml(payload.client.contactPerson)}</div>` : ''}
      </div>
      <div class="meta-card">
        <div class="meta-card-title">Demand Note Reference</div>
        <div><strong>DN Ref:</strong> ${escapeHtml(payload.fullRef)}</div>
        ${dn?.linkedProjectCode || payload.projectCode ? `<div><strong>Project Code:</strong> ${escapeHtml(dn?.linkedProjectCode ?? payload.projectCode ?? '')}</div>` : ''}
        ${dn?.linkedPoRef || payload.originalPoRef ? `<div><strong>Linked PO:</strong> ${escapeHtml(dn?.linkedPoRef ?? payload.originalPoRef ?? '')}</div>` : ''}
        ${dn?.linkedWoRef ? `<div><strong>Linked WO:</strong> ${escapeHtml(dn.linkedWoRef)}</div>` : ''}
        <div><strong>Milestone:</strong> ${escapeHtml(milestoneLabel)} (${escapeHtml(milestonePct.toFixed(1))}%)</div>
      </div>
    </div>

    <table class="boq-table">
      <thead>
        <tr>
          <th style="width:8%;">SL</th>
          <th style="width:52%;">Particulars / Billing Breakdown</th>
          <th style="width:14%;">Milestone %</th>
          <th style="width:26%;">Amount (BDT)</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td class="col-sl">1</td>
          <td class="col-desc">Total Contract / PO / WO Value</td>
          <td class="col-center">100.0%</td>
          <td class="col-num">${escapeHtml(formatMoney(contractValueBdt, 'BDT'))}</td>
        </tr>
        <tr>
          <td class="col-sl">2</td>
          <td class="col-desc">Less: Previously Claimed / Billed Amount</td>
          <td class="col-center">${contractValueBdt > 0 ? `${((previouslyClaimedBdt / contractValueBdt) * 100).toFixed(1)}%` : '-'}</td>
          <td class="col-num">${escapeHtml(formatMoney(previouslyClaimedBdt, 'BDT'))}</td>
        </tr>
        <tr>
          <td class="col-sl">3</td>
          <td class="col-desc"><strong>Current Claim: ${escapeHtml(milestoneLabel)}</strong></td>
          <td class="col-center"><strong>${escapeHtml(milestonePct.toFixed(1))}%</strong></td>
          <td class="col-num"><strong>${escapeHtml(formatMoney(currentClaimBdt, 'BDT'))}</strong></td>
        </tr>
        ${
          retentionBdt > 0
            ? `<tr>
                <td class="col-sl">4</td>
                <td class="col-desc">Less: Retention / Security Deduction</td>
                <td class="col-center">${currentClaimBdt > 0 ? `${((retentionBdt / currentClaimBdt) * 100).toFixed(1)}%` : '-'}</td>
                <td class="col-num">${escapeHtml(formatMoney(-retentionBdt, 'BDT'))}</td>
              </tr>`
            : ''
        }
        <tr class="summary-row grand-total">
          <td colspan="3" style="text-align:right;">Net Payable Amount (BDT):</td>
          <td class="col-num">${escapeHtml(formatMoney(netPayableBdt, 'BDT'))}</td>
        </tr>
      </tbody>
    </table>

    ${renderInWordsHtml('In words', toWordsBdt(netPayableBdt, useLac), accentSoft)}

    ${
      useLac && Math.abs(netPayableBdt) >= 100_000
        ? `<div class="note-box"><strong>Lac Summary:</strong> BDT <strong>${escapeHtml(lacValue)} Lac</strong> (${escapeHtml(formatMoney(netPayableBdt, 'BDT'))})</div>`
        : ''
    }

    <div class="doc-banner-sub" style="text-align:left; padding-left:8px;">Payment Instructions</div>
    <ul class="tnc-list">
      <li><span class="tnc-bullet">&#9675;</span><span class="tnc-text">Please issue payment by Account Payee Cheque or Bank Transfer in favor of <strong>${escapeHtml(DEFAULT_AMOGE_BANK_DETAILS.accountName)}</strong>.</span></li>
      <li><span class="tnc-bullet">&#9675;</span><span class="tnc-text"><strong>Bank:</strong> ${escapeHtml(DEFAULT_AMOGE_BANK_DETAILS.bankName)} | <strong>A/C No:</strong> ${escapeHtml(DEFAULT_AMOGE_BANK_DETAILS.accountNumber)} | <strong>Routing:</strong> 090273889 | <strong>SWIFT:</strong> ${escapeHtml(DEFAULT_AMOGE_BANK_DETAILS.swiftCode ?? 'DBBLBDDH101')}</span></li>
      <li><span class="tnc-bullet">&#9675;</span><span class="tnc-text">Kindly mention Demand Note reference <strong>${escapeHtml(payload.fullRef)}</strong> on the payment advice / deposit slip.</span></li>
    </ul>

    ${renderSignatoryBlock(payload.signatory, payload.includeSignature ?? true, 'Sincerely,')}
  `;

  return wrapHtmlDocument(`Demand Note - ${payload.fullRef}`, company, bodyHtml);
}
