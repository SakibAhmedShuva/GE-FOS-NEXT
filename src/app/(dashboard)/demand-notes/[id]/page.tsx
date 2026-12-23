'use client';

import React, { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { Save, FileDown, FileSpreadsheet, Receipt } from 'lucide-react';
import { Badge, Button, Card, CardHeader, Input, Textarea, useToast } from '@/components/ui/primitives';
import { apiFetch, downloadExportUrl } from '@/lib/api-client';
import { amountToWordsAMOGE, formatDateAMOGE, formatMoney } from '@/lib/amoge-format';
import type { DocumentRecord } from '@/lib/types';

interface DnLedgerRow {
  id: string;
  fullRef: string;
  issueDate: string;
  milestonePct: number;
  amountBdt: number;
  status: string;
}

export default function DemandNotePage() {
  const params = useParams<{ id: string }>();
  const { notify } = useToast();

  const [doc, setDoc] = useState<DocumentRecord | null>(null);
  const [ledger, setLedger] = useState<DnLedgerRow[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiFetch<{ document: DocumentRecord; ledger?: DnLedgerRow[] }>(
          `/api/documents/${params.id}`
        );
        if (active) {
          setDoc(res.document);
          setLedger(res.ledger || []);
        }
      } catch (err) {
        notify({
          title: 'Failed to load Demand Note',
          description: err instanceof Error ? err.message : 'Unable to fetch DN.',
          kind: 'error',
        });
      }
    })();
    return () => {
      active = false;
    };
  }, [notify, params.id]);

  async function handleSave() {
    if (!doc) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ document: DocumentRecord }>(`/api/documents/${doc.id}`, {
        method: 'PATCH',
        body: JSON.stringify(doc),
      });
      setDoc(res.document);
      notify({ title: 'Demand Note saved & ledger updated', kind: 'success' });
    } catch (err) {
      notify({
        title: 'Save failed',
        description: err instanceof Error ? err.message : 'Unable to save DN.',
        kind: 'error',
      });
    } finally {
      setSaving(false);
    }
  }

  if (!doc) {
    return <div className="p-8 text-center text-sm text-slate-500">Loading Demand Note...</div>;
  }

  const billAmount = Number(doc.dnBillAmountBdt ?? doc.grandTotalBdt ?? 0);

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Receipt className="h-5 w-5 text-teal-600" />
            <h1 className="font-mono text-xl font-bold text-[#0b1f3a]">{doc.fullRef}</h1>
            <Badge tone="teal">DEMAND NOTE · RUNNING BILL</Badge>
          </div>
          <p className="text-xs text-slate-500">
            Issue Date: {formatDateAMOGE(doc.issueDate)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="emerald" size="sm" loading={saving} onClick={() => void handleSave()}>
            <Save className="h-3.5 w-3.5" />
            Save DN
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
            Ledger XLSX
          </Button>
        </div>
      </div>

      <Card className="p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <Input
            label="Running Bill No."
            value={doc.dnBillNo || doc.fullRef}
            onChange={(e) => setDoc({ ...doc, dnBillNo: e.target.value })}
          />
          <Input
            label="Issue Date"
            type="date"
            value={doc.issueDate}
            onChange={(e) => setDoc({ ...doc, issueDate: e.target.value })}
          />
          <Input
            label="Milestone %"
            type="number"
            min="0"
            max="100"
            value={doc.dnMilestonePct ?? 0}
            onChange={(e) =>
              setDoc({ ...doc, dnMilestonePct: Number.parseFloat(e.target.value) || 0 })
            }
          />
          <Input
            label="Bill Amount (BDT)"
            type="number"
            step="0.01"
            value={billAmount}
            onChange={(e) =>
              setDoc({
                ...doc,
                dnBillAmountBdt: Number.parseFloat(e.target.value) || 0,
                grandTotalBdt: Number.parseFloat(e.target.value) || 0,
              })
            }
          />
        </div>
        <div className="mt-3">
          <Textarea
            label="Billing Justification / Reference"
            rows={2}
            value={doc.notes || ''}
            onChange={(e) => setDoc({ ...doc, notes: e.target.value })}
            placeholder="Linked PO/WO reference, work completion certificate details..."
          />
        </div>
        <p className="mt-3 text-xs text-slate-700">
          <strong>In words:</strong> <span>{amountToWordsAMOGE(billAmount, 'BDT')}</span>
        </p>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader title="DN Summary Ledger" subtitle="History of Demand Notes billed for this project." />
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2.5 text-left font-semibold">Running Bill Ref</th>
                <th className="px-4 py-2.5 text-center font-semibold">Date</th>
                <th className="px-4 py-2.5 text-center font-semibold">Milestone %</th>
                <th className="px-4 py-2.5 text-right font-semibold">Amount (BDT)</th>
                <th className="px-4 py-2.5 text-center font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {ledger.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                    No prior Demand Notes recorded for this project.
                  </td>
                </tr>
              ) : (
                ledger.map((row) => (
                  <tr key={row.id}>
                    <td className="px-4 py-2.5 font-mono font-semibold text-[#0b1f3a]">{row.fullRef}</td>
                    <td className="px-4 py-2.5 text-center text-slate-600">{formatDateAMOGE(row.issueDate)}</td>
                    <td className="px-4 py-2.5 text-center tabular-nums">{row.milestonePct}%</td>
                    <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                      {formatMoney(row.amountBdt, 'BDT')}
                    </td>
                    <td className="px-4 py-2.5 text-center">
                      <Badge tone={row.status === 'sent' ? 'emerald' : 'slate'}>
                        {row.status.toUpperCase()}
                      </Badge>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
