/**
 * AMOGE Financial Offer HTML Template
 *
 * Supports:
 * - Foreign USD offer
 * - Local BDT offer
 * - Dual-Currency Supply & Installation (Foreign USD + Local Supply BDT + Installation BDT + admin-only PO Price)
 * - Fire Door 4-part structure (Cover -> Summary -> Supply & Installation -> TnC)
 * - Fire Curtain Section-1 (Primary Material Details) + Section-1a (Additional Items)
 *
 * Business rules enforced:
 * - Clean 6-column BOQ (`SL`, `Item Description`, `Unit`, `Qty`, `Unit Rate`, `Total Amount`) for single-currency offers
 * - Left-aligned Description, centered SL/Unit/Qty, right-aligned currency, decimal qty support
 * - `$20,000` LC at Sight vs Advance TT payment terms guardrail
 * - `Jebel Ali, Dubai` spelling (fixes legacy `Jabel Ali, Dubai`)
 * - Bold `In words:` label + regular amount text
 * - Top-aligned `○` TnC bullets & DB-bound signatory
 */

import {
  type DocumentExportPayload,
  type LineItemDto,
  type TncSectionDto,
  cssSecondaryAccentColor,
  escapeHtml,
  formatAmogeDate,
  formatMoney,
  formatQty,
  renderCorporateHeader,
  renderInWordsHtml,
  renderSignatoryBlock,
  renderTncSectionsHtml,
  resolvePaymentTerm,
  safeNum,
  sanitizeRichTextHtml,
  toWordsBdt,
  toWordsUsd,
  wrapHtmlDocument,
} from './shared';

interface GroupTotals {
  foreignSubtotalUsd: number;
  localSubtotalBdt: number;
  installSubtotalBdt: number;
  poSubtotalUsd: number;
  freightUsd: number;
  deliveryBdt: number;
  vatBdt: number;
  aitBdt: number;
  discountForeignUsd: number;
  discountLocalBdt: number;
  discountInstallBdt: number;
  totalInBdt: number;
  customsDutyBdt: number;
  grandForeignUsd: number;
  grandLocalBdt: number;
  grandInstallBdt: number;
  grandCombinedBdt: number;
}

export function computeOfferTotals(payload: DocumentExportPayload): GroupTotals {
  const fin = payload.financials ?? {};
  let foreignSubtotalUsd = 0;
  let localSubtotalBdt = 0;
  let installSubtotalBdt = 0;
  let poSubtotalUsd = 0;

  for (const item of payload.items) {
    const qty = safeNum(item.qty, 0);
    foreignSubtotalUsd += qty * safeNum(item.foreignUnitUsd, 0);
    localSubtotalBdt += qty * safeNum(item.localUnitBdt, 0);
    installSubtotalBdt += qty * safeNum(item.installUnitBdt, 0);
    poSubtotalUsd += qty * safeNum(item.poUnitUsd, 0);
  }

  const freightUsd = fin.useFreight ? safeNum(fin.freightForeignUsd, 0) : 0;
  const deliveryBdt = fin.useDelivery ? safeNum(fin.deliveryLocalBdt, 0) : 0;
  const vatBdt = fin.useVat ? safeNum(fin.vatLocalBdt, 0) : 0;
  const aitBdt = fin.useAit ? safeNum(fin.aitLocalBdt, 0) : 0;
  const discountForeignUsd = fin.useDiscountForeign ? safeNum(fin.discountForeignUsd, 0) : 0;
  const discountLocalBdt = fin.useDiscountLocal ? safeNum(fin.discountLocalBdt, 0) : 0;
  const discountInstallBdt = fin.useDiscountInstallation ? safeNum(fin.discountInstallationBdt, 0) : 0;

  const grandForeignUsd = foreignSubtotalUsd + freightUsd - discountForeignUsd;
  const grandLocalBdt = localSubtotalBdt - discountLocalBdt;
  const grandInstallBdt = installSubtotalBdt - discountInstallBdt;

  const totalInBdt = fin.useTotalInBdt
    ? safeNum(fin.totalInBdt, grandForeignUsd * safeNum(fin.fxRate, 0))
    : 0;
  const customsDutyBdt = fin.useCustomsDuty ? safeNum(fin.customsDutyBdt, 0) : 0;

  const grandCombinedBdt =
    grandLocalBdt + grandInstallBdt + deliveryBdt + vatBdt + aitBdt + totalInBdt + customsDutyBdt;

  return {
    foreignSubtotalUsd,
    localSubtotalBdt,
    installSubtotalBdt,
    poSubtotalUsd,
    freightUsd,
    deliveryBdt,
    vatBdt,
    aitBdt,
    discountForeignUsd,
    discountLocalBdt,
    discountInstallBdt,
    totalInBdt,
    customsDutyBdt,
    grandForeignUsd,
    grandLocalBdt,
    grandInstallBdt,
    grandCombinedBdt,
  };
}

export function buildDefaultOfferTnc(
  payload: DocumentExportPayload,
  foreignTotalUsd: number,
  showForeign: boolean,
  showLocal: boolean,
  showInstall: boolean,
): TncSectionDto[] {
  if (payload.tncSections && payload.tncSections.length > 0) {
    return payload.tncSections;
  }

  const sections: TncSectionDto[] = [];
  const payment = resolvePaymentTerm(foreignTotalUsd, payload.paymentTerm);
  const validityDays = String(payload.validityDays ?? 7).padStart(2, '0');
  const portShipment = payload.portOfShipment?.replace(/Jabel\s+Ali/i, 'Jebel Ali') || 'Jebel Ali, Dubai';
  const portDelivery = payload.portOfDelivery || 'Chattogram Sea Port, Bangladesh';
  const leadTime = payload.exWorksLeadTime || '12-14 weeks';

  const isSinglePart = Number(showForeign) + Number(showLocal) + Number(showInstall) === 1;
  const isAirCptDhaka = /dhaka\s+airport/i.test(portDelivery);
  const priceBasisText = isAirCptDhaka
    ? 'Prices: CPT Dhaka Airport, Bangladesh'
    : 'Prices: C & F, Chattogram Seaport, Bangladesh';
  const effectivePortShipment = isAirCptDhaka
    ? payload.portOfShipment?.replace(/Jabel\s+Ali/i, 'Jebel Ali') || 'Any Airport, UAE'
    : portShipment;

  if (showForeign) {
    sections.push({
      title: isSinglePart ? 'Terms & Conditions:' : 'Foreign Part:',
      bullets: [
        `Offer Validity: ${validityDays} Days`,
        `Port of Shipment: ${effectivePortShipment}`,
        `Port of Delivery: ${portDelivery}`,
        `Ex Works: ${leadTime}`,
        `Payment Terms: ${payment.label}${payment.code === 'LC_AT_SIGHT' ? ' (For orders above USD 20,000.00)' : ' (For orders up to USD 20,000.00)'}`,
        priceBasisText,
        'If there is any price hike in raw materials, the quoted price will change accordingly.',
        'Freight Charges are calculated on an at-actual basis. Any increase in freight charges shall be borne by the client.',
        'The manufacturer may change the brand/origin keeping specifications equivalent as per product availability.',
      ],
    });
  }

  if (showLocal) {
    sections.push({
      title: isSinglePart ? 'Terms & Conditions:' : 'Local Part (Supply):',
      bullets: [
        `Offer Validity: ${validityDays} Days`,
        'Delivery: 7 days from the work order and fulfilling payment terms.',
        'Any addition of items/fittings after approval of this quotation, due to site conditions, will increase prices as per our submitted offer.',
        'If there is any hike in the price of raw materials, the quoted price will change accordingly.',
        'VAT, TAX, AIT, and other Government charges are excluded unless itemized above.',
        'We reserve the right to correct any typographic or arithmetic errors.',
      ],
      paymentScheduleTitle: isSinglePart ? 'Payment Schedule:' : 'Payment Schedule (Local Supply):',
      paymentSchedule: showInstall
        ? [
            { sl: 'i.', description: 'Advance along with Work Order', percentage: '40%' },
            { sl: 'ii.', description: 'Running Bill against progress', percentage: '50%' },
            { sl: 'iii.', description: 'After completion of the project', percentage: '10%' },
          ]
        : [
            { sl: 'i.', description: '100% advance before delivery', percentage: '100%' },
          ],
      closingNote:
        'Payments shall be made by account payee cheque or bank transfer to AMO Green Energy Limited.',
    });
  }

  if (showInstall) {
    sections.push({
      title: isSinglePart ? 'Terms & Conditions:' : 'Local Part (Installation):',
      bullets: [
        'Installation charges will be applied accordingly. Installation rate is provided item-wise.',
        'For any interruption in work progress due to unavoidable issues, project installation duration will be extended accordingly.',
        'Any civil & excavation works are to be performed by the client.',
      ],
      paymentScheduleTitle: isSinglePart ? 'Payment Schedule:' : 'Payment Schedule (Installation):',
      paymentSchedule: [
        { sl: 'i.', description: 'Advance before starting the project', percentage: '40%' },
        { sl: 'ii.', description: 'Running bill against installation progress', percentage: '50%' },
        { sl: 'iii.', description: 'After completion of the project', percentage: '10%' },
      ],
      closingNote:
        'Payments shall be made by account payee cheque or bank transfer to AMO Green Energy Limited.',
    });
  }

  return sections;
}

function groupItemsBySection(items: LineItemDto[]): Array<{ section: string | null; rows: LineItemDto[] }> {
  const groups: Array<{ section: string | null; rows: LineItemDto[] }> = [];
  for (const item of items) {
    const section = item.sectionName?.trim() || null;
    const last = groups[groups.length - 1];
    if (last && last.section === section) {
      last.rows.push(item);
    } else {
      groups.push({ section, rows: [item] });
    }
  }
  return groups;
}

function renderSingleCurrency6ColBoq(
  items: LineItemDto[],
  currency: 'USD' | 'BDT',
  unitRateGetter: (it: LineItemDto) => number,
  summaryRowsHtml: string,
): string {
  const grouped = groupItemsBySection(items);
  let sl = 1;
  const bodyRows: string[] = [];

  for (const g of grouped) {
    if (g.section) {
      bodyRows.push(
        `<tr class="section-row"><td colspan="6">${escapeHtml(g.section)}</td></tr>`,
      );
    }
    for (const item of g.rows) {
      const qty = safeNum(item.qty, 0);
      const rate = unitRateGetter(item);
      const total = qty * rate;
      bodyRows.push(`
        <tr>
          <td class="col-sl">${sl++}</td>
          <td class="col-desc">${sanitizeRichTextHtml(item.descriptionHtml)}</td>
          <td class="col-center">${escapeHtml(item.unit || 'Nos')}</td>
          <td class="col-num">${escapeHtml(formatQty(qty))}</td>
          <td class="col-num">${escapeHtml(formatMoney(rate, currency))}</td>
          <td class="col-num">${escapeHtml(formatMoney(total, currency))}</td>
        </tr>
      `);
    }
  }

  return `
  <table class="boq-table">
    <thead>
      <tr>
        <th style="width:6%;">SL</th>
        <th style="width:48%;">Item Description</th>
        <th style="width:9%;">Unit</th>
        <th style="width:9%;">Qty</th>
        <th style="width:14%;">Unit Rate (${currency})</th>
        <th style="width:14%;">Total Amount (${currency})</th>
      </tr>
    </thead>
    <tbody>
      ${bodyRows.join('')}
      ${summaryRowsHtml}
    </tbody>
  </table>
  `;
}

export function renderFinancialOfferHtml(payload: DocumentExportPayload): string {
  const company = payload.company;
  const accentSoft = cssSecondaryAccentColor(company);
  const vis = payload.visibleColumns ?? {};
  const isAdmin = payload.viewerRole === 'admin';
  const variant = payload.offerVariant ?? 'foreign_usd';

  const hasAnyForeign = payload.items.some((it) => Number(it.foreignUnitUsd ?? 0) > 0);
  const hasAnyLocal = payload.items.some((it) => Number(it.localUnitBdt ?? 0) > 0);
  const hasAnyInstall = payload.items.some((it) => Number(it.installUnitBdt ?? 0) > 0);

  const showForeign =
    variant === 'foreign_usd' ||
    variant === 'fire_curtain' ||
    variant === 'dual_currency' ||
    (variant === 'fire_door' && (hasAnyForeign || !hasAnyLocal)) ||
    (vis.foreignPrice ?? false);
  const showLocal =
    variant === 'local_bdt' ||
    (variant === 'dual_currency' && hasAnyLocal) ||
    (variant === 'fire_door' && hasAnyLocal) ||
    (vis.localSupplyPrice ?? false);
  const showInstall =
    (variant === 'dual_currency' && hasAnyInstall) ||
    (variant === 'fire_door' && hasAnyInstall) ||
    (vis.installationPrice ?? false);
  const showPo = isAdmin && Boolean(vis.poPrice);

  const activePriceGroupCount =
    Number(showForeign) + Number(showLocal) + Number(showInstall) + Number(showPo);

  const totals = computeOfferTotals(payload);
  const paymentInfo = resolvePaymentTerm(totals.grandForeignUsd, payload.paymentTerm);
  const isSingleCurrency6Col =
    activePriceGroupCount === 1 && !showPo && (showForeign || showLocal || showInstall);

  const refDisplay = payload.fullRef.includes('_')
    ? payload.fullRef.split('_').pop() ?? payload.fullRef
    : payload.fullRef;

  const isSummaryEnabled =
    Boolean(payload.isSummaryPageEnabled) ||
    variant === 'fire_door' ||
    variant === 'dual_currency';

  const headerHtml = renderCorporateHeader(company, payload.issueDate);

  // Page 1 (Summary Page) when enabled
  let summaryPageHtml = '';
  if (isSummaryEnabled) {
    const scopeMap = new Map<string, { usd: number; bdt: number }>();
    for (const item of payload.items) {
      const label = item.sectionName?.trim() || (variant === 'fire_door' ? 'Fire Door Supply & Installation' : 'Fire Protection / Detection Works');
      const prev = scopeMap.get(label) ?? { usd: 0, bdt: 0 };
      const qty = safeNum(item.qty, 0);
      prev.usd += showForeign ? qty * safeNum(item.foreignUnitUsd, 0) : 0;
      prev.bdt +=
        (showLocal ? qty * safeNum(item.localUnitBdt, 0) : 0) +
        (showInstall ? qty * safeNum(item.installUnitBdt, 0) : 0);
      scopeMap.set(label, prev);
    }

    const scopeRowsHtml = Array.from(scopeMap.entries())
      .map(([desc, vals], idx) => {
        const letter = String.fromCharCode(65 + idx);
        return `
          <tr>
            <td class="col-center">${letter}</td>
            <td class="col-desc">${escapeHtml(desc)}</td>
            <td class="col-num">${showForeign ? escapeHtml(formatMoney(vals.usd, 'USD')) : '-'}</td>
            <td class="col-num">${showLocal || showInstall ? escapeHtml(formatMoney(vals.bdt, 'BDT')) : '-'}</td>
          </tr>
        `;
      })
      .join('');

    const bdtGrand = totals.grandLocalBdt + totals.grandInstallBdt + totals.deliveryBdt + totals.vatBdt + totals.aitBdt + totals.totalInBdt + totals.customsDutyBdt;

    const summaryFooterRows: string[] = [];
    summaryFooterRows.push(`
      <tr class="summary-row bold">
        <td colspan="2" style="text-align:right;">Sub-Total:</td>
        <td class="col-num">${showForeign ? escapeHtml(formatMoney(totals.foreignSubtotalUsd, 'USD')) : '-'}</td>
        <td class="col-num">${showLocal || showInstall ? escapeHtml(formatMoney(totals.localSubtotalBdt + totals.installSubtotalBdt, 'BDT')) : '-'}</td>
      </tr>
    `);
    if (totals.freightUsd > 0 && showForeign) {
      summaryFooterRows.push(`
        <tr class="summary-row">
          <td colspan="2" style="text-align:right;">Sea Freight:</td>
          <td class="col-num">${escapeHtml(formatMoney(totals.freightUsd, 'USD'))}</td>
          <td class="col-num">-</td>
        </tr>
      `);
    }
    if (totals.totalInBdt > 0) {
      summaryFooterRows.push(`
        <tr class="summary-row">
          <td colspan="2" style="text-align:right;">Foreign Part Converted to BDT:</td>
          <td class="col-num">-</td>
          <td class="col-num">${escapeHtml(formatMoney(totals.totalInBdt, 'BDT'))}</td>
        </tr>
      `);
    }
    if (totals.customsDutyBdt > 0) {
      summaryFooterRows.push(`
        <tr class="summary-row">
          <td colspan="2" style="text-align:right;">Customs Duty:</td>
          <td class="col-num">-</td>
          <td class="col-num">${escapeHtml(formatMoney(totals.customsDutyBdt, 'BDT'))}</td>
        </tr>
      `);
    }
    if (totals.deliveryBdt > 0) {
      summaryFooterRows.push(`
        <tr class="summary-row">
          <td colspan="2" style="text-align:right;">Delivery Charge:</td>
          <td class="col-num">-</td>
          <td class="col-num">${escapeHtml(formatMoney(totals.deliveryBdt, 'BDT'))}</td>
        </tr>
      `);
    }
    if (totals.vatBdt > 0) {
      summaryFooterRows.push(`
        <tr class="summary-row">
          <td colspan="2" style="text-align:right;">VAT:</td>
          <td class="col-num">-</td>
          <td class="col-num">${escapeHtml(formatMoney(totals.vatBdt, 'BDT'))}</td>
        </tr>
      `);
    }
    if (totals.aitBdt > 0) {
      summaryFooterRows.push(`
        <tr class="summary-row">
          <td colspan="2" style="text-align:right;">AIT:</td>
          <td class="col-num">-</td>
          <td class="col-num">${escapeHtml(formatMoney(totals.aitBdt, 'BDT'))}</td>
        </tr>
      `);
    }
    const totalDiscBdt = totals.discountLocalBdt + totals.discountInstallBdt;
    if (totals.discountForeignUsd > 0 || totalDiscBdt > 0) {
      summaryFooterRows.push(`
        <tr class="summary-row discount">
          <td colspan="2" style="text-align:right;">Special Discount:</td>
          <td class="col-num">${totals.discountForeignUsd > 0 ? escapeHtml(formatMoney(-totals.discountForeignUsd, 'USD')) : '-'}</td>
          <td class="col-num">${totalDiscBdt > 0 ? escapeHtml(formatMoney(-totalDiscBdt, 'BDT')) : '-'}</td>
        </tr>
      `);
    }
    summaryFooterRows.push(`
      <tr class="summary-row grand-total">
        <td colspan="2" style="text-align:right;">${totals.freightUsd > 0 && showForeign ? 'Grand Total (CFR Chattogram):' : 'Grand Total:'}</td>
        <td class="col-num">${showForeign ? escapeHtml(formatMoney(totals.grandForeignUsd, 'USD')) : '-'}</td>
        <td class="col-num">${showLocal || showInstall || totals.totalInBdt > 0 ? escapeHtml(formatMoney(bdtGrand, 'BDT')) : '-'}</td>
      </tr>
    `);

    const summaryWordsHtml = [
      showForeign && totals.grandForeignUsd > 0
        ? renderInWordsHtml('In words (Foreign Part)', toWordsUsd(totals.grandForeignUsd), accentSoft)
        : '',
      (showLocal || showInstall || totals.totalInBdt > 0) && bdtGrand > 0
        ? renderInWordsHtml('In words (Local Part)', toWordsBdt(bdtGrand, true), accentSoft)
        : '',
    ]
      .filter(Boolean)
      .join('');

    summaryPageHtml = `
      ${headerHtml}
      <div class="doc-banner">Summary of ${escapeHtml(payload.projectTitle || 'Supply & Installation Offer')}</div>
      <table class="meta-grid">
        <tr><td class="meta-label">Project / Client:</td><td>${escapeHtml(payload.client.name)}</td></tr>
        <tr><td class="meta-label">Site Address:</td><td>${escapeHtml(payload.client.address)}</td></tr>
        <tr><td class="meta-label">Submitted By:</td><td>${escapeHtml(company.legalName)}</td></tr>
        <tr><td class="meta-label">Submission Date:</td><td>${escapeHtml(formatAmogeDate(payload.issueDate))}</td></tr>
        <tr><td class="meta-label">Reference:</td><td>${escapeHtml(refDisplay)}</td></tr>
        ${showForeign ? `<tr><td class="meta-label">Payment Term:</td><td>${escapeHtml(paymentInfo.label)}</td></tr>` : ''}
      </table>
      <div class="doc-banner-sub">PRICE SUMMARY</div>
      <table class="boq-table">
        <thead>
          <tr>
            <th rowspan="2" style="width:7%;">SL</th>
            <th rowspan="2" style="width:43%;">Scope of Works</th>
            <th colspan="2" style="width:50%;">Description of Head of Cost</th>
          </tr>
          <tr>
            <th style="width:25%;">Imported Items with Sea Freight (USD)</th>
            <th style="width:25%;">Supply, Installation, Testing &amp; Commissioning (BDT)</th>
          </tr>
        </thead>
        <tbody>
          ${scopeRowsHtml}
          ${summaryFooterRows.join('')}
        </tbody>
      </table>
      ${summaryWordsHtml}
      <div class="page-break"></div>
    `;
  }

  // BOQ Page
  let boqTableHtml = '';
  if (isSingleCurrency6Col) {
    const currency: 'USD' | 'BDT' = showForeign ? 'USD' : 'BDT';
    const unitRateGetter = showForeign
      ? (it: LineItemDto) => safeNum(it.foreignUnitUsd, 0)
      : showLocal
        ? (it: LineItemDto) => safeNum(it.localUnitBdt, 0)
        : (it: LineItemDto) => safeNum(it.installUnitBdt, 0);

    const subtotal = showForeign
      ? totals.foreignSubtotalUsd
      : showLocal
        ? totals.localSubtotalBdt
        : totals.installSubtotalBdt;
    const discount = showForeign
      ? totals.discountForeignUsd
      : showLocal
        ? totals.discountLocalBdt
        : totals.discountInstallBdt;
    const grand = showForeign
      ? totals.grandForeignUsd
      : showLocal
        ? totals.grandLocalBdt + totals.deliveryBdt + totals.vatBdt + totals.aitBdt
        : totals.grandInstallBdt + totals.deliveryBdt + totals.vatBdt + totals.aitBdt;

    const rows: string[] = [];
    const hasExtras =
      (showForeign && totals.freightUsd > 0) ||
      (!showForeign && (totals.deliveryBdt > 0 || totals.vatBdt > 0 || totals.aitBdt > 0)) ||
      discount > 0;

    if (hasExtras) {
      rows.push(`<tr class="summary-row bold"><td colspan="5" style="text-align:right;">${showForeign && totals.freightUsd > 0 ? 'Subtotal, Ex-Works:' : 'Sub Total:'}</td><td class="col-num">${escapeHtml(formatMoney(subtotal, currency))}</td></tr>`);
      if (showForeign && totals.freightUsd > 0) {
        rows.push(`<tr class="summary-row"><td colspan="5" style="text-align:right;">Sea Freight:</td><td class="col-num">${escapeHtml(formatMoney(totals.freightUsd, 'USD'))}</td></tr>`);
      }
      if (!showForeign && totals.deliveryBdt > 0) {
        rows.push(`<tr class="summary-row"><td colspan="5" style="text-align:right;">Delivery Charge:</td><td class="col-num">${escapeHtml(formatMoney(totals.deliveryBdt, 'BDT'))}</td></tr>`);
      }
      if (!showForeign && totals.vatBdt > 0) {
        rows.push(`<tr class="summary-row"><td colspan="5" style="text-align:right;">VAT:</td><td class="col-num">${escapeHtml(formatMoney(totals.vatBdt, 'BDT'))}</td></tr>`);
      }
      if (!showForeign && totals.aitBdt > 0) {
        rows.push(`<tr class="summary-row"><td colspan="5" style="text-align:right;">AIT:</td><td class="col-num">${escapeHtml(formatMoney(totals.aitBdt, 'BDT'))}</td></tr>`);
      }
      if (discount > 0) {
        rows.push(`<tr class="summary-row discount"><td colspan="5" style="text-align:right;">Discount:</td><td class="col-num">${escapeHtml(formatMoney(-discount, currency))}</td></tr>`);
      }
    }

    const grandLabel = showForeign
      ? totals.freightUsd > 0
        ? 'Grand Total, CFR, Chattogram (USD):'
        : 'Grand Total, Ex-Works (USD):'
      : 'Grand Total (BDT):';

    rows.push(`<tr class="summary-row grand-total"><td colspan="5" style="text-align:right;">${grandLabel}</td><td class="col-num">${escapeHtml(formatMoney(grand, currency))}</td></tr>`);

    if (showForeign && (totals.totalInBdt > 0 || totals.customsDutyBdt > 0)) {
      if (totals.totalInBdt > 0) {
        rows.push(`<tr class="summary-row"><td colspan="5" style="text-align:right;">Total in BDT:</td><td class="col-num">${escapeHtml(formatMoney(totals.totalInBdt, 'BDT'))}</td></tr>`);
      }
      if (totals.customsDutyBdt > 0) {
        rows.push(`<tr class="summary-row"><td colspan="5" style="text-align:right;">Customs Duty (BDT):</td><td class="col-num">${escapeHtml(formatMoney(totals.customsDutyBdt, 'BDT'))}</td></tr>`);
      }
      rows.push(`<tr class="summary-row grand-total"><td colspan="5" style="text-align:right;">Grand Total (BDT):</td><td class="col-num">${escapeHtml(formatMoney(totals.totalInBdt + totals.customsDutyBdt, 'BDT'))}</td></tr>`);
    }

    boqTableHtml = renderSingleCurrency6ColBoq(payload.items, currency, unitRateGetter, rows.join(''));
  } else {
    // Multi-currency BOQ table
    const groups: Array<{
      id: 'foreign' | 'po' | 'local' | 'install';
      title: string;
      currency: 'USD' | 'BDT';
      rateFn: (it: LineItemDto) => number;
    }> = [];
    if (showForeign) {
      groups.push({ id: 'foreign', title: 'FOREIGN PRICE (USD)', currency: 'USD', rateFn: (it) => safeNum(it.foreignUnitUsd, 0) });
    }
    if (showPo) {
      groups.push({ id: 'po', title: 'PO PRICE (USD)', currency: 'USD', rateFn: (it) => safeNum(it.poUnitUsd, 0) });
    }
    if (showLocal) {
      groups.push({ id: 'local', title: 'LOCAL SUPPLY (BDT)', currency: 'BDT', rateFn: (it) => safeNum(it.localUnitBdt, 0) });
    }
    if (showInstall) {
      groups.push({ id: 'install', title: 'INSTALLATION (BDT)', currency: 'BDT', rateFn: (it) => safeNum(it.installUnitBdt, 0) });
    }

    const totalCols = 4 + groups.length * 2;
    const descWidth = Math.max(26, 76 - groups.length * 20);
    const groupedItems = groupItemsBySection(payload.items);
    let sl = 1;
    const bodyRows: string[] = [];

    for (const g of groupedItems) {
      if (g.section) {
        bodyRows.push(`<tr class="section-row"><td colspan="${totalCols}">${escapeHtml(g.section)}</td></tr>`);
      }
      for (const item of g.rows) {
        const qty = safeNum(item.qty, 0);
        const priceCells = groups
          .map((grp) => {
            const rate = grp.rateFn(item);
            return `<td class="col-num">${escapeHtml(formatMoney(rate, grp.currency))}</td><td class="col-num">${escapeHtml(formatMoney(qty * rate, grp.currency))}</td>`;
          })
          .join('');
        bodyRows.push(`
          <tr>
            <td class="col-sl">${sl++}</td>
            <td class="col-desc">${sanitizeRichTextHtml(item.descriptionHtml)}</td>
            <td class="col-center">${escapeHtml(item.unit || 'Pcs')}</td>
            <td class="col-center">${escapeHtml(formatQty(qty))}</td>
            ${priceCells}
          </tr>
        `);
      }
    }

    const grandCells = groups
      .map((grp) => {
        const val =
          grp.id === 'foreign'
            ? totals.grandForeignUsd
            : grp.id === 'po'
              ? totals.poSubtotalUsd
              : grp.id === 'local'
                ? totals.grandLocalBdt
                : totals.grandInstallBdt;
        return `<td colspan="2" class="col-num">${escapeHtml(formatMoney(val, grp.currency))}</td>`;
      })
      .join('');

    bodyRows.push(`
      <tr class="summary-row grand-total">
        <td colspan="4" style="text-align:right;">Grand Total:</td>
        ${grandCells}
      </tr>
    `);

    const groupHeader1 = groups.map((grp) => `<th colspan="2">${escapeHtml(grp.title)}</th>`).join('');
    const groupHeader2 = groups
      .map((grp) => `<th>Rate (${grp.currency})</th><th>Total (${grp.currency})</th>`)
      .join('');

    boqTableHtml = `
      <table class="boq-table">
        <thead>
          <tr>
            <th rowspan="2" style="width:5%;">SL</th>
            <th rowspan="2" style="width:${descWidth}%;">Item Description</th>
            <th rowspan="2" style="width:7%;">Unit</th>
            <th rowspan="2" style="width:7%;">Qty</th>
            ${groupHeader1}
          </tr>
          <tr>${groupHeader2}</tr>
        </thead>
        <tbody>${bodyRows.join('')}</tbody>
      </table>
    `;
  }

  const wordsBoxes = [
    showForeign && totals.grandForeignUsd > 0
      ? renderInWordsHtml(
          isSummaryEnabled || showLocal || showInstall ? 'In words (Foreign Part)' : 'In words',
          toWordsUsd(totals.grandForeignUsd),
          accentSoft,
        )
      : '',
    showForeign && totals.totalInBdt > 0
      ? renderInWordsHtml(
          'In words (Converted BDT)',
          toWordsBdt(totals.totalInBdt + totals.customsDutyBdt, true),
          accentSoft,
        )
      : '',
    !showForeign && totals.grandCombinedBdt > 0
      ? renderInWordsHtml('In words', toWordsBdt(totals.grandCombinedBdt, true), accentSoft)
      : '',
  ]
    .filter(Boolean)
    .join('');

  const freightNoteHtml =
    showForeign && totals.freightUsd > 0
      ? `
      <div class="note-box">
        <div class="note-box-title">Important Note</div>
        Freight Charge (${escapeHtml(formatMoney(totals.freightUsd, 'USD'))}) has been considered in light of current market trending prices applicable for Sea Freight. Any increase in freight charge will have to be borne by the client at the time of shipment.
      </div>`
      : '';

  const showInternalWarnings =
    payload.viewerRole === 'admin' ||
    payload.viewerRole === 'bd_manager' ||
    payload.status === 'draft';
  const paymentWarningHtml =
    showInternalWarnings && paymentInfo.isOverrideWarning
      ? `<div class="note-box"><strong>Payment Term Override Notice (Internal):</strong> Policy recommends <b>${totals.grandForeignUsd > 20000 ? 'LC at Sight' : 'Advance TT'}</b> for this order value (${escapeHtml(formatMoney(totals.grandForeignUsd, 'USD'))}), currently set to <b>${escapeHtml(paymentInfo.label)}</b>.</div>`
      : '';

  const tncSections = buildDefaultOfferTnc(
    payload,
    totals.grandForeignUsd,
    showForeign,
    showLocal,
    showInstall,
  );

  const boqBannerTitle =
    variant === 'fire_door'
      ? 'Supply & Installation (Fire Door)'
      : variant === 'fire_curtain'
        ? 'Financial Offer — Fire Curtain System'
        : isSummaryEnabled
          ? 'Bill of Quantities'
          : 'Financial Offer';

  const boqPageHtml = `
    ${headerHtml}
    <div class="doc-banner">${escapeHtml(boqBannerTitle)}</div>
    <table class="meta-grid">
      <tr><td class="meta-label">Ref:</td><td>${escapeHtml(refDisplay)}</td></tr>
      <tr><td class="meta-label">Client:</td><td>${escapeHtml(payload.client.name)}</td></tr>
      <tr><td class="meta-label">Address:</td><td>${escapeHtml(payload.client.address)}</td></tr>
      ${payload.subject ? `<tr><td class="meta-label">Subject:</td><td>${escapeHtml(payload.subject)}</td></tr>` : ''}
      ${showForeign ? `<tr><td class="meta-label">Payment Terms:</td><td>${escapeHtml(paymentInfo.label)}</td></tr>` : ''}
    </table>
    ${boqTableHtml}
    ${!isSummaryEnabled ? wordsBoxes : ''}
    ${freightNoteHtml}
    ${paymentWarningHtml}
  `;

  const tncPageHtml = `
    <div class="page-break"></div>
    ${headerHtml}
    <div class="doc-banner">Terms &amp; Conditions</div>
    ${renderTncSectionsHtml(tncSections)}
    ${renderSignatoryBlock(payload.signatory, payload.includeSignature ?? true, 'Sincerely,')}
  `;

  return wrapHtmlDocument(
    `Financial Offer - ${payload.fullRef}`,
    company,
    `${summaryPageHtml}${boqPageHtml}${tncPageHtml}`,
  );
}
