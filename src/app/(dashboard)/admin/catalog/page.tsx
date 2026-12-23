'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Database, Plus, Search, Save } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  Dialog,
  Input,
  Select,
  useToast,
} from '@/components/ui/primitives';
import { apiFetch } from '@/lib/api-client';
import { formatMoney } from '@/lib/amoge-format';
import {
  HS_CODE_SUGGESTIONS,
  type CatalogItem,
  type SystemCategory,
} from '@/lib/types';

export default function AdminCatalogPage() {
  const { notify } = useToast();
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Partial<CatalogItem> | null>(null);
  const [saving, setSaving] = useState(false);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const qs = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
      const res = await apiFetch<{ items: CatalogItem[] }>(`/api/catalog/search${qs}`);
      setItems(res.items || []);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    const t = window.setTimeout(() => void loadCatalog(), 250);
    return () => window.clearTimeout(t);
  }, [loadCatalog]);

  async function handleSave() {
    if (!editing || !editing.itemCode?.trim()) {
      notify({ title: 'Item Code is required', kind: 'warning' });
      return;
    }
    setSaving(true);
    try {
      const method = editing.id ? 'PATCH' : 'POST';
      const url = '/api/catalog';
      await apiFetch(url, { method, body: JSON.stringify(editing) });
      notify({ title: 'Catalog item saved', kind: 'success' });
      setEditing(null);
      void loadCatalog();
    } catch (err) {
      notify({
        title: 'Save failed',
        description: err instanceof Error ? err.message : 'Unable to save catalog item.',
        kind: 'error',
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Database className="h-5 w-5 text-[#0b1f3a]" />
            <h1 className="text-xl font-bold tracking-tight text-[#0b1f3a]">Master Catalog &amp; H.S. Codes</h1>
          </div>
          <p className="text-xs text-slate-500">
            Admin-only product catalog and price list manager.
          </p>
        </div>
        <Button
          variant="emerald"
          size="sm"
          onClick={() =>
            setEditing({
              source: 'foreign',
              category: 'FDS',
              origin: 'UAE',
              unit: 'Nos',
              pricingRule: 'standard',
              poPrice: 0,
              offerPrice: 0,
              installPrice: 0,
            })
          }
        >
          <Plus className="h-4 w-4" />
          Add Catalog SKU
        </Button>
      </div>

      <Card className="p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search SKU, model, brand, H.S. code..."
            className="pl-9"
          />
        </div>
      </Card>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-[#0b1f3a] text-white">
              <tr>
                <th className="px-3 py-2.5 text-left font-semibold">SKU / Model</th>
                <th className="px-3 py-2.5 text-left font-semibold">Category</th>
                <th className="px-3 py-2.5 text-left font-semibold">Description</th>
                <th className="px-3 py-2.5 text-left font-semibold">H.S. Code</th>
                <th className="px-3 py-2.5 text-right font-semibold">PO Cost</th>
                <th className="px-3 py-2.5 text-right font-semibold">Offer Price</th>
                <th className="px-3 py-2.5 text-right font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                    Loading catalog...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                    No catalog items found.
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr
                    key={item.id}
                    className={
                      item.isOutdated
                        ? 'bg-rose-50/60 hover:bg-rose-50'
                        : 'hover:bg-slate-50'
                    }
                  >
                    <td className="px-3 py-2 font-mono font-semibold text-[#0b1f3a]">
                      {item.itemCode}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap items-center gap-1">
                        <Badge tone="navy">{item.category}</Badge>
                        {item.isOutdated ? (
                          <span className="inline-flex items-center rounded border border-red-300 bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                            OUTDATED
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="max-w-xs truncate px-3 py-2 text-slate-700">
                      {item.descriptionText}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-teal-700">
                      {item.hsCode || '-'}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-amber-800">
                      {typeof item.poPrice === 'number'
                        ? formatMoney(item.poPrice, item.source === 'foreign' ? 'USD' : 'BDT')
                        : '-'}
                    </td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">
                      {formatMoney(item.offerPrice, item.source === 'foreign' ? 'USD' : 'BDT')}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <Button size="xs" variant="outline" onClick={() => setEditing(item)}>
                        Edit
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <Dialog
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={editing?.id ? `Edit ${editing.itemCode}` : 'Add Master Catalog SKU'}
        maxWidth="max-w-2xl"
        footer={
          <>
            <Button variant="outline" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button variant="emerald" loading={saving} onClick={() => void handleSave()}>
              <Save className="h-4 w-4" />
              Save SKU
            </Button>
          </>
        }
      >
        {editing ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input
              label="Item Code *"
              value={editing.itemCode || ''}
              onChange={(e) => setEditing({ ...editing, itemCode: e.target.value })}
            />
            <Input
              label="Model"
              value={editing.model || ''}
              onChange={(e) => setEditing({ ...editing, model: e.target.value })}
            />
            <Select
              label="Source"
              value={editing.source || 'foreign'}
              onChange={(e) => setEditing({ ...editing, source: e.target.value as 'foreign' | 'local' })}
              options={[
                { value: 'foreign', label: 'Foreign (USD)' },
                { value: 'local', label: 'Local (BDT)' },
              ]}
            />
            <Select
              label="Category"
              value={editing.category || 'FDS'}
              onChange={(e) => setEditing({ ...editing, category: e.target.value as SystemCategory })}
              options={[
                { value: 'FDS', label: 'FDS' },
                { value: 'FPS', label: 'FPS' },
                { value: 'FD', label: 'FD' },
                { value: 'FC', label: 'FC' },
                { value: 'MISC', label: 'MISC' },
              ]}
            />
            <div className="sm:col-span-2">
              <Input
                label="Description"
                value={editing.descriptionText || ''}
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    descriptionText: e.target.value,
                    descriptionHtml: e.target.value,
                  })
                }
              />
            </div>
            <div>
              <datalist id="admin-hs-list">
                {HS_CODE_SUGGESTIONS.map((h) => (
                  <option key={h.code} value={h.code}>
                    {h.label}
                  </option>
                ))}
              </datalist>
              <Input
                label="H.S. Code"
                list="admin-hs-list"
                value={editing.hsCode || ''}
                onChange={(e) => setEditing({ ...editing, hsCode: e.target.value })}
              />
            </div>
            <Input
              label="Origin"
              value={editing.origin || 'UAE'}
              onChange={(e) => setEditing({ ...editing, origin: e.target.value })}
            />
            <Input
              label="PO Cost Price"
              type="number"
              step="0.01"
              value={editing.poPrice ?? 0}
              onChange={(e) =>
                setEditing({ ...editing, poPrice: Number.parseFloat(e.target.value) || 0 })
              }
            />
            <Input
              label="Offer / List Price"
              type="number"
              step="0.01"
              value={editing.offerPrice ?? 0}
              onChange={(e) =>
                setEditing({ ...editing, offerPrice: Number.parseFloat(e.target.value) || 0 })
              }
            />
            <Input
              label="Install Rate (BDT)"
              type="number"
              step="0.01"
              value={editing.installPrice ?? 0}
              onChange={(e) =>
                setEditing({ ...editing, installPrice: Number.parseFloat(e.target.value) || 0 })
              }
            />
            <Select
              label="Pricing Rule"
              value={editing.pricingRule || 'standard'}
              onChange={(e) =>
                setEditing({
                  ...editing,
                  pricingRule: e.target.value as 'standard' | 'half_list_fd',
                })
              }
              options={[
                { value: 'standard', label: 'Standard' },
                { value: 'half_list_fd', label: 'Fire Door (50% of List Price)' },
              ]}
            />
            <Select
              label="Price Status"
              value={editing.isOutdated ? 'outdated' : 'fresh'}
              onChange={(e) =>
                setEditing({
                  ...editing,
                  isOutdated: e.target.value === 'outdated',
                })
              }
              options={[
                { value: 'fresh', label: 'Fresh / Current' },
                { value: 'outdated', label: 'OUTDATED (Red Tag)' },
              ]}
            />
            <Input
              label="Price Date"
              placeholder="e.g. 2026-07-22"
              value={editing.priceDate || ''}
              onChange={(e) => setEditing({ ...editing, priceDate: e.target.value })}
            />
            <Input
              label="Source File"
              placeholder="e.g. Combined International PO.pdf"
              value={editing.sourceFile || ''}
              onChange={(e) => setEditing({ ...editing, sourceFile: e.target.value })}
            />
            <div className="sm:col-span-2">
              <Input
                label="Outdated Reason (shown on red tag)"
                placeholder="e.g. 2017 list — confirm latest price"
                value={editing.outdatedReason || ''}
                onChange={(e) => setEditing({ ...editing, outdatedReason: e.target.value })}
              />
            </div>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}
