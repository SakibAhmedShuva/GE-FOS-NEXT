'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Sparkles, UploadCloud, Send, CheckCircle2 } from 'lucide-react';
import { Badge, Button, Card, CardHeader, useToast } from '@/components/ui/primitives';
import { apiFetch } from '@/lib/api-client';
import { formatMoney } from '@/lib/amoge-format';
import type { CopilotParsedLine, DocumentRecord } from '@/lib/types';

export default function CopilotPage() {
  const router = useRouter();
  const { notify } = useToast();

  const [file, setFile] = useState<File | null>(null);
  const [parsing, setParsing] = useState(false);
  const [sending, setSending] = useState(false);
  const [lines, setLines] = useState<CopilotParsedLine[]>([]);

  async function handleParse() {
    if (!file) {
      notify({ title: 'Select a PDF or Excel file first', kind: 'warning' });
      return;
    }
    setParsing(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiFetch<{ lines: CopilotParsedLine[] }>('/api/copilot/parse', {
        method: 'POST',
        body: formData,
      });
      setLines((res.lines || []).map((l) => ({ ...l, selected: true })));
      notify({
        title: `Extracted ${res.lines?.length || 0} line items`,
        description: 'Review match confidence badges before sending to BOQ Workbench.',
        kind: 'success',
      });
    } catch (err) {
      notify({
        title: 'Parse failed',
        description: err instanceof Error ? err.message : 'Unable to parse file.',
        kind: 'error',
      });
    } finally {
      setParsing(false);
    }
  }

  function toggleRow(id: string) {
    setLines((prev) => prev.map((l) => (l.id === id ? { ...l, selected: !l.selected } : l)));
  }

  async function handleSendToWorkbench() {
    const selected = lines.filter((l) => l.selected);
    if (selected.length === 0) return;
    setSending(true);
    try {
      const res = await apiFetch<{ document: DocumentRecord }>('/api/documents/from-copilot', {
        method: 'POST',
        body: JSON.stringify({
          sourceFilename: file?.name || 'Copilot RFQ',
          items: selected.map((l) => ({
            sectionName: 'Section 1: Copilot Extracted Items',
            catalogItemId: l.matchedCatalogItemId || null,
            itemCode: l.matchedItemCode || l.model || '',
            descriptionHtml: l.description,
            hsCode: l.hsCode || '',
            origin: l.origin || 'UAE',
            qty: l.qty || 1,
            unit: l.unit || 'Nos',
            foreignUnitUsd: l.matchedOfferPrice ?? l.extractedUnitPrice ?? 0,
            localUnitBdt: 0,
            installUnitBdt: 0,
          })),
        }),
      });
      notify({ title: `Sent ${selected.length} items to BOQ Workbench`, kind: 'success' });
      router.push(`/offers/${res.document.id}`);
    } catch (err) {
      notify({
        title: 'Could not create Offer',
        description: err instanceof Error ? err.message : 'Please try again.',
        kind: 'error',
      });
    } finally {
      setSending(false);
    }
  }

  const selectedCount = lines.filter((l) => l.selected).length;

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-emerald-600" />
            <h1 className="text-xl font-bold tracking-tight text-[#0b1f3a]">AMOGE Copilot</h1>
          </div>
          <p className="text-xs text-slate-500">
            Upload a client RFQ Excel BOQ or vendor NAFFCO PDF quote → extract structured items with confidence badges → 1-click send to BOQ Workbench.
          </p>
        </div>
        {selectedCount > 0 ? (
          <Button variant="emerald" loading={sending} onClick={() => void handleSendToWorkbench()}>
            <Send className="h-4 w-4" />
            Send {selectedCount} Items to BOQ Workbench
          </Button>
        ) : null}
      </div>

      {/* Upload Dropzone */}
      <Card className="border-dashed border-2 border-slate-300 bg-white p-8 text-center">
        <UploadCloud className="mx-auto mb-3 h-10 w-10 text-teal-600" />
        <p className="text-sm font-semibold text-slate-900">
          Upload PDF / XLSX / CSV RFQ or NAFFCO Quote
        </p>
        <p className="mt-1 text-xs text-slate-500">
          Max 15 MB · PDF, Excel, or CSV · Automatically matched against the AMOGE catalog
        </p>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
          <input
            type="file"
            accept=".pdf,.xlsx,.xls,.csv"
            onChange={(e) => setFile(e.target.files?.[0] || null)}
            className="text-xs text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-slate-800 hover:file:bg-slate-200"
          />
          <Button variant="primary" size="sm" loading={parsing} disabled={!file} onClick={() => void handleParse()}>
            <Sparkles className="h-3.5 w-3.5" />
            Parse &amp; Match Catalog
          </Button>
        </div>
      </Card>

      {/* Extracted Items Table */}
      {lines.length > 0 ? (
        <Card className="overflow-hidden">
          <CardHeader
            title={`Extracted Line Items (${lines.length})`}
            subtitle="Green = high confidence match · Amber = review recommended · Red = manual match needed"
          />
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-[#0b1f3a] text-white">
                <tr>
                  <th className="w-10 px-2 py-2.5 text-center font-semibold">Pick</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Description &amp; Model</th>
                  <th className="w-24 px-2 py-2.5 text-center font-semibold">Confidence</th>
                  <th className="w-20 px-2 py-2.5 text-center font-semibold">Qty</th>
                  <th className="w-16 px-2 py-2.5 text-center font-semibold">Unit</th>
                  <th className="w-28 px-2 py-2.5 text-left font-semibold">H.S. Code</th>
                  <th className="w-28 px-3 py-2.5 text-right font-semibold">Rate (USD)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {lines.map((line) => (
                  <tr key={line.id} className={line.selected ? 'bg-emerald-50/30' : ''}>
                    <td className="px-2 py-2 text-center">
                      <input
                        type="checkbox"
                        checked={line.selected}
                        onChange={() => toggleRow(line.id)}
                        className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                      />
                    </td>
                    <td className="px-3 py-2 text-left">
                      <p className="font-medium text-slate-900">{line.description}</p>
                      <p className="text-[11px] text-slate-500">
                        {line.model ? `Model: ${line.model}` : 'No model detected'}
                        {line.matchedItemCode ? ` · Matched SKU: ${line.matchedItemCode}` : ''}
                      </p>
                    </td>
                    <td className="px-2 py-2 text-center">
                      <Badge
                        tone={
                          line.confidence === 'high'
                            ? 'emerald'
                            : line.confidence === 'medium'
                            ? 'amber'
                            : 'rose'
                        }
                      >
                        <CheckCircle2 className="mr-1 h-3 w-3" />
                        {Math.round(line.confidenceScore * 100)}%
                      </Badge>
                    </td>
                    <td className="px-2 py-2 text-center tabular-nums">{line.qty}</td>
                    <td className="px-2 py-2 text-center">{line.unit}</td>
                    <td className="px-2 py-2 font-mono text-[11px] text-slate-600">
                      {line.hsCode || '-'}
                    </td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">
                      {formatMoney(line.matchedOfferPrice ?? line.extractedUnitPrice ?? 0, 'USD')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
