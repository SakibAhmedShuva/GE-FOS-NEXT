'use client';

import React, { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { Save, Truck, FileDown, FileSpreadsheet } from 'lucide-react';
import { Badge, Button, Card, CardHeader, Input, useToast } from '@/components/ui/primitives';
import { apiFetch, downloadExportUrl } from '@/lib/api-client';
import { formatDateAMOGE, formatQty, renderSafeRichText } from '@/lib/amoge-format';
import type { DocumentItem, DocumentRecord } from '@/lib/types';

export default function DeliveryChallanPage() {
  const params = useParams<{ id: string }>();
  const { notify } = useToast();

  const [doc, setDoc] = useState<DocumentRecord | null>(null);
  const [items, setItems] = useState<DocumentItem[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiFetch<{ document: DocumentRecord }>(`/api/documents/${params.id}`);
        if (active) {
          // Never overwrite a loaded challan's saved reference number (fixes legacy challan.js:857 race)
          setDoc(res.document);
          setItems(res.document.items || []);
        }
      } catch (err) {
        notify({
          title: 'Failed to load Delivery Challan',
          description: err instanceof Error ? err.message : 'Unable to fetch challan.',
          kind: 'error',
        });
      }
    })();
    return () => {
      active = false;
    };
  }, [notify, params.id]);

  function updateDeliveringNow(idx: number, val: number) {
    setItems((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const maxRemaining = Math.max(0, Number(item.qty) - Number(item.previouslyDeliveredQty || 0));
        return { ...item, deliveredQty: Math.min(maxRemaining, Math.max(0, val)) };
      })
    );
  }

  async function handleSave() {
    if (!doc) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ document: DocumentRecord }>(`/api/documents/${doc.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ ...doc, items }),
      });
      setDoc(res.document);
      notify({ title: 'Delivery Challan saved', kind: 'success' });
    } catch (err) {
      notify({
        title: 'Save failed',
        description: err instanceof Error ? err.message : 'Error saving challan.',
        kind: 'error',
      });
    } finally {
      setSaving(false);
    }
  }

  if (!doc) {
    return <div className="p-8 text-center text-sm text-slate-500">Loading Delivery Challan...</div>;
  }

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Truck className="h-5 w-5 text-emerald-600" />
            <h1 className="font-mono text-xl font-bold text-[#0b1f3a]">{doc.fullRef}</h1>
            <Badge tone="emerald">DELIVERY CHALLAN</Badge>
          </div>
          <p className="text-xs text-slate-500">
            Issue Date: {formatDateAMOGE(doc.issueDate)} · Partial-delivery tracking enabled
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="emerald" size="sm" loading={saving} onClick={() => void handleSave()}>
            <Save className="h-3.5 w-3.5" />
            Save Challan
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

      <Card className="p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input
            label="Delivery Date"
            type="date"
            value={doc.issueDate}
            onChange={(e) => setDoc({ ...doc, issueDate: e.target.value })}
          />
          <Input
            label="Vehicle / Receiver Notes"
            value={doc.notes || ''}
            onChange={(e) => setDoc({ ...doc, notes: e.target.value })}
            placeholder="Driver name, vehicle plate, receiver contact..."
          />
        </div>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader title="Partial-Delivery Tracking" subtitle="Ordered · Previously Delivered · Delivering Now · Remaining" />
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-[#0b1f3a] text-white">
              <tr>
                <th className="w-10 px-2 py-2.5 text-center font-semibold">SL</th>
                <th className="px-3 py-2.5 text-left font-semibold">Description</th>
                <th className="w-16 px-2 py-2.5 text-center font-semibold">Unit</th>
                <th className="w-24 px-2 py-2.5 text-center font-semibold">Ordered</th>
                <th className="w-28 px-2 py-2.5 text-center font-semibold">Prev. Delivered</th>
                <th className="w-28 px-2 py-2.5 text-center font-semibold">Delivering Now</th>
                <th className="w-24 px-2 py-2.5 text-center font-semibold">Remaining</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {items.map((item, idx) => {
                const ordered = Number(item.qty || 0);
                const prevDel = Number(item.previouslyDeliveredQty || 0);
                const nowDel = Number(item.deliveredQty || 0);
                const remaining = Math.max(0, ordered - prevDel - nowDel);
                return (
                  <tr key={item.id}>
                    <td className="px-2 py-2 text-center font-mono text-slate-500">{idx + 1}</td>
                    <td className="px-3 py-2 text-left text-slate-900">
                      {renderSafeRichText(item.descriptionHtml)}
                    </td>
                    <td className="px-2 py-2 text-center">{item.unit}</td>
                    <td className="px-2 py-2 text-center font-semibold tabular-nums">
                      {formatQty(ordered)}
                    </td>
                    <td className="px-2 py-2 text-center text-slate-500 tabular-nums">
                      {formatQty(prevDel)}
                    </td>
                    <td className="px-2 py-1.5 text-center">
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={nowDel}
                        onChange={(e) =>
                          updateDeliveringNow(idx, Number.parseFloat(e.target.value) || 0)
                        }
                        className="h-8 w-20 rounded border border-emerald-400 bg-emerald-50/40 px-2 text-center text-xs font-semibold tabular-nums"
                      />
                    </td>
                    <td className="px-2 py-2 text-center tabular-nums">
                      <Badge tone={remaining === 0 ? 'emerald' : 'amber'}>
                        {formatQty(remaining)}
                      </Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
