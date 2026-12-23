'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Save, Copy, FileDown, FileSpreadsheet } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Dialog,
  Input,
  Select,
  useToast,
} from '@/components/ui/primitives';
import { apiFetch, downloadExportUrl } from '@/lib/api-client';
import { amountToWordsAMOGE, formatDateAMOGE, formatMoney, renderSafeRichText } from '@/lib/amoge-format';
import type { DocumentItem, DocumentRecord, Signatory } from '@/lib/types';

export default function PurchaseOrderPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { notify } = useToast();

  const [doc, setDoc] = useState<DocumentRecord | null>(null);
  const [items, setItems] = useState<DocumentItem[]>([]);
  const [signatories, setSignatories] = useState<Signatory[]>([]);
  const [saving, setSaving] = useState(false);

  // Cleanly working Save As modal (fixes legacy missing #save-as-modal-ok-btn crash)
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  const [saveAsRef, setSaveAsRef] = useState('');
  const [savingAs, setSavingAs] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [docRes, sigRes] = await Promise.all([
          apiFetch<{ document: DocumentRecord }>(`/api/documents/${params.id}`),
          apiFetch<{ signatories: Signatory[] }>('/api/admin/signatories').catch(() => ({ signatories: [] })),
        ]);
        if (active) {
          setDoc(docRes.document);
          setItems(docRes.document.items || []);
          setSignatories(sigRes.signatories || []);
          setSaveAsRef(`${docRes.document.fullRef}-COPY`);
        }
      } catch (err) {
        notify({
          title: 'Access denied or PO not found',
          description: err instanceof Error ? err.message : 'Supplier PO is admin-only.',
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
        (sum, item) => sum + Number(item.qty || 0) * Number(item.poUnitUsd ?? item.foreignUnitUsd ?? 0),
        0
      ),
    [items]
  );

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
      notify({ title: 'PO saved', kind: 'success' });
    } catch (err) {
      notify({
        title: 'Save failed',
        description: err instanceof Error ? err.message : 'Could not save PO.',
        kind: 'error',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveAs() {
    if (!doc || !saveAsRef.trim()) return;
    setSavingAs(true);
    try {
      const res = await apiFetch<{ document: DocumentRecord }>(`/api/documents/${doc.id}/clone`, {
        method: 'POST',
        body: JSON.stringify({ fullRef: saveAsRef.trim() }),
      });
      setSaveAsOpen(false);
      notify({ title: `Cloned PO as ${res.document.fullRef}`, kind: 'success' });
      router.push(`/po/${res.document.id}`);
    } catch (err) {
      notify({
        title: 'Save As failed',
        description: err instanceof Error ? err.message : 'Could not duplicate PO.',
        kind: 'error',
      });
    } finally {
      setSavingAs(false);
    }
  }

  if (!doc) {
    return <div className="p-8 text-center text-sm text-slate-500">Loading Supplier Purchase Order...</div>;
  }

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="font-mono text-xl font-bold text-[#0b1f3a]">{doc.fullRef}</h1>
            <Badge tone="amber">SUPPLIER PO · ADMIN ONLY</Badge>
          </div>
          <p className="text-xs text-slate-500">
            Issue Date: {formatDateAMOGE(doc.issueDate)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setSaveAsOpen(true)}>
            <Copy className="h-3.5 w-3.5" />
            Save As
          </Button>
          <Button variant="emerald" size="sm" loading={saving} onClick={() => void handleSave()}>
            <Save className="h-3.5 w-3.5" />
            Save PO
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => downloadExportUrl(`/api/documents/${doc.id}/export/pdf`)}
          >
            <FileDown className="h-3.5 w-3.5" />
            PDF
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => downloadExportUrl(`/api/documents/${doc.id}/export/xlsx`)}
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            XLSX
          </Button>
        </div>
      </div>

      {/* Supplier & Signatory Details */}
      <Card className="p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <Input
            label="Supplier Name"
            value={doc.supplierName || ''}
            onChange={(e) => setDoc({ ...doc, supplierName: e.target.value })}
            placeholder="e.g., NAFFCO FZCO"
          />
          <Input
            label="Supplier Contact"
            value={doc.supplierContact || ''}
            onChange={(e) => setDoc({ ...doc, supplierContact: e.target.value })}
            placeholder="Contact person / email"
          />
          <Input
            label="Supplier Address"
            value={doc.supplierAddress || ''}
            onChange={(e) => setDoc({ ...doc, supplierAddress: e.target.value })}
            placeholder="Jebel Ali, Dubai, UAE"
          />
          <Select
            label="Authorized Signatory"
            value={doc.signatoryId || ''}
            onChange={(e) => setDoc({ ...doc, signatoryId: e.target.value || null })}
            options={[
              { value: '', label: 'Select Signatory...' },
              ...signatories.map((s) => ({
                value: s.id,
                label: `${s.fullName} (${s.code}) — ${s.designation}`,
              })),
            ]}
          />
        </div>
      </Card>

      {/* PO Items Table (includes QTY column — fixing legacy missing QTY bug) */}
      <Card className="overflow-hidden">
        <CardHeader title="Supplier Order Items" />
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-[#0b1f3a] text-white">
              <tr>
                <th className="w-10 px-2 py-2.5 text-center font-semibold">SL</th>
                <th className="px-3 py-2.5 text-left font-semibold">Description</th>
                <th className="w-20 px-2 py-2.5 text-center font-semibold">Qty</th>
                <th className="w-16 px-2 py-2.5 text-center font-semibold">Unit</th>
                <th className="w-32 px-2 py-2.5 text-right font-semibold">PO Unit (USD)</th>
                <th className="w-32 px-3 py-2.5 text-right font-semibold">Amount (USD)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {items.map((item, idx) => {
                const rate = Number(item.poUnitUsd ?? item.foreignUnitUsd ?? 0);
                const amount = Number(item.qty || 0) * rate;
                return (
                  <tr key={item.id}>
                    <td className="px-2 py-2 text-center font-mono text-slate-500">{idx + 1}</td>
                    <td className="px-3 py-2 text-left text-slate-900">
                      {renderSafeRichText(item.descriptionHtml)}
                    </td>
                    <td className="px-2 py-1.5">
                      <input
                        type="number"
                        step="any"
                        value={item.qty}
                        onChange={(e) => updateRow(idx, { qty: Number.parseFloat(e.target.value) || 0 })}
                        className="h-8 w-full rounded border border-slate-300 px-2 text-center text-xs tabular-nums"
                      />
                    </td>
                    <td className="px-2 py-2 text-center">{item.unit}</td>
                    <td className="px-2 py-1.5">
                      <input
                        type="number"
                        step="0.01"
                        value={rate}
                        onChange={(e) => updateRow(idx, { poUnitUsd: Number.parseFloat(e.target.value) || 0 })}
                        className="h-8 w-full rounded border border-amber-300 bg-amber-50/40 px-2 text-right text-xs tabular-nums"
                      />
                    </td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">
                      {formatMoney(amount, 'USD')}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="bg-slate-50 text-xs">
              <tr>
                <td colSpan={5} className="px-3 py-3 text-right font-bold text-slate-700">
                  Grand Total (USD)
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

      {/* Working Save As Modal */}
      <Dialog
        open={saveAsOpen}
        onClose={() => setSaveAsOpen(false)}
        title="Save Purchase Order As"
        subtitle="Create a separate copy with a new PO reference without touching the original."
        maxWidth="max-w-md"
        footer={
          <>
            <Button variant="outline" onClick={() => setSaveAsOpen(false)}>
              Cancel
            </Button>
            <Button variant="emerald" loading={savingAs} onClick={() => void handleSaveAs()}>
              Create Copy
            </Button>
          </>
        }
      >
        <Input
          label="New PO Reference"
          value={saveAsRef}
          onChange={(e) => setSaveAsRef(e.target.value)}
          placeholder="e.g., AMOGE/PO/2026-042"
        />
      </Dialog>
    </div>
  );
}
