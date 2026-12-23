'use client';

import React, { useEffect, useState } from 'react';
import { Image as ImageIcon, CheckCircle2 } from 'lucide-react';
import { Badge, Button, Dialog, Tabs } from '@/components/ui/primitives';
import { apiFetch } from '@/lib/api-client';
import type { CoverAsset, SystemCategory } from '@/lib/types';

export function CoverGalleryModal({
  open,
  onClose,
  selectedCoverId,
  onSelect,
}: {
  open: boolean;
  onClose: () => void;
  selectedCoverId: string | null;
  onSelect: (coverId: string | null) => void;
}) {
  const [filter, setFilter] = useState<'ALL' | SystemCategory>('ALL');
  const [covers, setCovers] = useState<CoverAsset[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    (async () => {
      try {
        const res = await apiFetch<{ covers: CoverAsset[] }>('/api/covers');
        if (active) setCovers(res.covers || []);
      } catch {
        if (active) setCovers([]);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [open]);

  const filtered = filter === 'ALL' ? covers : covers.filter((c) => c.category === filter);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          <ImageIcon className="h-4 w-4 text-teal-600" />
          Visual Cover Page Gallery
        </span>
      }
      subtitle="Choose a cover page for your Financial Offer PDF."
      maxWidth="max-w-4xl"
      footer={
        <>
          <Button
            variant="outline"
            onClick={() => {
              onSelect(null);
              onClose();
            }}
          >
            Remove Cover
          </Button>
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Tabs<'ALL' | SystemCategory>
          tabs={[
            { id: 'ALL', label: 'All Covers' },
            { id: 'FDS', label: 'FDS' },
            { id: 'FPS', label: 'FPS' },
            { id: 'FD', label: 'FD' },
            { id: 'FC', label: 'FC' },
          ]}
          active={filter}
          onChange={setFilter}
        />

        {loading ? (
          <p className="py-10 text-center text-xs text-slate-500">Loading cover thumbnails...</p>
        ) : filtered.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 py-10 text-center text-xs text-slate-500">
            No covers uploaded for this category yet. Upload PDFs in Admin → Settings.
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
            {filtered.map((cover) => {
              const active = cover.id === selectedCoverId;
              return (
                <button
                  key={cover.id}
                  type="button"
                  onClick={() => {
                    onSelect(cover.id);
                    onClose();
                  }}
                  className={`group relative overflow-hidden rounded-lg border text-left transition-all cursor-pointer ${
                    active
                      ? 'border-emerald-600 ring-2 ring-emerald-500/30'
                      : 'border-slate-200 hover:border-slate-400'
                  }`}
                >
                  <div className="aspect-[1/1.414] w-full overflow-hidden bg-slate-100">
                    {/* Lazy-loaded thumbnail */}
                    <img
                      src={cover.thumbnailUrl}
                      alt={cover.title}
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform group-hover:scale-[1.03]"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-1 bg-white px-2.5 py-2">
                    <span className="truncate text-xs font-medium text-slate-900">
                      {cover.title}
                    </span>
                    <Badge tone="teal">{cover.category}</Badge>
                  </div>
                  {active ? (
                    <span className="absolute top-2 right-2 rounded-full bg-emerald-600 p-0.5 text-white shadow">
                      <CheckCircle2 className="h-4 w-4" />
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </Dialog>
  );
}
