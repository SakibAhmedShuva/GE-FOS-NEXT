'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { Save, FileDown, FileSpreadsheet, AlertTriangle } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Input,
  Select,
  useToast,
} from '@/components/ui/primitives';
import { apiFetch, downloadExportUrl } from '@/lib/api-client';
import {
  amountToWordsAMOGE,
  formatConcisePiDescription,
  formatDateAMOGE,
  formatMoney,
  formatPaymentTermLabel,
  getRecommendedPaymentTerm,
} from '@/lib/amoge-format';
import {
  HS_CODE_SUGGESTIONS,
  ORIGIN_OPTIONS,
  type DocumentItem,
  type DocumentRecord,
} from '@/lib/types';
import { QaPreflightModal, runClientQaPreflight } from '@/components/boq-grid/qa-preflight-modal';

export default function ProformaInvoicePage() {
  const params = useParams<{ id: string }>();
  const { notify } = useToast();

  const [doc, setDoc] = useState<DocumentRecord | null>(null);
  const [items, setItems] = useState<DocumentItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [qaOpen, setQaOpen] = useState(false);
  const [exportKind, setExportKind] = useState<'pdf' | 'xlsx'>('pdf');

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiFetch<{ document: DocumentRecord }>(`/api/documents/${params.id}`);
        if (active) {
          setDoc(res.document);
          setItems(res.document.items || []);
        }
      } catch (err) {
        notify({
          title: 'Failed to load PI',
          description: err instanceof Error ? err.message : 'Error fetching document.',
          kind: 'error',
        });
      }
    })();
    return () => {
      active = false;
    };
  }, [notify, params.id]);

  const totalUsd = useMemo(
    () =>
      items.reduce(
        (sum, item) => sum + Number(item.qty || 0) * Number(item.foreignUnitUsd || 0),
        0
      ),
    [items]
  );

  const totalWeightKg = useMemo(
    () =>
      items.reduce(
        (sum, item) => sum + Number(item.qty || 0) * Number(item.netWeightKg || 0),
        0
      ),
    [items]
  );

  const recommendedTerm = getRecommendedPaymentTerm(totalUsd);

  function updateRow(idx: number, patch: Partial<DocumentItem>) {
    setItems((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  }

  async function handleSave() {
    if (!doc) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ document: DocumentRecord }>(`/api/documents/${doc.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          ...doc,
          items,
          grandTotalUsd: Math.round(totalUsd * 100) / 100,
        }),
      });
      setDoc(res.document);
      notify({ title: 'Proforma Invoice saved', kind: 'success' });
    } catch (err) {
      notify({
        title: 'Save failed',
        description: err instanceof Error ? err.message : 'Please try again.',
        kind: 'error',
      });
    } finally {
      setSaving(false);
    }
  }

  const qaIssues = useMemo(
    () =>
      doc
        ? runClientQaPreflight({
            docType: 'PI',
            items,
            foreignTotalUsd: totalUsd,
            paymentTerm: doc.paymentTerm,
            coverAssetId: null,
          })
        : [],
    [doc, items, totalUsd]
  );

  if (!doc) {
    return <div className="p-8 text-center text-sm text-slate-500">Loading Proforma Invoice...</div>;
  }

  return (
    <div className="mx-auto max-w-7xl space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="font-mono text-xl font-bold text-[#0b1f3a]">{doc.fullRef}</h1>
            <Badge tone="teal">PROFORMA INVOICE</Badge>
            <Badge tone="slate">Zero Discounts</Badge>
          </div>
          <p className="text-xs text-slate-500">
            Issue Date: {formatDateAMOGE(doc.issueDate)} · Origin: UAE / UK / USA
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" loading={saving} onClick={() => void handleSave()}>
            <Save className="h-3.5 w-3.5" />
            Save PI
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              setExportKind('pdf');
              setQaOpen(true);
            }}
          >
            <FileDown className="h-3.5 w-3.5" />
            Export PDF
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setExportKind('xlsx');
              setQaOpen(true);
            }}
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Export XLSX
          </Button>
        </div>
      </div>

      {/* $20k Guardrail */}
      {totalUsd > 0 && doc.paymentTerm !== recommendedTerm ? (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-700" />
            Payment Terms Notice: Total is <strong>{formatMoney(totalUsd, 'USD')}</strong>. AMOGE policy recommends{' '}
            <strong>{formatPaymentTermLabel(recommendedTerm)}</strong>.
          </span>
          <Button
            size="xs"
            variant="primary"
            onClick={() => setDoc({ ...doc, paymentTerm: recommendedTerm })}
          >
            Use {formatPaymentTermLabel(recommendedTerm)}
          </Button>
        </div>
      ) : null}

      <Card className="p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Input
            label="Issue Date"
            type="date"
            value={doc.issueDate}
            onChange={(e) => setDoc({ ...doc, issueDate: e.target.value })}
          />
          <Select
            label="Payment Terms"
            value={doc.paymentTerm}
            onChange={(e) =>
              setDoc({ ...doc, paymentTerm: e.target.value as 'LC_AT_SIGHT' | 'ADVANCE_TT' })
            }
            options={[
              { value: 'LC_AT_SIGHT', label: 'LC at Sight (> $20,000)' },
              { value: 'ADVANCE_TT', label: 'Advance TT (<= $20,000)' },
            ]}
          />
          <Input
            label="Total Net Weight (kg)"
            value={totalWeightKg.toFixed(2)}
            disabled
          />
        </div>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader
          title="PI Line Items"
          subtitle="Descriptions are automatically formatted for Proforma Invoices."
        />
        <datalist id="amoge-hs-codes">
          {HS_CODE_SUGGESTIONS.map((hs) => (
            <option key={hs.code} value={hs.code}>
              {hs.label}
            </option>
          ))}
        </datalist>
        <div className="overflow-x-auto">
          <table className="min-w-[960px] w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-[#0b1f3a] text-white">
              <tr>
                <th className="w-10 px-2 py-2.5 text-center font-semibold">SL</th>
                <th className="px-3 py-2.5 text-left font-semibold">Concise PI Description Preview</th>
                <th className="w-32 px-2 py-2.5 text-left font-semibold">H.S. Code *</th>
                <th className="w-32 px-2 py-2.5 text-left font-semibold">Country of Origin</th>
                <th className="w-24 px-2 py-2.5 text-right font-semibold">Net Wt (kg)</th>
                <th className="w-20 px-2 py-2.5 text-center font-semibold">Qty</th>
                <th className="w-16 px-2 py-2.5 text-center font-semibold">Unit</th>
                <th className="w-28 px-2 py-2.5 text-right font-semibold">Unit Rate (USD)</th>
                <th className="w-28 px-3 py-2.5 text-right font-semibold">Total (USD)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {items.map((item, idx) => {
                const lineTotal = Number(item.qty || 0) * Number(item.foreignUnitUsd || 0);
                return (
                  <tr key={item.id} className="hover:bg-slate-50/70">
                    <td className="px-2 py-2 text-center font-mono text-slate-500">{idx + 1}</td>
                    <td className="px-3 py-2 text-left text-slate-900">
                      {formatConcisePiDescription(item)}
                    </td>
                    <td className="px-2 py-1.5">
                      <input
                        list="amoge-hs-codes"
                        value={item.hsCode || ''}
                        onChange={(e) => updateRow(idx, { hsCode: e.target.value })}
                        placeholder="8531.10.00"
                        className={`h-8 w-full rounded border px-2 font-mono text-[11px] ${
                          !item.hsCode ? 'border-rose-300 bg-rose-50/40' : 'border-slate-300 bg-white'
                        }`}
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <select
                        value={item.origin || 'UAE'}
                        onChange={(e) => updateRow(idx, { origin: e.target.value })}
                        className="h-8 w-full rounded border border-slate-300 bg-white px-2 text-xs"
                      >
                        {ORIGIN_OPTIONS.map((o) => (
                          <option key={o} value={o}>
                            {o}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-2 py-1.5">
                      <input
                        type="number"
                        step="0.01"
                        value={item.netWeightKg ?? ''}
                        onChange={(e) =>
                          updateRow(idx, {
                            netWeightKg: e.target.value === '' ? null : Number.parseFloat(e.target.value),
                          })
                        }
                        className="h-8 w-full rounded border border-slate-300 bg-white px-2 text-right text-xs tabular-nums"
                      />
                    </td>
                    <td className="px-2 py-1.5 text-center tabular-nums">{item.qty}</td>
                    <td className="px-2 py-1.5 text-center">{item.unit}</td>
                    <td className="px-2 py-1.5">
                      <input
                        type="number"
                        step="0.01"
                        value={item.foreignUnitUsd}
                        onChange={(e) =>
                          updateRow(idx, { foreignUnitUsd: Number.parseFloat(e.target.value) || 0 })
                        }
                        className="h-8 w-full rounded border border-slate-300 bg-white px-2 text-right text-xs tabular-nums"
                      />
                    </td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">
                      {formatMoney(lineTotal, 'USD')}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="bg-slate-50 text-xs">
              <tr>
                <td colSpan={8} className="px-3 py-3 text-right font-bold text-slate-700">
                  Grand Total (CFR / FOB, Zero Discounts)
                </td>
                <td className="px-3 py-3 text-right text-sm font-bold text-[#0b1f3a] tabular-nums">
                  {formatMoney(totalUsd, 'USD')}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
        <div className="border-t border-slate-100 bg-slate-50 px-4 py-2.5 text-xs text-slate-700">
          <strong>In words:</strong> <span>{amountToWordsAMOGE(totalUsd, 'USD')}</span>
        </div>
      </Card>

      <QaPreflightModal
        open={qaOpen}
        onClose={() => setQaOpen(false)}
        issues={qaIssues}
        exportLabel={exportKind === 'xlsx' ? 'PI Excel (.xlsx)' : 'PI PDF (.pdf)'}
        onProceed={() => downloadExportUrl(`/api/documents/${doc.id}/export/${exportKind}`)}
      />
    </div>
  );
}
