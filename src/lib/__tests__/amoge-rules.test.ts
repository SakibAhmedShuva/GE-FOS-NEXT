import { describe, it, expect } from 'vitest';
import {
  determinePaymentTerm,
  formatDateDDMMMYYYY,
  amountToWordsUSD,
  amountToWordsBDT,
  applyCommercialRounding,
  calculateFireDoorBundle,
  formatPIDescription,
  assertCanCreateRevision,
  runPreFlightQA,
} from '../amoge-rules';

describe('determinePaymentTerm', () => {
  it('returns ADVANCE_TT at or below $20,000', () => {
    expect(determinePaymentTerm(0)).toBe('ADVANCE_TT');
    expect(determinePaymentTerm(19999.99)).toBe('ADVANCE_TT');
  });

  it('returns LC_AT_SIGHT strictly above $20,000', () => {
    expect(determinePaymentTerm(20000)).toBe('ADVANCE_TT');
    expect(determinePaymentTerm(20000.01)).toBe('LC_AT_SIGHT');
    expect(determinePaymentTerm(45000)).toBe('LC_AT_SIGHT');
  });
});

describe('formatDateDDMMMYYYY', () => {
  it('formats ISO date strings strictly as DD-MMM-YYYY', () => {
    expect(formatDateDDMMMYYYY('2026-12-22')).toBe('22-Dec-2026');
    expect(formatDateDDMMMYYYY('2026-01-05')).toBe('05-Jan-2026');
  });

  it('formats Date instances strictly as DD-MMM-YYYY in UTC', () => {
    expect(formatDateDDMMMYYYY(new Date('2026-12-22T00:00:00Z'))).toBe('22-Dec-2026');
  });
});

describe('amountToWordsUSD', () => {
  it('zero-pads single-digit cents and never outputs "Cents"', () => {
    const out = amountToWordsUSD(1234.05);
    expect(out).toBe('US Dollars One Thousand Two Hundred Thirty Four and 05/100 Only');
    expect(out).not.toMatch(/cents/i);
  });

  it('handles .996 carry-over without ever producing 100/100', () => {
    const out = amountToWordsUSD(99.996);
    expect(out).toBe('US Dollars One Hundred and 00/100 Only');
    expect(out).not.toContain('100/100');
  });

  it('handles exact whole amounts as 00/100', () => {
    expect(amountToWordsUSD(20000)).toBe('US Dollars Twenty Thousand and 00/100 Only');
  });
});

describe('amountToWordsBDT', () => {
  it('uses South Asian Lac and Crore notation and never Lakh', () => {
    const out = amountToWordsBDT(12550000);
    expect(out).toBe('BDT One Crore Twenty Five Lac Fifty Thousand Only');
    expect(out).not.toContain('Lakh');
  });

  it('includes Paisa when fractional', () => {
    expect(amountToWordsBDT(250000.5)).toBe('BDT Two Lac Fifty Thousand and Fifty Paisa Only');
  });
});

describe('applyCommercialRounding', () => {
  it('supports whole, half, and ten modes', () => {
    expect(applyCommercialRounding(143.37, 'whole')).toBe(143);
    expect(applyCommercialRounding(143.62, 'whole')).toBe(144);
    expect(applyCommercialRounding(143.37, 'half')).toBe(143.5);
    expect(applyCommercialRounding(143.12, 'half')).toBe(143);
    expect(applyCommercialRounding(143.37, 'ten')).toBe(140);
    expect(applyCommercialRounding(146.0, 'ten')).toBe(150);
  });
});

describe('calculateFireDoorBundle', () => {
  it('halves list price and adds 1 VP + 1 EMDH for UL-120 Single Leaf', () => {
    const res = calculateFireDoorBundle({
      listPriceUsd: 1600,
      rating: 'UL-120',
      leafType: 'single',
      widthMm: 1000,
      heightMm: 2100,
      qty: 3,
      vpUnitPriceUsd: 100,
      emdhUnitPriceUsd: 50,
    });
    expect(res.fireRatingLabel).toBe('2-Hour');
    expect(res.supplyUnitPriceUsd).toBe(800);
    expect(res.vpCountPerDoor).toBe(1);
    expect(res.emdhCountPerDoor).toBe(1);
    expect(res.totalVpQty).toBe(3);
    expect(res.totalEmdhQty).toBe(3);
    expect(res.totalSupplyUsd).toBe(800 * 3 + 100 * 3 + 50 * 3);
  });

  it('adds 1 VP + 2 EMDH for UL-180 Double Leaf', () => {
    const res = calculateFireDoorBundle({
      listPriceUsd: 3000,
      rating: 'UL-180',
      leafType: 'double',
      widthMm: 1800,
      heightMm: 2100,
      qty: 2,
    });
    expect(res.fireRatingLabel).toBe('3-Hour');
    expect(res.supplyUnitPriceUsd).toBe(1500);
    expect(res.totalVpQty).toBe(2);
    expect(res.totalEmdhQty).toBe(4);
  });
});

describe('formatPIDescription', () => {
  it('strips verbose adjectives, Origin: label, and UL/FM tags', () => {
    const out = formatPIDescription({
      descriptionHtml:
        '<b>High-quality Addressable Optical Smoke Detector</b> UL Listed FM Approved, Origin: UAE',
      model: 'NFO-OP100',
      brand: 'NAFFCO',
      origin: 'UAE',
    });
    expect(out).toBe('Addressable Optical Smoke Detector, Model: NFO-OP100, Brand: NAFFCO, UAE');
  });
});

describe('assertCanCreateRevision', () => {
  it('throws on unsent draft', () => {
    expect(() =>
      assertCanCreateRevision({ sentAt: null, fullRef: 'AMOGE/FO/2026-001' })
    ).toThrow(/not been marked as Sent/i);
  });

  it('allows revision when sentAt is populated', () => {
    expect(() =>
      assertCanCreateRevision({ sentAt: new Date('2026-12-22T10:00:00Z') })
    ).not.toThrow();
  });
});

describe('runPreFlightQA', () => {
  it('flags missing H.S. code on PI, zero price, duplicate SKU, missing cover, and $20k mismatch', () => {
    const report = runPreFlightQA(
      {
        docType: 'PI',
        paymentTerm: 'ADVANCE_TT',
        coverAssetId: null,
        grandTotalUsd: 25000,
      },
      [
        {
          sectionName: 'S1',
          sortOrder: 0,
          itemCode: 'SKU-1',
          descriptionHtml: 'Detector',
          hsCode: '',
          unit: 'Nos',
          qty: 1,
          foreignUnitUsd: 25000,
          localUnitBdt: null,
          installUnitBdt: null,
          deliveredQty: 0,
        },
        {
          sectionName: 'S1',
          sortOrder: 1,
          itemCode: 'SKU-1',
          descriptionHtml: 'Spare',
          hsCode: '8531.10.00',
          unit: '',
          qty: 1,
          foreignUnitUsd: 0,
          localUnitBdt: null,
          installUnitBdt: null,
          deliveredQty: 0,
        },
      ]
    );

    const codes = report.issues.map((i) => i.code);
    expect(report.ok).toBe(false);
    expect(codes).toContain('MISSING_HS_CODE');
    expect(codes).toContain('ZERO_PRICE');
    expect(codes).toContain('MISSING_UNIT');
    expect(codes).toContain('DUPLICATE_SKU');
    expect(codes).toContain('MISSING_COVER');
    expect(codes).toContain('PAYMENT_TERM_MISMATCH');
    expect(report.recommendedPaymentTerm).toBe('LC_AT_SIGHT');
  });
});
