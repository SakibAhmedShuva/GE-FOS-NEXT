'use client';

import React, { useState } from 'react';
import { DoorClosed, Plus, X } from 'lucide-react';
import { Badge, Button, Input, Select } from '@/components/ui/primitives';
import { formatMoney } from '@/lib/amoge-format';
import type { DocumentItem } from '@/lib/types';

export function FireDoorDrawer({
  open,
  onClose,
  onInsert,
}: {
  open: boolean;
  onClose: () => void;
  onInsert: (items: Array<Omit<DocumentItem, 'id' | 'sortOrder'>>) => void;
}) {
  const [widthMm, setWidthMm] = useState('1000');
  const [heightMm, setHeightMm] = useState('2100');
  const [rating, setRating] = useState<'UL-120' | 'UL-180'>('UL-120');
  const [leafType, setLeafType] = useState<'single' | 'double'>('single');
  const [qty, setQty] = useState('1');
  const [listPriceUsd, setListPriceUsd] = useState('1800');
  const [vpPriceUsd, setVpPriceUsd] = useState('145');
  const [emdhPriceUsd, setEmdhPriceUsd] = useState('110');
  const [installBdt, setInstallBdt] = useState('18000');
  const [includeAccessories, setIncludeAccessories] = useState(true);

  if (!open) return null;

  const parsedQty = Math.max(1, Number.parseFloat(qty) || 1);
  const parsedList = Math.max(0, Number.parseFloat(listPriceUsd) || 0);
  // NAFFCO Fire Door Rule: actual Supply Unit Price = ListPrice / 2
  const supplyUnitUsd = Math.round((parsedList / 2) * 100) / 100;
  const emdhPerDoor = leafType === 'double' ? 2 : 1;
  const vpPerDoor = 1;
  const ratingLabel = rating === 'UL-120' ? '2-Hour' : '3-Hour';
  const leafLabel = leafType === 'double' ? 'Double Leaf' : 'Single Leaf';

  function handleAdd() {
    const items: Array<Omit<DocumentItem, 'id' | 'sortOrder'>> = [
      {
        sectionName: 'Section 1: Fire Doors (Supply & Installation)',
        itemCode: `FD-${rating}-${leafType === 'double' ? 'DL' : 'SL'}`,
        descriptionHtml: `<b>NAFFCO Fire Rated Steel Door</b> (${leafLabel}, ${widthMm}×${heightMm} mm, ${rating} / ${ratingLabel} Rated) complete with frame, hinges, panic bar/lockset & closer`,
        hsCode: '7308.30.00',
        origin: 'UAE',
        netWeightKg: leafType === 'double' ? 145 : 95,
        qty: parsedQty,
        unit: 'Set',
        foreignUnitUsd: supplyUnitUsd,
        localUnitBdt: 0,
        installUnitBdt: Number.parseFloat(installBdt) || 0,
        markupPct: 0,
        deliveredQty: 0,
      },
    ];

    if (includeAccessories) {
      items.push({
        sectionName: 'Section 1a: Fire Door Accessories',
        itemCode: 'FD-VP',
        descriptionHtml: `Fire Rated Vision Panel (VP) with wired glass & steel beading (${rating})`,
        hsCode: '7005.30.00',
        origin: 'UAE',
        netWeightKg: 8,
        qty: parsedQty * vpPerDoor,
        unit: 'Nos',
        foreignUnitUsd: Number.parseFloat(vpPriceUsd) || 0,
        localUnitBdt: 0,
        installUnitBdt: 0,
        markupPct: 0,
        deliveredQty: 0,
      });
      items.push({
        sectionName: 'Section 1a: Fire Door Accessories',
        itemCode: 'FD-EMDH',
        descriptionHtml: `Electromagnetic Door Holder (EMDH) 24V DC, wall/floor mount`,
        hsCode: '8505.90.00',
        origin: 'UAE',
        netWeightKg: 1.5,
        qty: parsedQty * emdhPerDoor,
        unit: 'Nos',
        foreignUnitUsd: Number.parseFloat(emdhPriceUsd) || 0,
        localUnitBdt: 0,
        installUnitBdt: 0,
        markupPct: 0,
        deliveredQty: 0,
      });
    }

    onInsert(items);
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-[1px]">
      <div className="flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 bg-[#0b1f3a] px-5 py-3.5 text-white">
          <div className="flex items-center gap-2">
            <DoorClosed className="h-4.5 w-4.5 text-emerald-300" />
            <div>
              <h2 className="text-sm font-semibold">NAFFCO Fire Door Quick-Add</h2>
              <p className="text-[11px] text-slate-300">Auto 50% of List Price &amp; VP/EMDH accessories</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
            aria-label="Close Fire Door drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="workbench-scroll flex-1 space-y-4 overflow-y-auto p-5">
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Width (mm)"
              type="number"
              value={widthMm}
              onChange={(e) => setWidthMm(e.target.value)}
            />
            <Input
              label="Height (mm)"
              type="number"
              value={heightMm}
              onChange={(e) => setHeightMm(e.target.value)}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Select
              label="Fire Rating"
              value={rating}
              onChange={(e) => setRating(e.target.value as 'UL-120' | 'UL-180')}
              options={[
                { value: 'UL-120', label: 'UL-120 (2-Hour)' },
                { value: 'UL-180', label: 'UL-180 (3-Hour)' },
              ]}
            />
            <Select
              label="Leaf Type"
              value={leafType}
              onChange={(e) => setLeafType(e.target.value as 'single' | 'double')}
              options={[
                { value: 'single', label: 'Single Leaf (1 VP + 1 EMDH)' },
                { value: 'double', label: 'Double Leaf (1 VP + 2 EMDH)' },
              ]}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Door Qty (Sets)"
              type="number"
              min="1"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
            />
            <Input
              label="NAFFCO List Price (USD)"
              type="number"
              min="0"
              step="0.01"
              value={listPriceUsd}
              onChange={(e) => setListPriceUsd(e.target.value)}
            />
          </div>

          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-emerald-900">Calculated Supply Unit Rate</span>
              <Badge tone="emerald">50% of List Price</Badge>
            </div>
            <p className="mt-1 text-lg font-bold text-emerald-800 tabular-nums">
              {formatMoney(supplyUnitUsd, 'USD')} <span className="text-xs font-normal">/ Set</span>
            </p>
            <p className="mt-1 text-[11px] text-emerald-700">
              Total Door Supply ({parsedQty} Set{parsedQty > 1 ? 's' : ''}):{' '}
              <strong>{formatMoney(supplyUnitUsd * parsedQty, 'USD')}</strong>
            </p>
          </div>

          <Input
            label="Installation Rate per Door (BDT)"
            type="number"
            min="0"
            value={installBdt}
            onChange={(e) => setInstallBdt(e.target.value)}
          />

          <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={includeAccessories}
              onChange={(e) => setIncludeAccessories(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-emerald-600"
            />
            Auto-attach {parsedQty * vpPerDoor}× VP &amp; {parsedQty * emdhPerDoor}× EMDH accessories
          </label>

          {includeAccessories ? (
            <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <Input
                label="VP Unit Price (USD)"
                type="number"
                value={vpPriceUsd}
                onChange={(e) => setVpPriceUsd(e.target.value)}
              />
              <Input
                label="EMDH Unit Price (USD)"
                type="number"
                value={emdhPriceUsd}
                onChange={(e) => setEmdhPriceUsd(e.target.value)}
              />
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <Button variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="emerald" size="sm" onClick={handleAdd}>
            <Plus className="h-4 w-4" />
            Add Fire Door {includeAccessories ? '+ Accessories' : ''}
          </Button>
        </div>
      </div>
    </div>
  );
}
