/**
 * AMOGE Excel Engine — ExcelJS Live-Formula Workbook Builders
 *
 * Implements AMOGE 2026 spreadsheet standards & fixes every legacy `xlsx_gen.py` bug:
 * - Live cross-sheet formulas (`='Bill of Quantities'!F{row}`, `=SUM(...)`, `=Qty*Rate`)
 * - Rich-text `In words:` (`{ font: { bold: true }, text: 'In words: ' }` + `{ font: { bold: false }, text: ... }`)
 * - Uniform A4 portrait `pageSetup` (`fitToWidth: 1`, `fitToHeight: 1` for 1-10 items else `0`)
 * - Top-aligned `TnC` bullets (`vertical: 'top'`)
 * - Left-aligned Description, centered integer `SL`, clean decimal `Qty` format (`#,##0.###`)
 * - Explicit DOHS Banani footer (never Gulshan, never `&D` locale-flipping date code — always `DD-MMM-YYYY`)
 * - Safe column-letter conversion (supports past column Z)
 */

import ExcelJS from 'exceljs';

import {
  type CompanyProfileDto,
  type DocumentExportPayload,
  type LineItemDto,
  type TncSectionDto,
  formatAmogeDate,
  htmlToPlainText,
  normalizeHex,
  resolvePaymentTerm,
  safeNum,
  toWordsBdt,
  DEFAULT_NAFFCO_BANK_DETAILS,
  toWordsUsd,
} from './pdf-templates/shared';
import { buildDefaultOfferTnc, computeOfferTotals } from './pdf-templates/financial-offer';
import { formatConcisePiDescription } from './pdf-templates/proforma-invoice';

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FF374151' } },
  left: { style: 'thin', color: { argb: 'FF374151' } },
  bottom: { style: 'thin', color: { argb: 'FF374151' } },
  right: { style: 'thin', color: { argb: 'FF374151' } },
};

const QTY_NUM_FORMAT = '#,##0.###';
const USD_NUM_FORMAT = '"$"#,##0.00';
const BDT_NUM_FORMAT = '"BDT "#,##0.00';

function toArgb(hex: string | undefined | null, fallback = 'FFEEE576'): string {
  const normalized = normalizeHex(hex, fallback.slice(2));
  return `FF${normalized.replace('#', '')}`;
}

function makeFill(argb: string): ExcelJS.FillPattern {
  return {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb },
  };
}

function buildContiguousSumFormula(colLetter: string, rows: number[]): string {
  if (rows.length === 0) return '0';
  const sorted = [...rows].sort((a, b) => a - b);
  const ranges: string[] = [];
  let start = sorted[0]!;
  let prev = start;
  for (let i = 1; i < sorted.length; i += 1) {
    const curr = sorted[i]!;
    if (curr === prev + 1) {
      prev = curr;
    } else {
      ranges.push(start === prev ? `${colLetter}${start}` : `${colLetter}${start}:${colLetter}${prev}`);
      start = curr;
      prev = curr;
    }
  }
  ranges.push(start === prev ? `${colLetter}${start}` : `${colLetter}${start}:${colLetter}${prev}`);
  return `SUM(${ranges.join(',')})`;
}

function applyA4PageSetup(
  ws: ExcelJS.Worksheet,
  company: CompanyProfileDto,
  issueDate: string | Date,
  itemCount: number,
  printTitlesRow = '1:1',
): void {
  const explicitDate = formatAmogeDate(issueDate);
  ws.pageSetup = {
    paperSize: 9, // A4
    orientation: 'portrait',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: itemCount <= 10 ? 1 : 0,
    horizontalCentered: true,
    printTitlesRow,
    margins: {
      left: 0.4,
      right: 0.4,
      top: 0.55,
      bottom: 0.65,
      header: 0.25,
      footer: 0.3,
    },
  };

  // Explicit DD-MMM-YYYY date (never `&D`) + DOHS Banani corporate office address (never Gulshan)
  ws.headerFooter = {
    oddHeader: `&L${company.legalName}&RDate: ${explicitDate}`,
    oddFooter: `&L${company.addressLine} | ${company.website} | ${company.email} | ${company.footerPhone}&RPage &P of &N`,
  };
}

function styleInWordsCell(
  ws: ExcelJS.Worksheet,
  row: number,
  endCol: number,
  label: string,
  words: string,
  accentSoftArgb: string,
): void {
  ws.mergeCells(row, 1, row, endCol);
  const cell = ws.getCell(row, 1);
  cell.value = {
    richText: [
      { font: { bold: true, size: 10, name: 'Calibri' }, text: `${label}: ` },
      { font: { bold: false, size: 10, name: 'Calibri' }, text: words },
    ],
  };
  cell.fill = makeFill(accentSoftArgb);
  cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
  for (let c = 1; c <= endCol; c += 1) {
    ws.getCell(row, c).border = THIN_BORDER;
  }
  ws.getRow(row).height = 22;
}

function columnLetter(colIndex1Based: number): string {
  let n = colIndex1Based;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

function addTncSheet(
  wb: ExcelJS.Workbook,
  sections: TncSectionDto[],
  payload: DocumentExportPayload,
  accentArgb: string,
): void {
  const ws = wb.addWorksheet('TnC');
  ws.columns = [{ width: 6 }, { width: 72 }, { width: 22 }];

  ws.mergeCells(1, 1, 1, 3);
  const title = ws.getCell(1, 1);
  title.value = 'Terms & Conditions';
  title.font = { bold: true, size: 14, name: 'Calibri' };
  title.fill = makeFill(accentArgb);
  title.alignment = { horizontal: 'center', vertical: 'middle' };
  for (let c = 1; c <= 3; c += 1) ws.getCell(1, c).border = THIN_BORDER;
  ws.getRow(1).height = 26;

  let r = 3;
  for (const sec of sections) {
    ws.mergeCells(r, 1, r, 3);
    const hdr = ws.getCell(r, 1);
    hdr.value = sec.title;
    hdr.font = { bold: true, size: 11, name: 'Calibri' };
    hdr.fill = makeFill(accentArgb);
    hdr.alignment = { horizontal: 'left', vertical: 'middle' };
    for (let c = 1; c <= 3; c += 1) ws.getCell(r, c).border = THIN_BORDER;
    ws.getRow(r).height = 20;
    r += 1;

    for (const bullet of sec.bullets) {
      const bCell = ws.getCell(r, 1);
      bCell.value = '○';
      bCell.alignment = { horizontal: 'center', vertical: 'top' };
      bCell.font = { size: 10, name: 'Calibri' };

      ws.mergeCells(r, 2, r, 3);
      const tCell = ws.getCell(r, 2);
      tCell.value = bullet;
      tCell.alignment = { horizontal: 'left', vertical: 'top', wrapText: true };
      tCell.font = { size: 10, name: 'Calibri' };
      r += 1;
    }

    if (sec.paymentSchedule && sec.paymentSchedule.length > 0) {
      r += 1;
      if (sec.paymentScheduleTitle) {
        ws.mergeCells(r, 1, r, 3);
        const pTitle = ws.getCell(r, 1);
        pTitle.value = sec.paymentScheduleTitle;
        pTitle.font = { bold: true, size: 10.5, name: 'Calibri' };
        pTitle.fill = makeFill(accentArgb);
        pTitle.alignment = { horizontal: 'left', vertical: 'middle' };
        for (let c = 1; c <= 3; c += 1) ws.getCell(r, c).border = THIN_BORDER;
        r += 1;
      }

      const headers = ['SL', 'Description of Stages of Payment', 'Percentage (%)'];
      headers.forEach((h, idx) => {
        const cell = ws.getCell(r, idx + 1);
        cell.value = h;
        cell.font = { bold: true, size: 10, name: 'Calibri' };
        cell.fill = makeFill(accentArgb);
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
        cell.border = THIN_BORDER;
      });
      r += 1;

      for (const ps of sec.paymentSchedule) {
        const c1 = ws.getCell(r, 1);
        c1.value = ps.sl;
        c1.alignment = { horizontal: 'center', vertical: 'top' };
        c1.border = THIN_BORDER;

        const c2 = ws.getCell(r, 2);
        c2.value = ps.description;
        c2.alignment = { horizontal: 'left', vertical: 'top', wrapText: true };
        c2.border = THIN_BORDER;

        const c3 = ws.getCell(r, 3);
        c3.value = ps.percentage;
        c3.alignment = { horizontal: 'center', vertical: 'top' };
        c3.border = THIN_BORDER;
        r += 1;
      }
    }

    if (sec.closingNote) {
      ws.mergeCells(r, 1, r, 3);
      const note = ws.getCell(r, 1);
      note.value = sec.closingNote;
      note.font = { italic: true, size: 9.5, name: 'Calibri' };
      note.alignment = { horizontal: 'left', vertical: 'top', wrapText: true };
      r += 1;
    }

    r += 1;
  }

  r += 1;
  ws.getCell(r, 1).value = 'Sincerely,';
  ws.getCell(r, 1).font = { bold: true, size: 10, name: 'Calibri' };
  r += 1;

  if ((payload.includeSignature ?? true) && payload.signatory.signatureBuffer) {
    const buf = payload.signatory.signatureBuffer;
    const isJpeg = buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8;
    const imgId = wb.addImage({
      buffer: buf as unknown as ExcelJS.Buffer,
      extension: isJpeg ? 'jpeg' : 'png',
    });
    ws.addImage(imgId, {
      tl: { col: 0, row: r - 1 },
      ext: { width: 135, height: 48 },
    });
  }
  r += 4;

  ws.getCell(r, 1).value = payload.signatory.fullName;
  ws.getCell(r, 1).font = { bold: true, size: 10, name: 'Calibri' };
  ws.mergeCells(r, 1, r, 2);
  r += 1;
  ws.getCell(r, 1).value = payload.signatory.designation;
  ws.mergeCells(r, 1, r, 2);
  r += 1;
  ws.getCell(r, 1).value = payload.signatory.companyLabel;
  ws.mergeCells(r, 1, r, 2);

  applyA4PageSetup(ws, payload.company, payload.issueDate, 15);
}

/**
 * 1) Financial Offer XLSX Builder (`Cover-1`, `Summary`, `Bill of Quantities` / `Supply & Installation`, `TnC`)
 */
export async function buildFinancialOfferWorkbook(
  payload: DocumentExportPayload,
): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  wb.creator = payload.company.legalName;
  wb.created = new Date();

  const accentArgb = toArgb(payload.company.accentHex, 'FFEEE576');
  const accentSoftArgb = toArgb(payload.company.secondaryAccentHex, 'FFF2EC98');
  const primaryArgb = toArgb(payload.company.primaryHex, 'FF1B365D');

  const variant = payload.offerVariant ?? 'foreign_usd';
  const vis = payload.visibleColumns ?? {};
  const hasAnyForeign = payload.items.some((it) => Number(it.foreignUnitUsd ?? 0) > 0);
  const hasAnyLocal = payload.items.some((it) => Number(it.localUnitBdt ?? 0) > 0);
  const hasAnyInstall = payload.items.some((it) => Number(it.installUnitBdt ?? 0) > 0);

  const showForeign =
    variant === 'foreign_usd' ||
    variant === 'fire_curtain' ||
    variant === 'dual_currency' ||
    (variant === 'fire_door' && (hasAnyForeign || !hasAnyLocal)) ||
    Boolean(vis.foreignPrice);
  const showLocal =
    variant === 'local_bdt' ||
    (variant === 'dual_currency' && hasAnyLocal) ||
    (variant === 'fire_door' && hasAnyLocal) ||
    Boolean(vis.localSupplyPrice);
  const showInstall =
    (variant === 'dual_currency' && hasAnyInstall) ||
    (variant === 'fire_door' && hasAnyInstall) ||
    Boolean(vis.installationPrice);

  const totals = computeOfferTotals(payload);
  const payment = resolvePaymentTerm(totals.grandForeignUsd, payload.paymentTerm);
  const isFireDoor = variant === 'fire_door';
  const boqSheetName = isFireDoor ? 'Supply & Installation' : 'Bill of Quantities';

  // --- Sheet 1: Cover-1 ---
  const coverWs = wb.addWorksheet('Cover-1');
  coverWs.columns = [{ width: 22 }, { width: 58 }];
  if (payload.company.logoBuffer && payload.company.logoBuffer.byteLength > 0) {
    const logoBuf = payload.company.logoBuffer;
    const isJpeg = logoBuf.length >= 2 && logoBuf[0] === 0xff && logoBuf[1] === 0xd8;
    const logoImgId = wb.addImage({
      buffer: logoBuf as unknown as ExcelJS.Buffer,
      extension: isJpeg ? 'jpeg' : 'png',
    });
    coverWs.addImage(logoImgId, {
      tl: { col: 0.3, row: 0.2 },
      ext: { width: 230, height: 74 },
    });
    coverWs.getRow(1).height = 56;
  }
  coverWs.mergeCells(2, 1, 2, 2);
  const cBrand = coverWs.getCell(2, 1);
  cBrand.value = payload.company.legalName.toUpperCase();
  cBrand.font = { bold: true, size: 20, color: { argb: primaryArgb }, name: 'Calibri' };
  cBrand.alignment = { horizontal: 'center', vertical: 'middle' };

  coverWs.mergeCells(3, 1, 3, 2);
  const cAddr = coverWs.getCell(3, 1);
  cAddr.value = `${payload.company.addressLine} | Phone: ${payload.company.headerPhone}`;
  cAddr.font = { size: 10, color: { argb: 'FF4B5563' }, name: 'Calibri' };
  cAddr.alignment = { horizontal: 'center', vertical: 'middle' };

  coverWs.mergeCells(6, 1, 7, 2);
  const cTitle = coverWs.getCell(6, 1);
  cTitle.value = isFireDoor
    ? 'TECHNICAL & FINANCIAL OFFER\nFIRE DOOR SYSTEM'
    : variant === 'fire_curtain'
      ? 'TECHNICAL & FINANCIAL OFFER\nFIRE CURTAIN SYSTEM'
      : 'FINANCIAL OFFER';
  cTitle.font = { bold: true, size: 18, name: 'Calibri' };
  cTitle.fill = makeFill(accentArgb);
  cTitle.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  for (let r = 6; r <= 7; r += 1) {
    for (let c = 1; c <= 2; c += 1) coverWs.getCell(r, c).border = THIN_BORDER;
  }

  const coverMeta: Array<[string, string]> = [
    ['Reference:', payload.fullRef],
    ['Date:', formatAmogeDate(payload.issueDate)],
    ['Client:', payload.client.name],
    ['Site Address:', payload.client.address],
    ['Project:', payload.projectTitle || payload.client.name],
    ['Prepared By:', `${payload.signatory.fullName} — ${payload.signatory.designation}`],
  ];
  if (showForeign) {
    coverMeta.push(['Payment Terms:', payment.label]);
  }

  let cmr = 10;
  for (const [k, v] of coverMeta) {
    const kCell = coverWs.getCell(cmr, 1);
    const vCell = coverWs.getCell(cmr, 2);
    kCell.value = k;
    kCell.font = { bold: true, size: 11, name: 'Calibri' };
    kCell.fill = makeFill(accentSoftArgb);
    kCell.border = THIN_BORDER;
    vCell.value = v;
    vCell.font = { size: 11, name: 'Calibri' };
    vCell.border = THIN_BORDER;
    vCell.alignment = { wrapText: true, vertical: 'middle' };
    coverWs.getRow(cmr).height = 22;
    cmr += 1;
  }
  applyA4PageSetup(coverWs, payload.company, payload.issueDate, 5);

  // --- Sheet 2: Summary (linked via live cross-sheet formulas to BOQ sheet!) ---
  const sumWs = wb.addWorksheet('Summary');
  sumWs.columns = [{ width: 8 }, { width: 46 }, { width: 22 }, { width: 22 }];

  // --- Sheet 3: Bill of Quantities / Supply & Installation ---
  const boqWs = wb.addWorksheet(boqSheetName);
  const isSingleUsd = showForeign && !showLocal && !showInstall;
  const isSingleBdt = !showForeign && (showLocal || showInstall);
  const is6Col = isSingleUsd || isSingleBdt;

  const totalCols = is6Col
    ? 6
    : 4 + (Number(showForeign) + Number(showLocal) + Number(showInstall)) * 2;

  boqWs.mergeCells(1, 1, 1, totalCols);
  const bTitle = boqWs.getCell(1, 1);
  bTitle.value = boqSheetName;
  bTitle.font = { bold: true, size: 15, name: 'Calibri' };
  bTitle.fill = makeFill(accentArgb);
  bTitle.alignment = { horizontal: 'center', vertical: 'middle' };
  boqWs.getRow(1).height = 26;

  boqWs.getCell(3, 1).value = 'Ref:';
  boqWs.getCell(3, 1).font = { bold: true };
  boqWs.getCell(3, 2).value = payload.fullRef;
  boqWs.getCell(4, 1).value = 'Client:';
  boqWs.getCell(4, 1).font = { bold: true };
  boqWs.getCell(4, 2).value = payload.client.name;
  boqWs.getCell(5, 1).value = 'Date:';
  boqWs.getCell(5, 1).font = { bold: true };
  boqWs.getCell(5, 2).value = formatAmogeDate(payload.issueDate);

  let boqRow = 7;
  let foreignGrandCellRef = '';
  let bdtGrandCellRef = '';

  if (is6Col) {
    const currency: 'USD' | 'BDT' = isSingleUsd ? 'USD' : 'BDT';
    const moneyFmt = isSingleUsd ? USD_NUM_FORMAT : BDT_NUM_FORMAT;
    const headers = ['SL', 'Item Description', 'Unit', 'Qty', `Unit Rate (${currency})`, `Total Amount (${currency})`];

    headers.forEach((h, idx) => {
      const cell = boqWs.getCell(boqRow, idx + 1);
      cell.value = h;
      cell.font = { bold: true, size: 10, name: 'Calibri' };
      cell.fill = makeFill(accentArgb);
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = THIN_BORDER;
    });
    boqWs.getRow(boqRow).height = 24;
    boqRow += 1;

    const itemRows: number[] = [];
    let sl = 1;
    let lastSection: string | null = null;

    for (const item of payload.items) {
      const sec = item.sectionName?.trim() || null;
      if (sec && sec !== lastSection) {
        boqWs.mergeCells(boqRow, 1, boqRow, 6);
        const sCell = boqWs.getCell(boqRow, 1);
        sCell.value = sec;
        sCell.font = { bold: true, size: 10, name: 'Calibri' };
        sCell.fill = makeFill(accentSoftArgb);
        for (let c = 1; c <= 6; c += 1) boqWs.getCell(boqRow, c).border = THIN_BORDER;
        boqRow += 1;
        lastSection = sec;
      }

      const rate = isSingleUsd
        ? safeNum(item.foreignUnitUsd, 0)
        : showLocal
          ? safeNum(item.localUnitBdt, 0)
          : safeNum(item.installUnitBdt, 0);

      boqWs.getCell(boqRow, 1).value = sl;
      boqWs.getCell(boqRow, 1).alignment = { horizontal: 'center', vertical: 'middle' };

      boqWs.getCell(boqRow, 2).value = htmlToPlainText(item.descriptionHtml);
      boqWs.getCell(boqRow, 2).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };

      boqWs.getCell(boqRow, 3).value = item.unit || 'Nos';
      boqWs.getCell(boqRow, 3).alignment = { horizontal: 'center', vertical: 'middle' };

      const qCell = boqWs.getCell(boqRow, 4);
      qCell.value = safeNum(item.qty, 0);
      qCell.alignment = { horizontal: 'right', vertical: 'middle' };
      qCell.numFmt = QTY_NUM_FORMAT;

      const rCell = boqWs.getCell(boqRow, 5);
      rCell.value = rate;
      rCell.alignment = { horizontal: 'right', vertical: 'middle' };
      rCell.numFmt = moneyFmt;

      const tCell = boqWs.getCell(boqRow, 6);
      tCell.value = { formula: `=D${boqRow}*E${boqRow}` };
      tCell.alignment = { horizontal: 'right', vertical: 'middle' };
      tCell.numFmt = moneyFmt;

      for (let c = 1; c <= 6; c += 1) boqWs.getCell(boqRow, c).border = THIN_BORDER;
      itemRows.push(boqRow);
      sl += 1;
      boqRow += 1;
    }

    const subtotalFormula = buildContiguousSumFormula('F', itemRows);

    const subtotalRow = boqRow;
    boqWs.mergeCells(subtotalRow, 1, subtotalRow, 5);
    boqWs.getCell(subtotalRow, 1).value = isSingleUsd && totals.freightUsd > 0 ? 'Subtotal, Ex-Works:' : 'Sub Total:';
    boqWs.getCell(subtotalRow, 1).font = { bold: true };
    boqWs.getCell(subtotalRow, 1).alignment = { horizontal: 'right', vertical: 'middle' };
    boqWs.getCell(subtotalRow, 6).value = { formula: `=${subtotalFormula}` };
    boqWs.getCell(subtotalRow, 6).font = { bold: true };
    boqWs.getCell(subtotalRow, 6).numFmt = moneyFmt;
    boqWs.getCell(subtotalRow, 6).alignment = { horizontal: 'right', vertical: 'middle' };
    for (let c = 1; c <= 6; c += 1) boqWs.getCell(subtotalRow, c).border = THIN_BORDER;
    boqRow += 1;

    const addExtraRow = (label: string, amount: number, isNeg = false): number => {
      boqWs.mergeCells(boqRow, 1, boqRow, 5);
      boqWs.getCell(boqRow, 1).value = label;
      boqWs.getCell(boqRow, 1).alignment = { horizontal: 'right', vertical: 'middle' };
      if (isNeg) boqWs.getCell(boqRow, 1).font = { bold: true, color: { argb: 'FFB91C1C' } };
      boqWs.getCell(boqRow, 6).value = isNeg ? -Math.abs(amount) : amount;
      boqWs.getCell(boqRow, 6).numFmt = moneyFmt;
      boqWs.getCell(boqRow, 6).alignment = { horizontal: 'right', vertical: 'middle' };
      if (isNeg) boqWs.getCell(boqRow, 6).font = { bold: true, color: { argb: 'FFB91C1C' } };
      for (let c = 1; c <= 6; c += 1) boqWs.getCell(boqRow, c).border = THIN_BORDER;
      const r = boqRow;
      boqRow += 1;
      return r;
    };

    const sumRefs: string[] = [`F${subtotalRow}`];
    if (isSingleUsd && totals.freightUsd > 0) sumRefs.push(`F${addExtraRow('Sea Freight:', totals.freightUsd)}`);
    if (isSingleBdt && totals.deliveryBdt > 0) sumRefs.push(`F${addExtraRow('Delivery Charge:', totals.deliveryBdt)}`);
    if (isSingleBdt && totals.vatBdt > 0) sumRefs.push(`F${addExtraRow('VAT:', totals.vatBdt)}`);
    if (isSingleBdt && totals.aitBdt > 0) sumRefs.push(`F${addExtraRow('AIT:', totals.aitBdt)}`);
    const disc = isSingleUsd ? totals.discountForeignUsd : totals.discountLocalBdt + totals.discountInstallBdt;
    if (disc > 0) sumRefs.push(`F${addExtraRow('Discount:', disc, true)}`);

    const grandRow = boqRow;
    boqWs.mergeCells(grandRow, 1, grandRow, 5);
    boqWs.getCell(grandRow, 1).value = isSingleUsd
      ? totals.freightUsd > 0
        ? 'Grand Total, CFR Chattogram (USD):'
        : 'Grand Total, Ex-Works (USD):'
      : 'Grand Total (BDT):';
    boqWs.getCell(grandRow, 1).font = { bold: true, size: 11 };
    boqWs.getCell(grandRow, 1).alignment = { horizontal: 'right', vertical: 'middle' };
    boqWs.getCell(grandRow, 6).value = { formula: `=${sumRefs.join('+')}` };
    boqWs.getCell(grandRow, 6).font = { bold: true, size: 11 };
    boqWs.getCell(grandRow, 6).numFmt = moneyFmt;
    boqWs.getCell(grandRow, 6).alignment = { horizontal: 'right', vertical: 'middle' };
    for (let c = 1; c <= 6; c += 1) {
      boqWs.getCell(grandRow, c).fill = makeFill(accentArgb);
      boqWs.getCell(grandRow, c).border = THIN_BORDER;
    }
    boqRow += 2;

    if (isSingleUsd) {
      foreignGrandCellRef = `'${boqSheetName}'!F${grandRow}`;
      styleInWordsCell(boqWs, boqRow, 6, 'In words', toWordsUsd(totals.grandForeignUsd), accentSoftArgb);
    } else {
      bdtGrandCellRef = `'${boqSheetName}'!F${grandRow}`;
      styleInWordsCell(boqWs, boqRow, 6, 'In words', toWordsBdt(totals.grandCombinedBdt, true), accentSoftArgb);
    }

    boqWs.columns = [
      { width: 6 },
      { width: 52 },
      { width: 10 },
      { width: 10 },
      { width: 16 },
      { width: 18 },
    ];
  } else {
    // Dual / multi-currency BOQ sheet
    const priceGroups: Array<{
      id: 'foreign' | 'local' | 'install';
      title: string;
      currency: 'USD' | 'BDT';
      fmt: string;
      rateFn: (it: LineItemDto) => number;
    }> = [];
    if (showForeign) priceGroups.push({ id: 'foreign', title: 'FOREIGN PRICE (USD)', currency: 'USD', fmt: USD_NUM_FORMAT, rateFn: (it) => safeNum(it.foreignUnitUsd, 0) });
    if (showLocal) priceGroups.push({ id: 'local', title: 'LOCAL SUPPLY (BDT)', currency: 'BDT', fmt: BDT_NUM_FORMAT, rateFn: (it) => safeNum(it.localUnitBdt, 0) });
    if (showInstall) priceGroups.push({ id: 'install', title: 'INSTALLATION (BDT)', currency: 'BDT', fmt: BDT_NUM_FORMAT, rateFn: (it) => safeNum(it.installUnitBdt, 0) });

    ['SL', 'Item Description', 'Unit', 'Qty'].forEach((h, idx) => {
      boqWs.mergeCells(boqRow, idx + 1, boqRow + 1, idx + 1);
      const cell = boqWs.getCell(boqRow, idx + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.fill = makeFill(accentArgb);
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = THIN_BORDER;
      boqWs.getCell(boqRow + 1, idx + 1).border = THIN_BORDER;
    });

    let cCursor = 5;
    for (const grp of priceGroups) {
      boqWs.mergeCells(boqRow, cCursor, boqRow, cCursor + 1);
      const mCell = boqWs.getCell(boqRow, cCursor);
      mCell.value = grp.title;
      mCell.font = { bold: true };
      mCell.fill = makeFill(accentArgb);
      mCell.alignment = { horizontal: 'center', vertical: 'middle' };
      boqWs.getCell(boqRow, cCursor).border = THIN_BORDER;
      boqWs.getCell(boqRow, cCursor + 1).border = THIN_BORDER;

      const rHdr = boqWs.getCell(boqRow + 1, cCursor);
      rHdr.value = `Rate (${grp.currency})`;
      rHdr.font = { bold: true };
      rHdr.fill = makeFill(accentArgb);
      rHdr.alignment = { horizontal: 'center', vertical: 'middle' };
      rHdr.border = THIN_BORDER;

      const tHdr = boqWs.getCell(boqRow + 1, cCursor + 1);
      tHdr.value = `Total (${grp.currency})`;
      tHdr.font = { bold: true };
      tHdr.fill = makeFill(accentArgb);
      tHdr.alignment = { horizontal: 'center', vertical: 'middle' };
      tHdr.border = THIN_BORDER;
      cCursor += 2;
    }
    boqRow += 2;

    const itemRows: number[] = [];
    let sl = 1;
    let lastSection: string | null = null;
    for (const item of payload.items) {
      const sec = item.sectionName?.trim() || null;
      if (sec && sec !== lastSection) {
        boqWs.mergeCells(boqRow, 1, boqRow, totalCols);
        const sCell = boqWs.getCell(boqRow, 1);
        sCell.value = sec;
        sCell.font = { bold: true, size: 10, name: 'Calibri' };
        sCell.fill = makeFill(accentSoftArgb);
        for (let c = 1; c <= totalCols; c += 1) boqWs.getCell(boqRow, c).border = THIN_BORDER;
        boqRow += 1;
        lastSection = sec;
      }

      boqWs.getCell(boqRow, 1).value = sl++;
      boqWs.getCell(boqRow, 1).alignment = { horizontal: 'center', vertical: 'middle' };
      boqWs.getCell(boqRow, 2).value = htmlToPlainText(item.descriptionHtml);
      boqWs.getCell(boqRow, 2).alignment = { horizontal: 'left', vertical: 'top', wrapText: true };
      boqWs.getCell(boqRow, 3).value = item.unit || 'Pcs';
      boqWs.getCell(boqRow, 3).alignment = { horizontal: 'center', vertical: 'middle' };
      const qCell = boqWs.getCell(boqRow, 4);
      qCell.value = safeNum(item.qty, 0);
      qCell.alignment = { horizontal: 'center', vertical: 'middle' };
      qCell.numFmt = QTY_NUM_FORMAT;

      let col = 5;
      for (const grp of priceGroups) {
        const rateCol = columnLetter(col);
        const rCell = boqWs.getCell(boqRow, col);
        rCell.value = grp.rateFn(item);
        rCell.numFmt = grp.fmt;
        rCell.alignment = { horizontal: 'right', vertical: 'middle' };

        const tCell = boqWs.getCell(boqRow, col + 1);
        tCell.value = { formula: `=D${boqRow}*${rateCol}${boqRow}` };
        tCell.numFmt = grp.fmt;
        tCell.alignment = { horizontal: 'right', vertical: 'middle' };
        col += 2;
      }
      for (let c = 1; c <= totalCols; c += 1) boqWs.getCell(boqRow, c).border = THIN_BORDER;
      itemRows.push(boqRow);
      boqRow += 1;
    }

    // Track column index for each price group total column
    const groupTotalCol = new Map<'foreign' | 'local' | 'install', number>();
    let gCol = 5;
    for (const grp of priceGroups) {
      groupTotalCol.set(grp.id, gCol + 1);
      gCol += 2;
    }

    // Sub Total row (contiguous SUM ranges across sections)
    const subRow = boqRow;
    boqWs.mergeCells(subRow, 1, subRow, 4);
    boqWs.getCell(subRow, 1).value = 'Sub Total:';
    boqWs.getCell(subRow, 1).font = { bold: true };
    boqWs.getCell(subRow, 1).alignment = { horizontal: 'right', vertical: 'middle' };
    for (let c = 1; c <= totalCols; c += 1) boqWs.getCell(subRow, c).border = THIN_BORDER;

    const groupSumTerms = new Map<'foreign' | 'local' | 'install', string[]>();
    for (const grp of priceGroups) {
      const tCol = groupTotalCol.get(grp.id)!;
      const tLet = columnLetter(tCol);
      const cell = boqWs.getCell(subRow, tCol);
      cell.value = { formula: `=${buildContiguousSumFormula(tLet, itemRows)}` };
      cell.font = { bold: true };
      cell.numFmt = grp.fmt;
      cell.alignment = { horizontal: 'right', vertical: 'middle' };
      groupSumTerms.set(grp.id, [`${tLet}${subRow}`]);
    }
    boqRow += 1;

    const addMultiExtraRow = (
      label: string,
      values: Partial<Record<'foreign' | 'local' | 'install', number>>,
      isNeg = false,
    ) => {
      boqWs.mergeCells(boqRow, 1, boqRow, 4);
      boqWs.getCell(boqRow, 1).value = label;
      boqWs.getCell(boqRow, 1).alignment = { horizontal: 'right', vertical: 'middle' };
      if (isNeg) boqWs.getCell(boqRow, 1).font = { bold: true, color: { argb: 'FFB91C1C' } };
      for (let c = 1; c <= totalCols; c += 1) boqWs.getCell(boqRow, c).border = THIN_BORDER;
      for (const grp of priceGroups) {
        const val = values[grp.id];
        if (val !== undefined && val !== 0) {
          const tCol = groupTotalCol.get(grp.id)!;
          const tLet = columnLetter(tCol);
          const cell = boqWs.getCell(boqRow, tCol);
          cell.value = isNeg ? -Math.abs(val) : val;
          cell.numFmt = grp.fmt;
          cell.alignment = { horizontal: 'right', vertical: 'middle' };
          if (isNeg) cell.font = { bold: true, color: { argb: 'FFB91C1C' } };
          groupSumTerms.get(grp.id)!.push(`${tLet}${boqRow}`);
        }
      }
      boqRow += 1;
    };

    const primaryBdtGroup: 'local' | 'install' | null = showLocal ? 'local' : showInstall ? 'install' : null;
    if (showForeign && totals.freightUsd > 0) {
      addMultiExtraRow('Sea Freight:', { foreign: totals.freightUsd });
    }
    if (primaryBdtGroup && totals.deliveryBdt > 0) {
      addMultiExtraRow('Delivery Charge:', { [primaryBdtGroup]: totals.deliveryBdt });
    }
    if (primaryBdtGroup && totals.vatBdt > 0) {
      addMultiExtraRow('VAT:', { [primaryBdtGroup]: totals.vatBdt });
    }
    if (primaryBdtGroup && totals.aitBdt > 0) {
      addMultiExtraRow('AIT:', { [primaryBdtGroup]: totals.aitBdt });
    }
    if (
      (showForeign && totals.discountForeignUsd > 0) ||
      (showLocal && totals.discountLocalBdt > 0) ||
      (showInstall && totals.discountInstallBdt > 0)
    ) {
      addMultiExtraRow(
        'Discount:',
        {
          ...(showForeign && totals.discountForeignUsd > 0 ? { foreign: totals.discountForeignUsd } : {}),
          ...(showLocal && totals.discountLocalBdt > 0 ? { local: totals.discountLocalBdt } : {}),
          ...(showInstall && totals.discountInstallBdt > 0 ? { install: totals.discountInstallBdt } : {}),
        },
        true,
      );
    }

    // Grand Total row
    const grandRow = boqRow;
    boqWs.mergeCells(grandRow, 1, grandRow, 4);
    boqWs.getCell(grandRow, 1).value = 'Grand Total:';
    boqWs.getCell(grandRow, 1).font = { bold: true, size: 11 };
    boqWs.getCell(grandRow, 1).alignment = { horizontal: 'right', vertical: 'middle' };
    for (let c = 1; c <= totalCols; c += 1) {
      boqWs.getCell(grandRow, c).fill = makeFill(accentArgb);
      boqWs.getCell(grandRow, c).border = THIN_BORDER;
    }

    const bdtTotalRefs: string[] = [];
    for (const grp of priceGroups) {
      const tCol = groupTotalCol.get(grp.id)!;
      const totalLetter = columnLetter(tCol);
      const cell = boqWs.getCell(grandRow, tCol);
      const terms = groupSumTerms.get(grp.id) ?? [];
      cell.value = { formula: terms.length > 0 ? `=${terms.join('+')}` : '=0' };
      cell.font = { bold: true, size: 11 };
      cell.numFmt = grp.fmt;
      cell.alignment = { horizontal: 'right', vertical: 'middle' };
      if (grp.id === 'foreign') {
        foreignGrandCellRef = `'${boqSheetName}'!${totalLetter}${grandRow}`;
      } else {
        bdtTotalRefs.push(`'${boqSheetName}'!${totalLetter}${grandRow}`);
      }
    }
    if (bdtTotalRefs.length > 0) {
      bdtGrandCellRef = bdtTotalRefs.join('+');
    }
    boqRow += 1;

    // Optional FX conversion & Customs Duty rows
    const fxRateVal = safeNum(payload.financials?.fxRate, 0);
    if (showForeign && payload.financials?.useTotalInBdt && fxRateVal > 0 && totals.totalInBdt > 0) {
      const fCol = groupTotalCol.get('foreign')!;
      const fLet = columnLetter(fCol);
      boqWs.mergeCells(boqRow, 1, boqRow, 4);
      boqWs.getCell(boqRow, 1).value = `Foreign Part Equivalent in BDT (@ ${fxRateVal.toFixed(2)} BDT/USD):`;
      boqWs.getCell(boqRow, 1).font = { bold: true };
      boqWs.getCell(boqRow, 1).alignment = { horizontal: 'right', vertical: 'middle' };
      const fxCell = boqWs.getCell(boqRow, fCol);
      fxCell.value = { formula: `=${fLet}${grandRow}*${fxRateVal}` };
      fxCell.numFmt = BDT_NUM_FORMAT;
      fxCell.font = { bold: true };
      fxCell.alignment = { horizontal: 'right', vertical: 'middle' };
      for (let c = 1; c <= totalCols; c += 1) boqWs.getCell(boqRow, c).border = THIN_BORDER;
      boqRow += 1;

      if (payload.financials.useCustomsDuty && totals.customsDutyBdt > 0) {
        const dutyPct = safeNum(payload.financials.customsDutyPct, 35);
        boqWs.mergeCells(boqRow, 1, boqRow, 4);
        boqWs.getCell(boqRow, 1).value = `Estimated Customs Duty & Port Charges (${dutyPct}%):`;
        boqWs.getCell(boqRow, 1).alignment = { horizontal: 'right', vertical: 'middle' };
        const dCell = boqWs.getCell(boqRow, fCol);
        dCell.value = { formula: `=${fLet}${boqRow - 1}*${(dutyPct / 100).toFixed(4)}` };
        dCell.numFmt = BDT_NUM_FORMAT;
        dCell.alignment = { horizontal: 'right', vertical: 'middle' };
        for (let c = 1; c <= totalCols; c += 1) boqWs.getCell(boqRow, c).border = THIN_BORDER;
        boqRow += 1;
      }
    }

    boqRow += 1;
    if (showForeign && totals.grandForeignUsd > 0) {
      styleInWordsCell(boqWs, boqRow, totalCols, 'In words (Foreign Part)', toWordsUsd(totals.grandForeignUsd), accentSoftArgb);
      boqRow += 1;
    }
    if ((showLocal || showInstall) && totals.grandCombinedBdt > 0) {
      styleInWordsCell(boqWs, boqRow, totalCols, 'In words (Local Part)', toWordsBdt(totals.grandCombinedBdt, true), accentSoftArgb);
    }

    boqWs.getColumn(1).width = 6;
    boqWs.getColumn(2).width = 48;
    boqWs.getColumn(3).width = 9;
    boqWs.getColumn(4).width = 9;
    for (let c = 5; c <= totalCols; c += 1) {
      boqWs.getColumn(c).width = 16;
    }
  }

  applyA4PageSetup(boqWs, payload.company, payload.issueDate, payload.items.length, (isSingleUsd || isSingleBdt) ? '4:4' : '4:5');

  // --- Populate Summary sheet using LIVE cross-sheet formulas ---
  sumWs.mergeCells(1, 1, 1, 4);
  const sBanner = sumWs.getCell(1, 1);
  sBanner.value = 'PRICE SUMMARY';
  sBanner.font = { bold: true, size: 14, name: 'Calibri' };
  sBanner.fill = makeFill(accentArgb);
  sBanner.alignment = { horizontal: 'center', vertical: 'middle' };
  for (let c = 1; c <= 4; c += 1) sumWs.getCell(1, c).border = THIN_BORDER;
  sumWs.getRow(1).height = 26;

  sumWs.getCell(3, 1).value = 'Ref:';
  sumWs.getCell(3, 1).font = { bold: true };
  sumWs.getCell(3, 2).value = payload.fullRef;
  sumWs.getCell(4, 1).value = 'Client:';
  sumWs.getCell(4, 1).font = { bold: true };
  sumWs.getCell(4, 2).value = payload.client.name;
  sumWs.getCell(5, 1).value = 'Date:';
  sumWs.getCell(5, 1).font = { bold: true };
  sumWs.getCell(5, 2).value = formatAmogeDate(payload.issueDate);

  ['SL', 'Scope of Works', 'Foreign Part (USD)', 'Local Part (BDT)'].forEach((h, idx) => {
    const cell = sumWs.getCell(7, idx + 1);
    cell.value = h;
    cell.font = { bold: true };
    cell.fill = makeFill(accentArgb);
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = THIN_BORDER;
  });

  sumWs.getCell(8, 1).value = 'A';
  sumWs.getCell(8, 1).alignment = { horizontal: 'center', vertical: 'middle' };
  sumWs.getCell(8, 2).value = payload.projectTitle || boqSheetName;
  sumWs.getCell(8, 2).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };

  if (foreignGrandCellRef) {
    sumWs.getCell(8, 3).value = { formula: `=${foreignGrandCellRef}` };
    sumWs.getCell(8, 3).numFmt = USD_NUM_FORMAT;
    sumWs.getCell(8, 3).alignment = { horizontal: 'right', vertical: 'middle' };
  } else {
    sumWs.getCell(8, 3).value = '-';
    sumWs.getCell(8, 3).alignment = { horizontal: 'center', vertical: 'middle' };
  }

  if (bdtGrandCellRef) {
    sumWs.getCell(8, 4).value = { formula: `=${bdtGrandCellRef}` };
    sumWs.getCell(8, 4).numFmt = BDT_NUM_FORMAT;
    sumWs.getCell(8, 4).alignment = { horizontal: 'right', vertical: 'middle' };
  } else {
    sumWs.getCell(8, 4).value = '-';
    sumWs.getCell(8, 4).alignment = { horizontal: 'center', vertical: 'middle' };
  }
  for (let c = 1; c <= 4; c += 1) sumWs.getCell(8, c).border = THIN_BORDER;

  let sr = 10;
  if (showForeign && totals.grandForeignUsd > 0) {
    styleInWordsCell(sumWs, sr, 4, 'In words (Foreign Part)', toWordsUsd(totals.grandForeignUsd), accentSoftArgb);
    sr += 1;
  }
  if ((showLocal || showInstall) && totals.grandCombinedBdt > 0) {
    styleInWordsCell(sumWs, sr, 4, 'In words (Local Part)', toWordsBdt(totals.grandCombinedBdt, true), accentSoftArgb);
  }
  applyA4PageSetup(sumWs, payload.company, payload.issueDate, 5);

  // --- Sheet 4: TnC ---
  const tncSections = buildDefaultOfferTnc(
    payload,
    totals.grandForeignUsd,
    showForeign,
    showLocal,
    showInstall,
  );
  addTncSheet(wb, tncSections, payload, accentArgb);

  return wb;
}

/**
 * 2) Proforma Invoice XLSX Builder (`H.S. Code` immediately right of `Description`, `UAE / UK / USA`, Net Weight)
 */
export async function buildProformaInvoiceWorkbook(
  payload: DocumentExportPayload,
): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Proforma Invoice');
  const accentArgb = toArgb(payload.company.accentHex, 'FFEEE576');
  const accentSoftArgb = toArgb(payload.company.secondaryAccentHex, 'FFF2EC98');

  const showNetWeight =
    Boolean(payload.visibleColumns?.netWeightKg) ||
    payload.items.some((i) => safeNum(i.netWeightKg, 0) > 0);
  const totalCols = showNetWeight ? 8 : 7;

  ws.mergeCells(1, 1, 1, totalCols);
  ws.getCell(1, 1).value = 'PROFORMA INVOICE';
  ws.getCell(1, 1).font = { bold: true, size: 15 };
  ws.getCell(1, 1).fill = makeFill(accentArgb);
  ws.getCell(1, 1).alignment = { horizontal: 'center', vertical: 'middle' };

  const originLabel = payload.countryOfOrigin || 'UAE / UK / USA';
  ws.getCell(3, 1).value = 'PI No:';
  ws.getCell(3, 1).font = { bold: true };
  ws.getCell(3, 2).value = payload.fullRef;
  ws.getCell(4, 1).value = 'Buyer:';
  ws.getCell(4, 1).font = { bold: true };
  ws.getCell(4, 2).value = payload.client.name;
  ws.getCell(5, 1).value = 'Origin:';
  ws.getCell(5, 1).font = { bold: true };
  ws.getCell(5, 2).value = `Country of Origin: ${originLabel}`;
  ws.getCell(6, 1).value = 'Date:';
  ws.getCell(6, 1).font = { bold: true };
  ws.getCell(6, 2).value = formatAmogeDate(payload.issueDate);

  const headers = [
    'SL',
    'Description',
    'H.S. Code',
    'Unit',
    'Qty',
    ...(showNetWeight ? ['Net Wt (KG)'] : []),
    'Unit Price (USD)',
    'Total Amount (USD)',
  ];
  const hdrRow = 8;
  headers.forEach((h, idx) => {
    const cell = ws.getCell(hdrRow, idx + 1);
    cell.value = h;
    cell.font = { bold: true };
    cell.fill = makeFill(accentArgb);
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = THIN_BORDER;
  });

  let r = hdrRow + 1;
  const startRow = r;
  let totalUsd = 0;

  payload.items.forEach((item, idx) => {
    const qty = safeNum(item.qty, 0);
    const rate = safeNum(item.foreignUnitUsd, 0);
    totalUsd += qty * rate;

    ws.getCell(r, 1).value = idx + 1;
    ws.getCell(r, 1).alignment = { horizontal: 'center', vertical: 'middle' };

    ws.getCell(r, 2).value = formatConcisePiDescription(item, 'UAE');
    ws.getCell(r, 2).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };

    ws.getCell(r, 3).value = item.hsCode || '-';
    ws.getCell(r, 3).alignment = { horizontal: 'center', vertical: 'middle' };

    ws.getCell(r, 4).value = item.unit || 'Nos';
    ws.getCell(r, 4).alignment = { horizontal: 'center', vertical: 'middle' };

    const qCell = ws.getCell(r, 5);
    qCell.value = qty;
    qCell.numFmt = QTY_NUM_FORMAT;
    qCell.alignment = { horizontal: 'right', vertical: 'middle' };

    let priceCol = 6;
    if (showNetWeight) {
      const wCell = ws.getCell(r, priceCol);
      wCell.value = safeNum(item.netWeightKg, 0);
      wCell.numFmt = '#,##0.00';
      wCell.alignment = { horizontal: 'right', vertical: 'middle' };
      priceCol += 1;
    }

    const rCell = ws.getCell(r, priceCol);
    rCell.value = rate;
    rCell.numFmt = USD_NUM_FORMAT;
    rCell.alignment = { horizontal: 'right', vertical: 'middle' };

    const tCell = ws.getCell(r, priceCol + 1);
    tCell.value = { formula: `=E${r}*${columnLetter(priceCol)}${r}` };
    tCell.numFmt = USD_NUM_FORMAT;
    tCell.alignment = { horizontal: 'right', vertical: 'middle' };

    for (let c = 1; c <= totalCols; c += 1) ws.getCell(r, c).border = THIN_BORDER;
    r += 1;
  });

  const endRow = r - 1;
  const totalColLetter = columnLetter(totalCols);
  const freightUsd = payload.financials?.useFreight
    ? safeNum(payload.financials.freightForeignUsd, 0)
    : 0;
  const grandTotalUsd = totalUsd + freightUsd;
  const totalWeightKg = payload.items.reduce(
    (sum, item) => sum + safeNum(item.qty, 0) * safeNum(item.netWeightKg, 0),
    0,
  );
  const incoterm = payload.incoterm || (freightUsd > 0 ? 'CFR Chattogram' : 'Ex-Works');
  const portShipment = payload.portOfShipment?.replace(/Jabel\s+Ali/i, 'Jebel Ali') || 'Jebel Ali, Dubai, UAE';
  const portDelivery = payload.portOfDelivery || 'Chattogram Sea Port, Bangladesh';
  const paymentInfo = resolvePaymentTerm(grandTotalUsd, payload.paymentTerm);
  const bank = payload.bankDetails ?? DEFAULT_NAFFCO_BANK_DETAILS;

  // Subtotal row when freight applies
  const subRow = r;
  if (freightUsd > 0) {
    ws.mergeCells(subRow, 1, subRow, totalCols - 1);
    ws.getCell(subRow, 1).value = 'Sub Total, Ex-Works (USD):';
    ws.getCell(subRow, 1).font = { bold: true };
    ws.getCell(subRow, 1).alignment = { horizontal: 'right', vertical: 'middle' };
    ws.getCell(subRow, totalCols).value = {
      formula: endRow >= startRow ? `=SUM(${totalColLetter}${startRow}:${totalColLetter}${endRow})` : '=0',
    };
    ws.getCell(subRow, totalCols).font = { bold: true };
    ws.getCell(subRow, totalCols).numFmt = USD_NUM_FORMAT;
    ws.getCell(subRow, totalCols).alignment = { horizontal: 'right', vertical: 'middle' };
    for (let c = 1; c <= totalCols; c += 1) ws.getCell(subRow, c).border = THIN_BORDER;
    r += 1;

    ws.mergeCells(r, 1, r, totalCols - 1);
    ws.getCell(r, 1).value = 'Sea Freight (USD):';
    ws.getCell(r, 1).alignment = { horizontal: 'right', vertical: 'middle' };
    ws.getCell(r, totalCols).value = freightUsd;
    ws.getCell(r, totalCols).numFmt = USD_NUM_FORMAT;
    ws.getCell(r, totalCols).alignment = { horizontal: 'right', vertical: 'middle' };
    for (let c = 1; c <= totalCols; c += 1) ws.getCell(r, c).border = THIN_BORDER;
    r += 1;
  }

  // Grand Total row
  ws.mergeCells(r, 1, r, totalCols - 1);
  ws.getCell(r, 1).value = freightUsd > 0 ? `Grand Total, ${incoterm} (USD):` : `Grand Total, ${incoterm} (USD):`;
  ws.getCell(r, 1).font = { bold: true, size: 11 };
  ws.getCell(r, 1).alignment = { horizontal: 'right', vertical: 'middle' };
  ws.getCell(r, totalCols).value = {
    formula:
      freightUsd > 0
        ? `=${totalColLetter}${subRow}+${totalColLetter}${subRow + 1}`
        : endRow >= startRow
          ? `=SUM(${totalColLetter}${startRow}:${totalColLetter}${endRow})`
          : '=0',
  };
  ws.getCell(r, totalCols).font = { bold: true, size: 11 };
  ws.getCell(r, totalCols).numFmt = USD_NUM_FORMAT;
  ws.getCell(r, totalCols).alignment = { horizontal: 'right', vertical: 'middle' };
  for (let c = 1; c <= totalCols; c += 1) {
    ws.getCell(r, c).fill = makeFill(accentArgb);
    ws.getCell(r, c).border = THIN_BORDER;
  }

  r += 2;
  styleInWordsCell(ws, r, totalCols, 'In words', toWordsUsd(grandTotalUsd), accentSoftArgb);
  r += 2;

  // Shipping & Commercial Terms
  const piMeta: Array<[string, string]> = [
    ['Incoterms:', incoterm],
    ['Port of Shipment:', portShipment],
    ['Port of Delivery:', portDelivery],
    ['Payment Terms:', paymentInfo.label],
    ...(showNetWeight && totalWeightKg > 0 ? [['Total Net Weight:', `${totalWeightKg.toFixed(2)} KG`] as [string, string]] : []),
  ];
  for (const [label, val] of piMeta) {
    ws.getCell(r, 1).value = label;
    ws.getCell(r, 1).font = { bold: true };
    ws.mergeCells(r, 2, r, totalCols);
    ws.getCell(r, 2).value = val;
    r += 1;
  }

  r += 1;
  ws.mergeCells(r, 1, r, totalCols);
  ws.getCell(r, 1).value = 'BENEFICIARY BANK DETAILS';
  ws.getCell(r, 1).font = { bold: true };
  ws.getCell(r, 1).fill = makeFill(accentSoftArgb);
  for (let c = 1; c <= totalCols; c += 1) ws.getCell(r, c).border = THIN_BORDER;
  r += 1;

  const bankLines: Array<[string, string]> = [
    ['Beneficiary Name:', bank.accountName],
    ['Bank Name:', bank.branch ? `${bank.bankName}, ${bank.branch}` : bank.bankName],
    ['Account Number:', bank.accountNumber],
    ...(bank.iban ? [['IBAN:', bank.iban] as [string, string]] : []),
    ...(bank.swiftCode ? [['SWIFT Code:', bank.swiftCode] as [string, string]] : []),
    ...(bank.advisingBank ? [['Advising Bank:', bank.advisingBank] as [string, string]] : []),
  ];
  for (const [label, val] of bankLines) {
    ws.getCell(r, 1).value = label;
    ws.getCell(r, 1).font = { bold: true };
    ws.mergeCells(r, 2, r, totalCols);
    ws.getCell(r, 2).value = val;
    for (let c = 1; c <= totalCols; c += 1) ws.getCell(r, c).border = THIN_BORDER;
    r += 1;
  }

  // Authorized Signatory block
  r += 2;
  ws.mergeCells(r, 1, r, totalCols);
  ws.getCell(r, 1).value = `Authorized Signatory: ${payload.signatory.fullName} — ${payload.signatory.designation}, ${payload.signatory.companyLabel}`;
  ws.getCell(r, 1).font = { bold: true };

  ws.columns = [
    { width: 6 },
    { width: 48 },
    { width: 15 },
    { width: 9 },
    { width: 9 },
    ...(showNetWeight ? [{ width: 13 }] : []),
    { width: 16 },
    { width: 18 },
  ];
  applyA4PageSetup(ws, payload.company, payload.issueDate, payload.items.length, '8:8');
  return wb;
}

/**
 * 3) Supplier / Local PO XLSX Builder (integer `SL`, clean decimal `Qty`, aligned Grand Total row)
 */
export async function buildPurchaseOrderWorkbook(
  payload: DocumentExportPayload,
): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Purchase Order');
  const accentArgb = toArgb(payload.company.accentHex, 'FFEEE576');
  const accentSoftArgb = toArgb(payload.company.secondaryAccentHex, 'FFF2EC98');

  const isUsd =
    payload.items.some((i) => safeNum(i.poUnitUsd, 0) > 0 || safeNum(i.foreignUnitUsd, 0) > 0) &&
    !payload.items.some((i) => safeNum(i.localUnitBdt, 0) > 0);
  const currency: 'USD' | 'BDT' = isUsd ? 'USD' : 'BDT';
  const moneyFmt = isUsd ? USD_NUM_FORMAT : BDT_NUM_FORMAT;

  ws.mergeCells(1, 1, 1, 6);
  ws.getCell(1, 1).value = 'PURCHASE ORDER';
  ws.getCell(1, 1).font = { bold: true, size: 15 };
  ws.getCell(1, 1).fill = makeFill(accentArgb);
  ws.getCell(1, 1).alignment = { horizontal: 'center', vertical: 'middle' };

  const supplier = payload.supplier ?? payload.client;
  ws.getCell(3, 1).value = 'PO Ref:';
  ws.getCell(3, 1).font = { bold: true };
  ws.getCell(3, 2).value = payload.fullRef;
  ws.getCell(4, 1).value = 'Supplier:';
  ws.getCell(4, 1).font = { bold: true };
  ws.getCell(4, 2).value = supplier.name;
  ws.getCell(5, 1).value = 'For Client:';
  ws.getCell(5, 1).font = { bold: true };
  ws.getCell(5, 2).value = payload.client.name;
  ws.getCell(6, 1).value = 'Date:';
  ws.getCell(6, 1).font = { bold: true };
  ws.getCell(6, 2).value = formatAmogeDate(payload.issueDate);

  const headers = ['SL', 'Item Description', 'Unit', 'Qty', `Unit Rate (${currency})`, `Total (${currency})`];
  headers.forEach((h, idx) => {
    const cell = ws.getCell(8, idx + 1);
    cell.value = h;
    cell.font = { bold: true };
    cell.fill = makeFill(accentArgb);
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = THIN_BORDER;
  });

  let r = 9;
  const startRow = r;
  let total = 0;

  payload.items.forEach((item, idx) => {
    const qty = safeNum(item.qty, 0);
    const rate = isUsd
      ? safeNum(item.poUnitUsd ?? item.foreignUnitUsd, 0)
      : safeNum(item.localUnitBdt ?? item.installUnitBdt, 0);
    total += qty * rate;

    const slCell = ws.getCell(r, 1);
    slCell.value = idx + 1;
    slCell.numFmt = '0';
    slCell.alignment = { horizontal: 'center', vertical: 'middle' };

    ws.getCell(r, 2).value = htmlToPlainText(item.descriptionHtml);
    ws.getCell(r, 2).alignment = { horizontal: 'left', vertical: 'top', wrapText: true };

    ws.getCell(r, 3).value = item.unit || 'Pcs';
    ws.getCell(r, 3).alignment = { horizontal: 'center', vertical: 'middle' };

    const qCell = ws.getCell(r, 4);
    qCell.value = qty;
    qCell.numFmt = QTY_NUM_FORMAT;
    qCell.alignment = { horizontal: 'center', vertical: 'middle' };

    const rCell = ws.getCell(r, 5);
    rCell.value = rate;
    rCell.numFmt = moneyFmt;
    rCell.alignment = { horizontal: 'right', vertical: 'middle' };

    const tCell = ws.getCell(r, 6);
    tCell.value = { formula: `=D${r}*E${r}` };
    tCell.numFmt = moneyFmt;
    tCell.alignment = { horizontal: 'right', vertical: 'middle' };

    for (let c = 1; c <= 6; c += 1) ws.getCell(r, c).border = THIN_BORDER;
    r += 1;
  });

  const endRow = r - 1;
  ws.mergeCells(r, 1, r, 5);
  ws.getCell(r, 1).value = `Grand Total (${currency}):`;
  ws.getCell(r, 1).font = { bold: true, size: 11 };
  ws.getCell(r, 1).alignment = { horizontal: 'right', vertical: 'middle' };
  ws.getCell(r, 6).value = {
    formula: endRow >= startRow ? `=SUM(F${startRow}:F${endRow})` : '=0',
  };
  ws.getCell(r, 6).font = { bold: true, size: 11 };
  ws.getCell(r, 6).numFmt = moneyFmt;
  ws.getCell(r, 6).alignment = { horizontal: 'right', vertical: 'middle' };
  for (let c = 1; c <= 6; c += 1) {
    ws.getCell(r, c).fill = makeFill(accentArgb);
    ws.getCell(r, c).border = THIN_BORDER;
  }

  styleInWordsCell(
    ws,
    r + 2,
    6,
    'In words',
    isUsd ? toWordsUsd(total) : toWordsBdt(total, true),
    accentSoftArgb,
  );

  if (isUsd) {
    const noteRow = r + 4;
    ws.mergeCells(noteRow, 1, noteRow, 6);
    const noteCell = ws.getCell(noteRow, 1);
    noteCell.value =
      'Agent Commission (PI Value - PO Value) to be paid in the UAE Account | Requisitioner: S H Fahim (Head of Business)';
    noteCell.font = { bold: true, size: 10, name: 'Calibri' };
    noteCell.fill = makeFill(accentSoftArgb);
    noteCell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
    for (let c = 1; c <= 6; c += 1) ws.getCell(noteRow, c).border = THIN_BORDER;
    ws.getRow(noteRow).height = 22;
  }

  ws.columns = [
    { width: 6 },
    { width: 52 },
    { width: 10 },
    { width: 10 },
    { width: 16 },
    { width: 18 },
  ];
  applyA4PageSetup(ws, payload.company, payload.issueDate, payload.items.length, '8:8');
  return wb;
}

/**
 * 4) Work Order XLSX Builder
 */
export async function buildWorkOrderWorkbook(
  payload: DocumentExportPayload,
): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Work Order');
  const accentArgb = toArgb(payload.company.accentHex, 'FFEEE576');
  const accentSoftArgb = toArgb(payload.company.secondaryAccentHex, 'FFF2EC98');

  ws.mergeCells(1, 1, 1, 6);
  ws.getCell(1, 1).value = `WORK ORDER — ${payload.fullRef}`;
  ws.getCell(1, 1).font = { bold: true, size: 15 };
  ws.getCell(1, 1).fill = makeFill(accentArgb);
  ws.getCell(1, 1).alignment = { horizontal: 'center', vertical: 'middle' };

  const subcontractor = payload.supplier ?? payload.client;
  ws.getCell(3, 1).value = 'WO Ref:';
  ws.getCell(3, 1).font = { bold: true };
  ws.getCell(3, 2).value = payload.fullRef;
  ws.getCell(4, 1).value = 'Subcontractor:';
  ws.getCell(4, 1).font = { bold: true };
  ws.getCell(4, 2).value = subcontractor.name;
  ws.getCell(5, 1).value = 'Project / Client:';
  ws.getCell(5, 1).font = { bold: true };
  ws.getCell(5, 2).value = `${payload.projectTitle} (${payload.client.name})`;
  ws.getCell(6, 1).value = 'Date:';
  ws.getCell(6, 1).font = { bold: true };
  ws.getCell(6, 2).value = formatAmogeDate(payload.issueDate);

  const headers = ['SL', 'Scope / Item Description', 'Unit', 'Qty', 'Unit Rate (BDT)', 'Total (BDT)'];
  headers.forEach((h, idx) => {
    const cell = ws.getCell(8, idx + 1);
    cell.value = h;
    cell.font = { bold: true };
    cell.fill = makeFill(accentArgb);
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = THIN_BORDER;
  });

  let r = 9;
  const startRow = r;
  let totalBdt = 0;

  payload.items.forEach((item, idx) => {
    const qty = safeNum(item.qty, 0);
    const rate = safeNum(item.installUnitBdt ?? item.localUnitBdt, 0);
    totalBdt += qty * rate;

    const slCell = ws.getCell(r, 1);
    slCell.value = idx + 1;
    slCell.numFmt = '0';
    slCell.alignment = { horizontal: 'center', vertical: 'middle' };

    ws.getCell(r, 2).value = htmlToPlainText(item.descriptionHtml);
    ws.getCell(r, 2).alignment = { horizontal: 'left', vertical: 'top', wrapText: true };

    ws.getCell(r, 3).value = item.unit || 'Lot';
    ws.getCell(r, 3).alignment = { horizontal: 'center', vertical: 'middle' };

    const qCell = ws.getCell(r, 4);
    qCell.value = qty;
    qCell.numFmt = QTY_NUM_FORMAT;
    qCell.alignment = { horizontal: 'center', vertical: 'middle' };

    const rCell = ws.getCell(r, 5);
    rCell.value = rate;
    rCell.numFmt = BDT_NUM_FORMAT;
    rCell.alignment = { horizontal: 'right', vertical: 'middle' };

    const tCell = ws.getCell(r, 6);
    tCell.value = { formula: `=D${r}*E${r}` };
    tCell.numFmt = BDT_NUM_FORMAT;
    tCell.alignment = { horizontal: 'right', vertical: 'middle' };

    for (let c = 1; c <= 6; c += 1) ws.getCell(r, c).border = THIN_BORDER;
    r += 1;
  });

  const endRow = r - 1;
  ws.mergeCells(r, 1, r, 5);
  ws.getCell(r, 1).value = 'Grand Total (BDT):';
  ws.getCell(r, 1).font = { bold: true, size: 11 };
  ws.getCell(r, 1).alignment = { horizontal: 'right', vertical: 'middle' };
  ws.getCell(r, 6).value = {
    formula: endRow >= startRow ? `=SUM(F${startRow}:F${endRow})` : '=0',
  };
  ws.getCell(r, 6).font = { bold: true, size: 11 };
  ws.getCell(r, 6).numFmt = BDT_NUM_FORMAT;
  ws.getCell(r, 6).alignment = { horizontal: 'right', vertical: 'middle' };
  for (let c = 1; c <= 6; c += 1) {
    ws.getCell(r, c).fill = makeFill(accentArgb);
    ws.getCell(r, c).border = THIN_BORDER;
  }

  r += 2;
  styleInWordsCell(ws, r, 6, 'In words', toWordsBdt(totalBdt, true), accentSoftArgb);

  if (payload.milestones && payload.milestones.length > 0) {
    r += 2;
    ws.mergeCells(r, 1, r, 6);
    ws.getCell(r, 1).value = 'PAYMENT MILESTONES';
    ws.getCell(r, 1).font = { bold: true };
    ws.getCell(r, 1).fill = makeFill(accentSoftArgb);
    for (let c = 1; c <= 6; c += 1) ws.getCell(r, c).border = THIN_BORDER;
    r += 1;

    payload.milestones.forEach((m, idx) => {
      const pctNum = parseFloat(String(m.percentage ?? '0').replace(/[^0-9.]/g, '')) || 0;
      ws.getCell(r, 1).value = m.sl || idx + 1;
      ws.getCell(r, 1).alignment = { horizontal: 'center', vertical: 'middle' };
      ws.mergeCells(r, 2, r, 4);
      ws.getCell(r, 2).value = `${m.milestone}${m.deliverable ? ` — ${m.deliverable}` : ''}`;
      ws.getCell(r, 5).value = m.percentage || `${pctNum}%`;
      ws.getCell(r, 5).alignment = { horizontal: 'center', vertical: 'middle' };
      ws.getCell(r, 6).value = m.amountBdt ?? (totalBdt * pctNum) / 100;
      ws.getCell(r, 6).numFmt = BDT_NUM_FORMAT;
      ws.getCell(r, 6).alignment = { horizontal: 'right', vertical: 'middle' };
      for (let c = 1; c <= 6; c += 1) ws.getCell(r, c).border = THIN_BORDER;
      r += 1;
    });
  }

  // Dual Acceptance Signature Block
  r += 3;
  ws.mergeCells(r, 1, r, 3);
  ws.getCell(r, 1).value = `For ${payload.company.legalName}: ${payload.signatory.fullName} (${payload.signatory.designation})`;
  ws.getCell(r, 1).font = { bold: true };
  ws.mergeCells(r, 4, r, 6);
  ws.getCell(r, 4).value = `Accepted By Subcontractor: ${subcontractor.name}`;
  ws.getCell(r, 4).font = { bold: true };

  ws.columns = [
    { width: 6 },
    { width: 52 },
    { width: 10 },
    { width: 10 },
    { width: 16 },
    { width: 18 },
  ];
  applyA4PageSetup(ws, payload.company, payload.issueDate, payload.items.length, '8:8');
  return wb;
}

/**
 * 5) Delivery Challan XLSX Builder (partial-delivery tracking)
 */
export async function buildDeliveryChallanWorkbook(
  payload: DocumentExportPayload,
): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Delivery Challan');
  const accentArgb = toArgb(payload.company.accentHex, 'FFEEE576');

  ws.mergeCells(1, 1, 1, 7);
  ws.getCell(1, 1).value = 'DELIVERY CHALLAN';
  ws.getCell(1, 1).font = { bold: true, size: 15 };
  ws.getCell(1, 1).fill = makeFill(accentArgb);
  ws.getCell(1, 1).alignment = { horizontal: 'center', vertical: 'middle' };

  ws.getCell(3, 1).value = 'Challan No:';
  ws.getCell(3, 1).font = { bold: true };
  ws.getCell(3, 2).value = payload.fullRef;
  ws.getCell(4, 1).value = 'Client:';
  ws.getCell(4, 1).font = { bold: true };
  ws.getCell(4, 2).value = payload.client.name;
  ws.getCell(5, 1).value = 'Address:';
  ws.getCell(5, 1).font = { bold: true };
  ws.getCell(5, 2).value = payload.client.address;
  ws.getCell(6, 1).value = 'Date:';
  ws.getCell(6, 1).font = { bold: true };
  ws.getCell(6, 2).value = formatAmogeDate(payload.issueDate);

  const headers = [
    'SL',
    'Item Description',
    'Unit',
    'Ordered Qty',
    'Previously Delivered',
    'Delivering Now',
    'Remaining Qty',
  ];
  headers.forEach((h, idx) => {
    const cell = ws.getCell(8, idx + 1);
    cell.value = h;
    cell.font = { bold: true };
    cell.fill = makeFill(accentArgb);
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = THIN_BORDER;
  });

  let r = 9;
  payload.items.forEach((item, idx) => {
    const ordered = safeNum(item.orderedQty ?? item.qty, 0);
    const prev = safeNum(item.previouslyDeliveredQty, 0);
    const now = safeNum(item.deliveringNowQty ?? item.qty, 0);

    ws.getCell(r, 1).value = idx + 1;
    ws.getCell(r, 1).numFmt = '0';
    ws.getCell(r, 1).alignment = { horizontal: 'center', vertical: 'middle' };

    ws.getCell(r, 2).value = htmlToPlainText(item.descriptionHtml);
    ws.getCell(r, 2).alignment = { horizontal: 'left', vertical: 'top', wrapText: true };

    ws.getCell(r, 3).value = item.unit || 'Pcs';
    ws.getCell(r, 3).alignment = { horizontal: 'center', vertical: 'middle' };

    const ordCell = ws.getCell(r, 4);
    ordCell.value = ordered;
    ordCell.numFmt = QTY_NUM_FORMAT;
    ordCell.alignment = { horizontal: 'center', vertical: 'middle' };

    const prevCell = ws.getCell(r, 5);
    prevCell.value = prev;
    prevCell.numFmt = QTY_NUM_FORMAT;
    prevCell.alignment = { horizontal: 'center', vertical: 'middle' };

    const nowCell = ws.getCell(r, 6);
    nowCell.value = now;
    nowCell.numFmt = QTY_NUM_FORMAT;
    nowCell.font = { bold: true };
    nowCell.alignment = { horizontal: 'center', vertical: 'middle' };

    const remCell = ws.getCell(r, 7);
    remCell.value = { formula: `=MAX(0,D${r}-E${r}-F${r})` };
    remCell.numFmt = QTY_NUM_FORMAT;
    remCell.alignment = { horizontal: 'center', vertical: 'middle' };

    for (let c = 1; c <= 7; c += 1) ws.getCell(r, c).border = THIN_BORDER;
    r += 1;
  });

  ws.columns = [
    { width: 6 },
    { width: 46 },
    { width: 9 },
    { width: 12 },
    { width: 14 },
    { width: 13 },
    { width: 13 },
  ];
  applyA4PageSetup(ws, payload.company, payload.issueDate, payload.items.length, '8:8');
  return wb;
}

/**
 * 6) Demand Note & DN Summary Ledger XLSX Builder
 */
export async function buildDemandNoteWorkbook(
  payload: DocumentExportPayload,
): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Demand Note');
  const accentArgb = toArgb(payload.company.accentHex, 'FFEEE576');
  const accentSoftArgb = toArgb(payload.company.secondaryAccentHex, 'FFF2EC98');

  const dn = payload.demandNote;
  const contractValueBdt = safeNum(dn?.contractValueBdt, 0);
  const previouslyClaimedBdt = safeNum(dn?.previouslyClaimedBdt, 0);
  const currentClaimBdt = safeNum(dn?.currentClaimBdt, payload.financials?.grandTotalBdt ?? 0);
  const retentionBdt = safeNum(dn?.retentionBdt, 0);
  const netPayableBdt = safeNum(dn?.netPayableBdt, currentClaimBdt - retentionBdt);

  ws.mergeCells(1, 1, 1, 4);
  ws.getCell(1, 1).value = 'DEMAND NOTE / RUNNING BILL';
  ws.getCell(1, 1).font = { bold: true, size: 15 };
  ws.getCell(1, 1).fill = makeFill(accentArgb);
  ws.getCell(1, 1).alignment = { horizontal: 'center', vertical: 'middle' };

  ws.getCell(3, 1).value = 'DN Ref:';
  ws.getCell(3, 1).font = { bold: true };
  ws.getCell(3, 2).value = payload.fullRef;
  ws.getCell(4, 1).value = 'Client:';
  ws.getCell(4, 1).font = { bold: true };
  ws.getCell(4, 2).value = payload.client.name;
  ws.getCell(5, 1).value = 'Date:';
  ws.getCell(5, 1).font = { bold: true };
  ws.getCell(5, 2).value = formatAmogeDate(payload.issueDate);

  ['SL', 'Particulars', 'Milestone %', 'Amount (BDT)'].forEach((h, idx) => {
    const cell = ws.getCell(7, idx + 1);
    cell.value = h;
    cell.font = { bold: true };
    cell.fill = makeFill(accentArgb);
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.border = THIN_BORDER;
  });

  const rows: Array<[number, string, number, number]> = [
    [1, 'Total Contract / PO / WO Value', 100, contractValueBdt],
    [2, 'Less: Previously Claimed / Billed', contractValueBdt > 0 ? (previouslyClaimedBdt / contractValueBdt) * 100 : 0, previouslyClaimedBdt],
    [3, `Current Claim: ${dn?.milestoneLabel ?? 'Milestone Claim'}`, safeNum(dn?.milestonePct, 0), currentClaimBdt],
    [4, 'Less: Retention / Security Deduction', currentClaimBdt > 0 ? (retentionBdt / currentClaimBdt) * 100 : 0, retentionBdt],
  ];

  rows.forEach(([sl, label, pct, amt], idx) => {
    const r = 8 + idx;
    ws.getCell(r, 1).value = sl;
    ws.getCell(r, 1).alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getCell(r, 2).value = label;
    ws.getCell(r, 2).alignment = { horizontal: 'left', vertical: 'middle' };
    ws.getCell(r, 3).value = `${pct.toFixed(1)}%`;
    ws.getCell(r, 3).alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getCell(r, 4).value = amt;
    ws.getCell(r, 4).numFmt = BDT_NUM_FORMAT;
    ws.getCell(r, 4).alignment = { horizontal: 'right', vertical: 'middle' };
    for (let c = 1; c <= 4; c += 1) ws.getCell(r, c).border = THIN_BORDER;
  });

  ws.mergeCells(12, 1, 12, 3);
  ws.getCell(12, 1).value = 'Net Payable Amount (BDT):';
  ws.getCell(12, 1).font = { bold: true };
  ws.getCell(12, 1).alignment = { horizontal: 'right', vertical: 'middle' };
  ws.getCell(12, 4).value = { formula: '=D10-D11' };
  ws.getCell(12, 4).font = { bold: true };
  ws.getCell(12, 4).numFmt = BDT_NUM_FORMAT;
  ws.getCell(12, 4).alignment = { horizontal: 'right', vertical: 'middle' };
  for (let c = 1; c <= 4; c += 1) {
    ws.getCell(12, c).fill = makeFill(accentArgb);
    ws.getCell(12, c).border = THIN_BORDER;
  }

  styleInWordsCell(ws, 14, 4, 'In words', toWordsBdt(netPayableBdt, true), accentSoftArgb);

  ws.columns = [{ width: 8 }, { width: 48 }, { width: 15 }, { width: 22 }];
  applyA4PageSetup(ws, payload.company, payload.issueDate, 6);

  // Sheet 2: DN Summary Ledger (replaces manual GE Common Accounts - DN Summary.csv)
  if (payload.demandNoteLedger && payload.demandNoteLedger.length > 0) {
    const lws = wb.addWorksheet('DN Summary Ledger');
    const lHeaders = [
      'DN Number',
      'Issue Date',
      'Project',
      'Client',
      'Linked PO/WO',
      'Milestone',
      '%',
      'Amount (BDT)',
      'Status',
    ];
    lHeaders.forEach((h, idx) => {
      const cell = lws.getCell(1, idx + 1);
      cell.value = h;
      cell.font = { bold: true };
      cell.fill = makeFill(accentArgb);
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.border = THIN_BORDER;
    });

    payload.demandNoteLedger.forEach((row, idx) => {
      const r = 2 + idx;
      lws.getCell(r, 1).value = row.dnNumber;
      lws.getCell(r, 2).value = formatAmogeDate(row.issueDate);
      lws.getCell(r, 3).value = row.projectTitle;
      lws.getCell(r, 4).value = row.clientName;
      lws.getCell(r, 5).value = row.linkedRef;
      lws.getCell(r, 6).value = row.milestoneLabel;
      lws.getCell(r, 7).value = `${row.milestonePct.toFixed(1)}%`;
      lws.getCell(r, 7).alignment = { horizontal: 'center' };
      lws.getCell(r, 8).value = row.amountBdt;
      lws.getCell(r, 8).numFmt = BDT_NUM_FORMAT;
      lws.getCell(r, 8).alignment = { horizontal: 'right' };
      lws.getCell(r, 9).value = row.status;
      for (let c = 1; c <= 9; c += 1) lws.getCell(r, c).border = THIN_BORDER;
    });

    lws.columns = [
      { width: 22 },
      { width: 14 },
      { width: 28 },
      { width: 26 },
      { width: 20 },
      { width: 24 },
      { width: 8 },
      { width: 18 },
      { width: 14 },
    ];
    applyA4PageSetup(lws, payload.company, payload.issueDate, payload.demandNoteLedger.length);
  }

  return wb;
}

/**
 * Unified dispatcher returning an XLSX Buffer for any `DocumentExportPayload`.
 */
export async function generateDocumentXlsxBuffer(
  payload: DocumentExportPayload,
): Promise<Buffer> {
  let wb: ExcelJS.Workbook;
  switch (payload.docType) {
    case 'FO':
      wb = await buildFinancialOfferWorkbook(payload);
      break;
    case 'PI':
      wb = await buildProformaInvoiceWorkbook(payload);
      break;
    case 'PO':
      wb = await buildPurchaseOrderWorkbook(payload);
      break;
    case 'WO':
      wb = await buildWorkOrderWorkbook(payload);
      break;
    case 'CHALLAN':
      wb = await buildDeliveryChallanWorkbook(payload);
      break;
    case 'DN':
      wb = await buildDemandNoteWorkbook(payload);
      break;
    default: {
      const exhaustive: never = payload.docType;
      throw new Error(`Unsupported document type for XLSX export: ${String(exhaustive)}`);
    }
  }

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
