'use client';

import React, { useMemo, useState } from 'react';
import { ClipboardPaste, CheckCircle2 } from 'lucide-react';
import { Button, Dialog, Input, Select, Textarea } from '@/components/ui/primitives';
import type { DocumentItem } from '@/lib/types';

type MappedField =
  | 'ignore'
  | 'itemCode'
  | 'descriptionHtml'
  | 'qty'
  | 'unit'
  | 'foreignUnitUsd'
  | 'localUnitBdt'
  | 'installUnitBdt'
  | 'hsCode'
  | 'origin';

const FIELD_OPTIONS: Array<{ value: MappedField; label: string }> = [
  { value: 'ignore', label: 'Ignore Column' },
  { value: 'itemCode', label: 'Item Code / Model' },
  { value: 'descriptionHtml', label: 'Description' },
  { value: 'qty', label: 'Qty (decimal ok)' },
  { value: 'unit', label: 'Unit' },
  { value: 'foreignUnitUsd', label: 'Foreign Rate (USD)' },
  { value: 'localUnitBdt', label: 'Local Supply (BDT)' },
  { value: 'installUnitBdt', label: 'Install Rate (BDT)' },
  { value: 'hsCode', label: 'H.S. Code' },
  { value: 'origin', label: 'Origin' },
];

function parseTabular(raw: string): string[][] {
  if (!raw.trim()) return [];
  // Detect TSV vs CSV outside quotes
  const delim = raw.includes('\t') ? '\t' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (raw[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && raw[i + 1] === '\n') i += 1;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  return rows;
}

function parseNumber(val: string | undefined): number {
  if (!val) return 0;
  const cleaned = val.replace(/[^0-9.-]/g, '');
  const num = Number.parseFloat(cleaned);
  return Number.isFinite(num) ? num : 0;
}

export function ExcelPasteModal({
  open,
  onClose,
  defaultSection,
  onInsert,
}: {
  open: boolean;
  onClose: () => void;
  defaultSection: string;
  onInsert: (items: Array<Omit<DocumentItem, 'id' | 'sortOrder'>>) => void;
}) {
  const [rawText, setRawText] = useState('');
  const [sectionName, setSectionName] = useState(defaultSection);
  const [skipHeader, setSkipHeader] = useState(false);

  const rows = useMemo(() => parseTabular(rawText), [rawText]);
  const colCount = useMemo(
    () => rows.reduce((max, r) => Math.max(max, r.length), 0),
    [rows]
  );

  const [mapping, setMapping] = useState<Record<number, MappedField>>({
    0: 'descriptionHtml',
    1: 'qty',
    2: 'unit',
    3: 'foreignUnitUsd',
    4: 'hsCode',
  });

  const dataRows = skipHeader ? rows.slice(1) : rows;

  const previewItems = useMemo(() => {
    return dataRows.map((row) => {
      const draft: Omit<DocumentItem, 'id' | 'sortOrder'> = {
        sectionName: sectionName.trim() || 'Section 1: Primary Equipment',
        itemCode: '',
        descriptionHtml: '',
        hsCode: '',
        origin: 'UAE',
        netWeightKg: null,
        qty: 1,
        unit: 'Nos',
        foreignUnitUsd: 0,
        localUnitBdt: 0,
        installUnitBdt: 0,
        markupPct: 0,
        deliveredQty: 0,
      };
      row.forEach((cell, colIdx) => {
        const target = mapping[colIdx] || 'ignore';
        if (target === 'itemCode') draft.itemCode = cell;
        else if (target === 'descriptionHtml') draft.descriptionHtml = cell;
        else if (target === 'qty') draft.qty = parseNumber(cell) || 1;
        else if (target === 'unit') draft.unit = cell || 'Nos';
        else if (target === 'foreignUnitUsd') draft.foreignUnitUsd = parseNumber(cell);
        else if (target === 'localUnitBdt') draft.localUnitBdt = parseNumber(cell);
        else if (target === 'installUnitBdt') draft.installUnitBdt = parseNumber(cell);
        else if (target === 'hsCode') draft.hsCode = cell;
        else if (target === 'origin') draft.origin = cell || 'UAE';
      });
      return draft;
    });
  }, [dataRows, mapping, sectionName]);

  function handleInsert() {
    if (previewItems.length === 0) return;
    onInsert(previewItems);
    setRawText('');
    onClose();
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          <ClipboardPaste className="h-4 w-4 text-emerald-600" />
          Multi-Row Excel / NAFFCO Quote Paste
        </span>
      }
      subtitle="Paste rows copied directly from Excel, Google Sheets, or NAFFCO quotes."
      maxWidth="max-w-4xl"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="emerald"
            disabled={previewItems.length === 0}
            onClick={handleInsert}
          >
            <CheckCircle2 className="h-4 w-4" />
            Insert {previewItems.length} {previewItems.length === 1 ? 'Row' : 'Rows'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input
            label="Target BOQ Section"
            value={sectionName}
            onChange={(e) => setSectionName(e.target.value)}
            placeholder="Section 1: Primary Equipment"
          />
          <label className="mt-6 flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={skipHeader}
              onChange={(e) => setSkipHeader(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-emerald-600"
            />
            First pasted row is a header row (skip it)
          </label>
        </div>

        <Textarea
          label="Paste Excel / CSV Data (Ctrl+V)"
          rows={5}
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
          placeholder={'Addressable Smoke Detector\t24\tNos\t28.50\t8531.10.00\nHorn Strobe\t6\tNos\t42.00\t8512.30.00'}
          className="font-mono text-xs"
        />

        {colCount > 0 ? (
          <div className="space-y-3">
            <p className="text-xs font-semibold text-slate-700">
              Column Mapping ({colCount} columns detected)
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 md:grid-cols-5">
              {Array.from({ length: colCount }).map((_, idx) => (
                <Select
                  key={idx}
                  label={`Col ${idx + 1}`}
                  value={mapping[idx] || 'ignore'}
                  onChange={(e) =>
                    setMapping((prev) => ({
                      ...prev,
                      [idx]: e.target.value as MappedField,
                    }))
                  }
                  options={FIELD_OPTIONS}
                />
              ))}
            </div>

            <div className="overflow-x-auto rounded-md border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-2.5 py-2 text-center font-semibold">SL</th>
                    <th className="px-2.5 py-2 text-left font-semibold">Description</th>
                    <th className="px-2.5 py-2 text-center font-semibold">Qty</th>
                    <th className="px-2.5 py-2 text-center font-semibold">Unit</th>
                    <th className="px-2.5 py-2 text-right font-semibold">USD Rate</th>
                    <th className="px-2.5 py-2 text-left font-semibold">H.S. Code</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {previewItems.slice(0, 12).map((item, idx) => (
                    <tr key={idx}>
                      <td className="px-2.5 py-1.5 text-center text-slate-500">{idx + 1}</td>
                      <td className="px-2.5 py-1.5 text-left text-slate-900">
                        {item.descriptionHtml || '-'}
                      </td>
                      <td className="px-2.5 py-1.5 text-center tabular-nums">{item.qty}</td>
                      <td className="px-2.5 py-1.5 text-center">{item.unit}</td>
                      <td className="px-2.5 py-1.5 text-right tabular-nums">
                        {item.foreignUnitUsd.toFixed(2)}
                      </td>
                      <td className="px-2.5 py-1.5 font-mono text-[11px] text-slate-600">
                        {item.hsCode || '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {previewItems.length > 12 ? (
                <p className="border-t border-slate-100 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-500">
                  Showing first 12 of {previewItems.length} rows. All rows will be inserted.
                </p>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
