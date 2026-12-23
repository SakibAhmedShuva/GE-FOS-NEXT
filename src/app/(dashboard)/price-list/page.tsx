'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Search, Tag, Copy, Check, RotateCcw } from 'lucide-react';
import { Badge, Button, Card, Input, Select, useToast } from '@/components/ui/primitives';
import { apiFetch } from '@/lib/api-client';
import { formatMoney, stripHtmlTags } from '@/lib/amoge-format';
import type { CatalogItem } from '@/lib/types';

export default function PriceListPage() {
  const { notify } = useToast();

  const [query, setQuery] = useState('');
  const [source, setSource] = useState<'all' | 'foreign' | 'local'>('all');
  const [category, setCategory] = useState('');
  const [make, setMake] = useState('');
  const [approvals, setApprovals] = useState('');
  const [model, setModel] = useState('');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [sort, setSort] = useState<'relevance' | 'price_asc' | 'price_desc' | 'newest'>('relevance');
  const [freshness, setFreshness] = useState<'all' | 'fresh' | 'outdated'>('all');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const hasFilters = Boolean(
    query.trim() ||
      source !== 'all' ||
      category ||
      make.trim() ||
      approvals.trim() ||
      model.trim() ||
      minPrice.trim() ||
      maxPrice.trim() ||
      freshness !== 'all' ||
      sort !== 'relevance'
  );

  const showPoColumn = items.some((it) => typeof it.poPrice === 'number');

  const runSearch = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams();
      params.set('limit', '200');
      if (query.trim()) params.set('q', query.trim());
      if (source !== 'all') params.set('source', source);
      if (category) params.set('category', category);
      if (make.trim()) params.set('make', make.trim());
      if (approvals.trim()) params.set('approvals', approvals.trim());
      if (model.trim()) params.set('model', model.trim());
      if (minPrice.trim()) params.set('minPrice', minPrice.trim());
      if (maxPrice.trim()) params.set('maxPrice', maxPrice.trim());
      if (freshness !== 'all') params.set('freshness', freshness);
      if (sort !== 'relevance') params.set('sort', sort);
      const res = await apiFetch<{ items: CatalogItem[]; total?: number }>(`/api/catalog/search?${params.toString()}`);
      const list = res.items || [];
      setItems(list);
      setTotalCount(typeof res.total === 'number' ? res.total : list.length);
    } catch (err) {
      setItems([]);
      setTotalCount(0);
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load price list.');
    } finally {
      setLoading(false);
    }
  }, [query, source, category, make, approvals, model, minPrice, maxPrice, freshness, sort]);

  useEffect(() => {
    const t = window.setTimeout(() => void runSearch(), 220);
    return () => window.clearTimeout(t);
  }, [runSearch]);

  function clearFilters() {
    setQuery('');
    setSource('all');
    setCategory('');
    setMake('');
    setApprovals('');
    setModel('');
    setMinPrice('');
    setMaxPrice('');
    setFreshness('all');
    setSort('relevance');
  }

  async function handleCopy(item: CatalogItem) {
    const effectiveOffer =
      item.pricingRule === 'half_list_fd' ? item.offerPrice / 2 : item.offerPrice;
    const priceStr = formatMoney(effectiveOffer, item.source === 'foreign' ? 'USD' : 'BDT');
    const summary = `${item.model || item.itemCode} — ${stripHtmlTags(
      item.descriptionText || item.descriptionHtml
    )} | ${priceStr} / ${item.unit}`;
    try {
      await navigator.clipboard.writeText(summary);
      setCopiedId(item.id);
      notify({ title: 'Copied price item', description: item.model || item.itemCode, kind: 'success' });
      window.setTimeout(() => setCopiedId((prev) => (prev === item.id ? null : prev)), 1500);
    } catch {
      notify({ title: 'Could not copy', kind: 'error' });
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Tag className="h-5 w-5 text-[#0b1f3a]" />
            <h1 className="text-xl font-bold tracking-tight text-[#0b1f3a]">Price List Search</h1>
          </div>
          <p className="text-xs text-slate-500">
            Search AMOGE foreign (USD) and local (BDT) equipment prices, models, brands, approvals, price range, and H.S. codes.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone="slate">
            {loading
              ? 'Searching...'
              : totalCount > items.length
              ? `Showing ${items.length} of ${totalCount} items`
              : `${totalCount} ${totalCount === 1 ? 'item' : 'items'}`}
          </Badge>
          {hasFilters ? (
            <Button variant="outline" size="sm" onClick={clearFilters}>
              <RotateCcw className="h-3.5 w-3.5" />
              Clear Filters
            </Button>
          ) : null}
        </div>
      </div>

      {/* Search & Filter Bar */}
      <Card className="space-y-2.5 p-3.5">
        <div className="relative">
          <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
          <Input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by item name, model, SKU, brand, H.S. code, or description (e.g., 2hr fire door, smoke detector)..."
            className="pl-9"
          />
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-9">
          <Select
            value={freshness}
            onChange={(e) => setFreshness(e.target.value as 'all' | 'fresh' | 'outdated')}
            options={[
              { value: 'all', label: 'All Dates' },
              { value: 'fresh', label: 'Fresh Only' },
              { value: 'outdated', label: 'Outdated Only' },
            ]}
          />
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
            placeholder="Approvals (UL/FM)"
            value={approvals}
            onChange={(e) => setApprovals(e.target.value)}
          />
          <Input
            placeholder="Model / SKU"
            value={model}
            onChange={(e) => setModel(e.target.value)}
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
      </Card>

      {errorMsg ? (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700">
          {errorMsg}
        </div>
      ) : null}

      {/* Results Table */}
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-[#0b1f3a] text-white">
              <tr>
                <th className="px-3 py-2.5 text-left font-semibold">SKU / Model</th>
                <th className="px-3 py-2.5 text-left font-semibold">Type</th>
                <th className="px-3 py-2.5 text-left font-semibold">Description</th>
                <th className="px-3 py-2.5 text-left font-semibold">Make / Origin</th>
                <th className="px-3 py-2.5 text-left font-semibold">H.S. Code</th>
                <th className="px-3 py-2.5 text-center font-semibold">Unit</th>
                {showPoColumn ? (
                  <th className="px-3 py-2.5 text-right font-semibold">PO Cost</th>
                ) : null}
                <th className="px-3 py-2.5 text-right font-semibold">Offer Price</th>
                <th className="px-3 py-2.5 text-right font-semibold">Install (BDT)</th>
                <th className="px-3 py-2.5 text-right font-semibold">Copy</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={showPoColumn ? 10 : 9} className="px-4 py-10 text-center text-slate-500">
                    Searching AMOGE price list...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={showPoColumn ? 10 : 9} className="px-4 py-10 text-center text-slate-500">
                    No price list items matched your filters. Try broader keywords.
                  </td>
                </tr>
              ) : (
                items.map((item) => {
                  const currency = item.source === 'foreign' ? 'USD' : 'BDT';
                  const effectiveOffer =
                    item.pricingRule === 'half_list_fd' ? item.offerPrice / 2 : item.offerPrice;
                  return (
                    <tr
                      key={item.id}
                      className={
                        item.isOutdated
                          ? 'bg-rose-50/60 hover:bg-rose-50'
                          : 'hover:bg-slate-50'
                      }
                    >
                      <td className="px-3 py-2.5 align-top">
                        <p className="font-mono font-semibold text-[#0b1f3a]">
                          {item.model || item.itemCode}
                        </p>
                        {item.model && item.itemCode && item.model !== item.itemCode ? (
                          <p className="font-mono text-[10px] text-slate-400">{item.itemCode}</p>
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5 align-top">
                        <div className="flex flex-wrap gap-1">
                          <Badge tone={item.source === 'foreign' ? 'blue' : 'emerald'}>
                            {item.source.toUpperCase()}
                          </Badge>
                          <Badge tone="slate">{item.category}</Badge>
                          {item.isOutdated ? (
                            <span
                              title={item.outdatedReason || 'Outdated price list — confirm latest price before quoting'}
                              className="inline-flex items-center rounded border border-red-300 bg-red-600 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white"
                            >
                              OUTDATED
                            </span>
                          ) : null}
                        </div>
                        {item.priceDate ? (
                          <p className={`mt-1 text-[10px] ${item.isOutdated ? 'font-medium text-red-700' : 'text-slate-400'}`}>
                            {item.priceDate}
                          </p>
                        ) : null}
                      </td>
                      <td className="max-w-md px-3 py-2.5 align-top text-slate-700">
                        <p className="line-clamp-2">
                          {stripHtmlTags(item.descriptionText || item.descriptionHtml)}
                        </p>
                        {item.approvals ? (
                          <p className="mt-0.5 text-[10px] text-slate-500">
                            Approvals: {item.approvals}
                          </p>
                        ) : null}
                        {item.isOutdated && item.outdatedReason ? (
                          <p className="mt-0.5 text-[10px] font-semibold text-red-700">
                            ⚠ {item.outdatedReason}
                          </p>
                        ) : item.sourceFile ? (
                          <p className="mt-0.5 text-[10px] text-slate-400">
                            Source: {item.sourceFile}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5 align-top text-slate-600">
                        <p>{item.make || '-'}</p>
                        <p className="text-[10px] text-slate-400">{item.origin || '-'}</p>
                      </td>
                      <td className="px-3 py-2.5 align-top font-mono text-[11px] text-teal-700">
                        {item.hsCode || '-'}
                      </td>
                      <td className="px-3 py-2.5 text-center align-top text-slate-600">
                        {item.unit}
                      </td>
                      {showPoColumn ? (
                        <td className="px-3 py-2.5 text-right align-top tabular-nums text-amber-800">
                          {typeof item.poPrice === 'number'
                            ? formatMoney(item.poPrice, currency)
                            : '-'}
                        </td>
                      ) : null}
                      <td className="px-3 py-2.5 text-right align-top tabular-nums">
                        <p className="font-semibold text-slate-900">
                          {formatMoney(effectiveOffer, currency)}
                        </p>
                        {item.pricingRule === 'half_list_fd' ? (
                          <span className="text-[10px] font-medium text-amber-700">50% of List</span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5 text-right align-top tabular-nums text-slate-600">
                        {item.installPrice ? formatMoney(item.installPrice, 'BDT') : '-'}
                      </td>
                      <td className="px-3 py-2.5 text-right align-top">
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() => void handleCopy(item)}
                        >
                          {copiedId === item.id ? (
                            <Check className="h-3 w-3 text-emerald-600" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                        </Button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
