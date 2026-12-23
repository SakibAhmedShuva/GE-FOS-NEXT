'use client';

import React from 'react';
import { ShieldAlert, AlertTriangle, CheckCircle2, FileDown } from 'lucide-react';
import { Badge, Button, Dialog } from '@/components/ui/primitives';
import { formatPaymentTermLabel, getRecommendedPaymentTerm, stripHtmlTags } from '@/lib/amoge-format';
import type { DocType, DocumentItem, PaymentTerm, QaIssue } from '@/lib/types';

export function runClientQaPreflight({
  docType,
  items,
  foreignTotalUsd,
  paymentTerm,
  coverAssetId,
}: {
  docType: DocType;
  items: DocumentItem[];
  foreignTotalUsd: number;
  paymentTerm: PaymentTerm;
  coverAssetId: string | null;
}): QaIssue[] {
  const issues: QaIssue[] = [];

  if (items.length === 0) {
    issues.push({
      id: 'empty-boq',
      severity: 'error',
      code: 'EMPTY_BOQ',
      message: 'BOQ has zero line items. Add at least one item before exporting.',
    });
    return issues;
  }

  const seenCodes = new Map<string, number>();

  items.forEach((item, idx) => {
    const desc = stripHtmlTags(item.descriptionHtml);
    if (!desc) {
      issues.push({
        id: `desc-${idx}`,
        severity: 'error',
        code: 'MISSING_DESC',
        message: `Row ${idx + 1}: Missing item description.`,
        rowIndex: idx,
      });
    }
    if (!item.unit?.trim()) {
      issues.push({
        id: `unit-${idx}`,
        severity: 'error',
        code: 'MISSING_UNIT',
        message: `Row ${idx + 1}: Missing unit (e.g., Nos, Set, m).`,
        rowIndex: idx,
      });
    }
    if (!Number.isFinite(item.qty) || item.qty <= 0) {
      issues.push({
        id: `qty-${idx}`,
        severity: 'error',
        code: 'INVALID_QTY',
        message: `Row ${idx + 1}: Quantity must be greater than zero.`,
        rowIndex: idx,
      });
    }

    const totalRate =
      Number(item.foreignUnitUsd || 0) +
      Number(item.localUnitBdt || 0) +
      Number(item.installUnitBdt || 0);
    if (docType !== 'CHALLAN' && totalRate <= 0) {
      issues.push({
        id: `zero-price-${idx}`,
        severity: 'warning',
        code: 'ZERO_PRICE',
        message: `Row ${idx + 1} (${item.itemCode || desc.slice(0, 28)}): Zero unit price.`,
        rowIndex: idx,
        itemCode: item.itemCode,
      });
    }

    if (docType === 'PI' && !item.hsCode?.trim()) {
      issues.push({
        id: `hs-${idx}`,
        severity: 'error',
        code: 'MISSING_HS_CODE',
        message: `Row ${idx + 1}: H.S. Code is mandatory for Proforma Invoice export.`,
        rowIndex: idx,
        itemCode: item.itemCode,
      });
    }

    if (item.itemCode?.trim()) {
      const code = item.itemCode.trim().toUpperCase();
      const prev = seenCodes.get(code);
      if (prev !== undefined) {
        issues.push({
          id: `dup-${idx}`,
          severity: 'warning',
          code: 'DUPLICATE_SKU',
          message: `Duplicate SKU "${code}" found on rows ${prev + 1} and ${idx + 1}.`,
          rowIndex: idx,
          itemCode: code,
        });
      } else {
        seenCodes.set(code, idx);
      }
    }
  });

  if (docType === 'FO' && !coverAssetId) {
    issues.push({
      id: 'missing-cover',
      severity: 'warning',
      code: 'MISSING_COVER',
      message: 'No cover PDF selected. The exported Financial Offer will start on the Summary page.',
    });
  }

  const recommended = getRecommendedPaymentTerm(foreignTotalUsd);
  if ((docType === 'FO' || docType === 'PI') && foreignTotalUsd > 0 && paymentTerm !== recommended) {
    issues.push({
      id: 'payment-guardrail',
      severity: 'warning',
      code: 'PAYMENT_TERM_MISMATCH',
      message: `Foreign total is $${foreignTotalUsd.toLocaleString('en-US', {
        minimumFractionDigits: 2,
      })}. AMOGE policy recommends "${formatPaymentTermLabel(recommended)}" instead of "${formatPaymentTermLabel(paymentTerm)}".`,
    });
  }

  return issues;
}

export function QaPreflightModal({
  open,
  onClose,
  issues,
  exportLabel,
  onProceed,
}: {
  open: boolean;
  onClose: () => void;
  issues: QaIssue[];
  exportLabel: string;
  onProceed: () => void;
}) {
  const errors = issues.filter((i) => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity === 'warning');

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Pre-Export Check"
      subtitle="Automated verification for zero-price rows, missing units/H.S. codes, duplicates, cover & $20k LC/TT rules."
      maxWidth="max-w-2xl"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Back to Edit
          </Button>
          <Button
            variant={errors.length > 0 ? 'danger' : 'emerald'}
            disabled={errors.length > 0}
            onClick={() => {
              onProceed();
              onClose();
            }}
          >
            <FileDown className="h-4 w-4" />
            {errors.length > 0 ? 'Fix Errors to Export' : `Proceed to ${exportLabel}`}
          </Button>
        </>
      }
    >
      {issues.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 py-10 text-center">
          <CheckCircle2 className="mb-2 h-8 w-8 text-emerald-600" />
          <p className="text-sm font-semibold text-emerald-900">Ready to Export</p>
          <p className="mt-1 text-xs text-emerald-700">
            No issues found. Ready to export {exportLabel}.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <Badge tone={errors.length > 0 ? 'rose' : 'emerald'}>
              {errors.length} {errors.length === 1 ? 'Error' : 'Errors'}
            </Badge>
            <Badge tone={warnings.length > 0 ? 'amber' : 'slate'}>
              {warnings.length} {warnings.length === 1 ? 'Warning' : 'Warnings'}
            </Badge>
          </div>
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
            {issues.map((issue) => (
              <li key={issue.id} className="flex items-start gap-2.5 px-3.5 py-2.5 text-xs">
                {issue.severity === 'error' ? (
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-slate-800">{issue.message}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Dialog>
  );
}
