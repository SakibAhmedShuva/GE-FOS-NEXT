'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Search, X, Plus, Check, Copy, ExternalLink } from 'lucide-react';
import { Badge, Button, Input, Select, useToast } from '@/components/ui/primitives';
import { apiFetch } from '@/lib/api-client';
import { formatMoney, stripHtmlTags } from '@/lib/amoge-format';
import type { CatalogItem, DocumentItem } from '@/lib/types';

export function CatalogDrawer({
  open,
  onClose,
  defaultSection,
  isAdmin,
  onInsert,
}: {
  open: boolean;
  onClose: () => void;
  defaultSection?: string;
  isAdmin: boolean;
  onInsert?: (items: Array<Omit<DocumentItem, 'id' | 'sortOrder'>>) => void;
}) {
  const { notify } = useToast();
  const isInsertMode = Boolean(onInsert);

  const [query, setQuery] = useState('');
  const [source, setSource] = useState<'all' | 'foreign' | 'local'>('all');
  const [category, setCategory] = useState('');
  const [make, setMake] = useState('');
  const [approvals, setApprovals] = useState('');
  const [model, setModel] = useState('');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [sort, setSort] = useState<'relevance' | 'price_asc' | 'price_desc' | 'newest'>('relevance');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [results, setResults] = useState<CatalogItem[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Multi-select state preserved across searches until inserted/cleared
  const [selected, setSelected] = useState<Record<string, { item: CatalogItem; qty: number }>>({});

  // Close drawer on Escape key even when cursor is inside an input
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  const runSearch = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set('q', query.trim());
      if (source !== 'all') params.set('source', source);
      if (category) params.set('category', category);
      if (make.trim()) params.set('make', make.trim());
      if (approvals.trim()) params.set('approvals', approvals.trim());
      if (model.trim()) params.set('model', model.trim());
      if (minPrice.trim()) params.set('minPrice', minPrice.trim());
      if (maxPrice.trim()) params.set('maxPrice', maxPrice.trim());
      if (sort !== 'relevance') params.set('sort', sort);
      const data = await apiFetch<{ items: CatalogItem[] }>(`/api/catalog/search?${params.toString()}`);
      setResults(data.items || []);
    } catch (err) {
      setResults([]);
      setErrorMsg(err instanceof Error ? err.message : 'Failed to search price list.');
    } finally {
      setLoading(false);
    }
  }, [query, source, category, make, approvals, model, minPrice, maxPrice, sort]);

  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => {
      void runSearch();
    }, 220);
    return () => window.clearTimeout(t);
  }, [open, runSearch]);

  if (!open) return null;

  const selectedEntries = Object.values(selected);

  function toggleItem(item: CatalogItem) {
    setSelected((prev) => {
      const next = { ...prev };
      if (next[item.id]) {
        delete next[item.id];
      } else {
        next[item.id] = { item, qty: 1 };
      }
      return next;
    });
  }

  function updateQty(itemId: string, qty: number) {
    setSelected((prev) => {
      if (!prev[itemId]) return prev;
      return {
        ...prev,
        [itemId]: { ...prev[itemId], qty: Math.max(0.001, qty) },
      };
    });
  }

  function handleInsert() {
    if (!onInsert || selectedEntries.length === 0) return;
    const mapped: Array<Omit<DocumentItem, 'id' | 'sortOrder'>> = selectedEntries.map(({ item, qty }) => {
      const effectiveOfferUsd =
        item.pricingRule === 'half_list_fd' ? item.offerPrice / 2 : item.offerPrice;
      return {
        sectionName: defaultSection || 'Section 1: Primary Equipment',
        catalogItemId: item.id,
        itemCode: item.itemCode || item.model,
        descriptionHtml: item.descriptionHtml || item.descriptionText,
        hsCode: item.hsCode || '',
        origin: item.origin || 'UAE',
        netWeightKg: item.netWeightKg,
        qty,
        unit: item.unit || 'Nos',
        ...(isAdmin && typeof item.poPrice === 'number' ? { poUnitUsd: item.poPrice } : {}),
        foreignUnitUsd: item.source === 'foreign' ? effectiveOfferUsd : 0,
        localUnitBdt: item.source === 'local' ? item.offerPrice : 0,
        installUnitBdt: item.installPrice || 0,
        markupPct: 0,
        deliveredQty: 0,
      };
    });
    onInsert(mapped);
    setSelected({});
  }

  async function handleCopyPrice(item: CatalogItem) {
    const effectivePrice =
      item.source === 'foreign'
        ? formatMoney(
            item.pricingRule === 'half_list_fd' ? item.offerPrice / 2 : item.offerPrice,
            'USD'
          )
        : formatMoney(item.offerPrice, 'BDT');
    const summary = `${item.model || item.itemCode} — ${stripHtmlTags(
      item.descriptionText || item.descriptionHtml
    )} | ${effectivePrice} / ${item.unit}`;
    try {
      await navigator.clipboard.writeText(summary);
      setCopiedId(item.id);
      notify({ title: 'Copied to clipboard', description: item.model || item.itemCode, kind: 'success' });
      window.setTimeout(() => setCopiedId((prev) => (prev === item.id ? null : prev)), 1500);
    } catch {
      notify({ title: 'Could not copy', kind: 'error' });
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-full w-full max-w-3xl flex-col border-l border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-[#0b1f3a] px-5 py-3.5 text-white">
          <div>
            <h2 className="text-sm font-semibold">
              {isInsertMode ? 'Price List & Catalog Search (⌘K)' : 'AMOGE Price List Search (⌘K)'}
            </h2>
            <p className="text-[11px] text-slate-300">
              {isInsertMode
                ? 'Select multiple SKUs, adjust quantities inline, and insert without losing your search.'
                : 'Search foreign (USD) and local (BDT) equipment prices, models, brands, price range, and H.S. codes.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {!isInsertMode ? (
              <Link
                href="/price-list"
                onClick={onClose}
                className="inline-flex items-center gap-1 rounded-md border border-white/20 bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-white/20"
              >
                Full Page
                <ExternalLink className="h-3 w-3" />
              </Link>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              title="Close (Esc)"
              className="rounded p-1 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
              aria-label="Close price list search"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="space-y-2 border-b border-slate-200 bg-slate-50 px-5 py-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
            <Input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by item name, model, H.S. code, or description (e.g., 2hr fire door, smoke detector)..."
              className="pl-9"
            />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Select
              value={source}
              onChange={(e) => setSource(e.target.value as 'all' | 'foreign' | 'local')}
              options={[
                { value: 'all', label: 'Foreign + Local' },
                { value: 'foreign', label: 'Foreign (USD)' },
                { value: 'local', label: 'Local (BDT)' },
              ]}
            />
            <Select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              options={[
                { value: '', label: 'All Categories' },
                { value: 'FDS', label: 'FDS' },
                { value: 'FPS', label: 'FPS' },
                { value: 'FD', label: 'FD (Fire Door)' },
                { value: 'FC', label: 'FC (Fire Curtain)' },
                { value: 'MISC', label: 'MISC' },
              ]}
            />
            <Input
              placeholder="Make / Brand"
              value={make}
              onChange={(e) => setMake(e.target.value)}
            />
            <Input
              placeholder="Model"
              value={model}
              onChange={(e) => setModel(e.target.value)}
            />
            <Input
              placeholder="Approvals (UL/FM)"
              value={approvals}
              onChange={(e) => setApprovals(e.target.value)}
            />
            <Input
              type="number"
              min="0"
              step="any"
              placeholder="Min Price"
              value={minPrice}
              onChange={(e) => setMinPrice(e.target.value)}
            />
            <Input
              type="number"
              min="0"
              step="any"
              placeholder="Max Price"
              value={maxPrice}
              onChange={(e) => setMaxPrice(e.target.value)}
            />
            <Select
              value={sort}
              onChange={(e) =>
                setSort(e.target.value as 'relevance' | 'price_asc' | 'price_desc' | 'newest')
              }
              options={[
                { value: 'relevance', label: 'Sort: Best Match' },
                { value: 'price_asc', label: 'Price: Low → High' },
                { value: 'price_desc', label: 'Price: High → Low' },
                { value: 'newest', label: 'Recently Updated' },
              ]}
            />
          </div>
        </div>

        {/* Results List */}
        <div className="workbench-scroll flex-1 divide-y divide-slate-100 overflow-y-auto px-5 py-2">
          {errorMsg ? (
            <div className="my-3 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {errorMsg}
            </div>
          ) : null}
          {loading ? (
            <p className="py-10 text-center text-xs text-slate-500">Searching AMOGE price list...</p>
          ) : results.length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500">
              No price list items matched your filters. Try broader keywords.
            </p>
          ) : (
            results.map((item) => {
              const sel = selected[item.id];
              const isChecked = Boolean(sel);
              const effectivePrice =
                item.source === 'foreign'
                  ? formatMoney(
                      item.pricingRule === 'half_list_fd' ? item.offerPrice / 2 : item.offerPrice,
                      'USD'
                    )
                  : formatMoney(item.offerPrice, 'BDT');

              return (
                <div
                  key={item.id}
                  className={`flex items-start gap-3 py-3 transition-colors ${
                    isChecked ? 'bg-emerald-50/60 -mx-5 px-5' : ''
                  }`}
                >
                  {isInsertMode ? (
                    <button
                      type="button"
                      onClick={() => toggleItem(item)}
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border cursor-pointer ${
                        isChecked
                          ? 'border-emerald-600 bg-emerald-600 text-white'
                          : 'border-slate-300 bg-white'
                      }`}
                      aria-label={`Select ${item.itemCode}`}
                    >
                      {isChecked ? <Check className="h-3.5 w-3.5" /> : null}
                    </button>
                  ) : null}

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-xs font-semibold text-[#0b1f3a]">
                        {item.model || item.itemCode}
                      </span>
                      <Badge tone={item.source === 'foreign' ? 'blue' : 'emerald'}>
                        {item.source.toUpperCase()}
                      </Badge>
                      <Badge tone="slate">{item.category}</Badge>
                      {item.hsCode ? (
                        <Badge tone="teal">HS {item.hsCode}</Badge>
                      ) : null}
                      {item.pricingRule === 'half_list_fd' ? (
                        <Badge tone="amber">50% of List Price</Badge>
                      ) : null}
                      {item.isOutdated ? (
                        <span
                          title={item.outdatedReason || 'Outdated price list — confirm latest price'}
                          className="inline-flex items-center rounded border border-red-300 bg-red-600 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white"
                        >
                          OUTDATED
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1 text-xs text-slate-700">
                      {stripHtmlTags(item.descriptionText || item.descriptionHtml)}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500">
                      {item.make || 'N/A'} · Origin: {item.origin || 'UAE'} · Approvals:{' '}
                      {item.approvals || '-'} · Unit: {item.unit}
                      {item.priceDate ? ` · Date: ${item.priceDate}` : ''}
                    </p>
                    {item.isOutdated && item.outdatedReason ? (
                      <p className="mt-0.5 text-[10px] font-semibold text-red-700">
                        ⚠ {item.outdatedReason}
                      </p>
                    ) : null}
                  </div>

                  <div className="flex w-40 shrink-0 flex-col items-end gap-1.5">
                    <div className="text-right">
                      <p className="text-xs font-semibold text-slate-900 tabular-nums">
                        {effectivePrice}
                      </p>
                      {item.installPrice ? (
                        <p className="text-[10px] text-slate-500 tabular-nums">
                          Install: {formatMoney(item.installPrice, 'BDT')}
                        </p>
                      ) : null}
                      {isAdmin && typeof item.poPrice === 'number' ? (
                        <p className="text-[10px] text-amber-700 tabular-nums">
                          PO: {formatMoney(item.poPrice, item.source === 'foreign' ? 'USD' : 'BDT')}
                        </p>
                      ) : null}
                    </div>

                    {isInsertMode ? (
                      sel ? (
                        <div className="flex items-center gap-1">
                          <span className="text-[10px] text-slate-500">Qty</span>
                          <input
                            type="number"
                            min="0.001"
                            step="any"
                            value={sel.qty}
                            onChange={(e) => updateQty(item.id, Number.parseFloat(e.target.value) || 1)}
                            className="h-7 w-16 rounded border border-emerald-400 bg-white px-2 text-center text-xs tabular-nums focus:outline-none focus:ring-1 focus:ring-emerald-600"
                          />
                        </div>
                      ) : null
                    ) : (
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => void handleCopyPrice(item)}
                      >
                        {copiedId === item.id ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-600" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            Copy
                          </>
                        )}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Sticky Footer */}
        {isInsertMode ? (
          <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-3">
            <p className="text-xs text-slate-600">
              <span className="font-semibold text-slate-900">{selectedEntries.length}</span>{' '}
              {selectedEntries.length === 1 ? 'item' : 'items'} selected
            </p>
            <div className="flex items-center gap-2">
              {selectedEntries.length > 0 ? (
                <Button variant="ghost" size="sm" onClick={() => setSelected({})}>
                  Clear Selection
                </Button>
              ) : null}
              <Button
                variant="emerald"
                size="sm"
                disabled={selectedEntries.length === 0}
                onClick={handleInsert}
              >
                <Plus className="h-4 w-4" />
                Insert {selectedEntries.length} {selectedEntries.length === 1 ? 'Item' : 'Items'}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-5 py-2.5 text-xs text-slate-500">
            <span>
              Showing <strong className="text-slate-800">{results.length}</strong> matching items
            </span>
            <span>Press Esc to close</span>
          </div>
        )}
      </div>
    </div>
  );
}
