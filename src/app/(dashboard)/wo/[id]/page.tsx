'use client';

import React, { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { Save, Plus, Trash2, FileDown, FileSpreadsheet } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Input,
  Textarea,
  useToast,
} from '@/components/ui/primitives';
import { apiFetch, downloadExportUrl } from '@/lib/api-client';
import { amountToWordsAMOGE, formatDateAMOGE, formatMoney } from '@/lib/amoge-format';
import type { DocumentRecord } from '@/lib/types';

interface WoMilestone {
  label: string;
  pct: number;
  amountBdt: number;
  dueDate: string;
}

export default function WorkOrderPage() {
  const params = useParams<{ id: string }>();
  const { notify } = useToast();

  const [doc, setDoc] = useState<DocumentRecord | null>(null);
  const [milestones, setMilestones] = useState<WoMilestone[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiFetch<{ document: DocumentRecord }>(`/api/documents/${params.id}`);
        if (active) {
          setDoc(res.document);
          setMilestones(
            res.document.woMilestones && res.document.woMilestones.length > 0
              ? res.document.woMilestones
              : [
                  { label: 'Mobilization & Advance', pct: 30, amountBdt: 0, dueDate: res.document.issueDate },
                  { label: 'Installation Progress', pct: 40, amountBdt: 0, dueDate: res.document.issueDate },
                  { label: 'Testing & Commissioning Handover', pct: 30, amountBdt: 0, dueDate: res.document.issueDate },
                ]
          );
        }
      } catch (err) {
        notify({
          title: 'Failed to load Work Order',
          description: err instanceof Error ? err.message : 'Error loading WO.',
          kind: 'error',
        });
      }
    })();
    return () => {
      active = false;
    };
  }, [notify, params.id]);

  const totalPct = milestones.reduce((s, m) => s + Number(m.pct || 0), 0);
  const contractTotalBdt = Number(doc?.grandTotalBdt || 0);

  function updateMilestone(idx: number, patch: Partial<WoMilestone>) {
    setMilestones((prev) =>
      prev.map((m, i) => {
        if (i !== idx) return m;
        const next = { ...m, ...patch };
        if (patch.pct !== undefined && contractTotalBdt > 0) {
          next.amountBdt = Math.round((contractTotalBdt * (patch.pct / 100)) * 100) / 100;
        }
        return next;
      })
    );
  }

  async function handleSave() {
    if (!doc) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ document: DocumentRecord }>(`/api/documents/${doc.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ ...doc, woMilestones: milestones }),
      });
      setDoc(res.document);
      notify({ title: 'Work Order saved', kind: 'success' });
    } catch (err) {
      notify({
        title: 'Save failed',
        description: err instanceof Error ? err.message : 'Unable to save WO.',
        kind: 'error',
      });
    } finally {
      setSaving(false);
    }
  }

  if (!doc) {
    return <div className="p-8 text-center text-sm text-slate-500">Loading Work Order...</div>;
  }

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="font-mono text-xl font-bold text-[#0b1f3a]">{doc.fullRef}</h1>
            <Badge tone="blue">WORK ORDER</Badge>
          </div>
          <p className="text-xs text-slate-500">
            Issue Date: {formatDateAMOGE(doc.issueDate)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="emerald" size="sm" loading={saving} onClick={() => void handleSave()}>
            <Save className="h-3.5 w-3.5" />
            Save WO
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
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Input
            label="Subcontractor / Vendor Name"
            value={doc.subcontractorName || ''}
            onChange={(e) => setDoc({ ...doc, subcontractorName: e.target.value })}
            placeholder="Subcontractor legal name"
          />
          <Input
            label="Issue Date"
            type="date"
            value={doc.issueDate}
            onChange={(e) => setDoc({ ...doc, issueDate: e.target.value })}
          />
          <Input
            label="Total Contract Value (BDT)"
            type="number"
            step="0.01"
            value={doc.grandTotalBdt}
            onChange={(e) =>
              setDoc({ ...doc, grandTotalBdt: Number.parseFloat(e.target.value) || 0 })
            }
          />
        </div>
        <div className="mt-3">
          <Textarea
            label="Scope of Work & Site Notes"
            rows={3}
            value={doc.notes || ''}
            onChange={(e) => setDoc({ ...doc, notes: e.target.value })}
            placeholder="Describe installation scope, safety obligations, and handover criteria..."
          />
        </div>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader
          title="Payment Milestones"
          subtitle={`Total milestone allocation: ${totalPct}%`}
          actions={
            <Button
              size="xs"
              variant="outline"
              onClick={() =>
                setMilestones((p) => [
                  ...p,
                  { label: 'New Milestone', pct: 0, amountBdt: 0, dueDate: doc.issueDate },
                ])
              }
            >
              <Plus className="h-3.5 w-3.5" />
              Add Milestone
            </Button>
          }
        />
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2 text-left font-semibold">Milestone</th>
                <th className="w-24 px-2 py-2 text-center font-semibold">%</th>
                <th className="w-36 px-2 py-2 text-right font-semibold">Amount (BDT)</th>
                <th className="w-36 px-2 py-2 text-center font-semibold">Target Date</th>
                <th className="w-10 px-2 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {milestones.map((m, idx) => (
                <tr key={idx}>
                  <td className="px-3 py-2">
                    <input
                      value={m.label}
                      onChange={(e) => updateMilestone(idx, { label: e.target.value })}
                      className="h-8 w-full rounded border border-slate-300 px-2 text-xs"
                    />
                  </td>
                  <td className="px-2 py-2">
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={m.pct}
                      onChange={(e) => updateMilestone(idx, { pct: Number.parseFloat(e.target.value) || 0 })}
                      className="h-8 w-full rounded border border-slate-300 px-2 text-center text-xs tabular-nums"
                    />
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums">
                    {formatMoney(m.amountBdt || (contractTotalBdt * m.pct) / 100, 'BDT')}
                  </td>
                  <td className="px-2 py-2">
                    <input
                      type="date"
                      value={m.dueDate}
                      onChange={(e) => updateMilestone(idx, { dueDate: e.target.value })}
                      className="h-8 w-full rounded border border-slate-300 px-2 text-xs"
                    />
                  </td>
                  <td className="px-2 py-2 text-center">
                    <button
                      type="button"
                      onClick={() => setMilestones((p) => p.filter((_, i) => i !== idx))}
                      className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="border-t border-slate-100 bg-slate-50 px-4 py-2.5 text-xs text-slate-700">
          <strong>In words:</strong> <span>{amountToWordsAMOGE(contractTotalBdt, 'BDT')}</span>
        </div>
      </Card>

      {/* Dual Signature Block Preview */}
      <Card className="p-5">
        <div className="grid grid-cols-1 gap-8 sm:grid-cols-2">
          <div className="border-t border-slate-400 pt-2 text-xs">
            <p className="font-semibold text-slate-900">Issued By (AMOGE)</p>
            <p className="text-slate-500">AMO Green Energy Limited · DOHS Banani, Dhaka-1212</p>
          </div>
          <div className="border-t border-slate-400 pt-2 text-xs">
            <p className="font-semibold text-slate-900">Accepted By (Subcontractor / Vendor)</p>
            <p className="text-slate-500">{doc.subcontractorName || 'Authorized Signatory & Seal'}</p>
          </div>
        </div>
      </Card>
    </div>
  );
}
