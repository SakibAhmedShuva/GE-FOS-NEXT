'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  useReactTable,
  getCoreRowModel,
  type ColumnDef,
} from '@tanstack/react-table';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { PanelGroup, Panel, PanelResizeHandle } from 'react-resizable-panels';
import {
  GripVertical,
  Plus,
  Trash2,
  Undo2,
  Redo2,
  Save,
  Send,
  GitBranch,
  Search,
  ClipboardPaste,
  DoorClosed,
  Image as ImageIcon,
  FileDown,
  FileSpreadsheet,
  Bold,
  Italic,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  RefreshCw,
  Eye,
  EyeOff,
  CheckCircle2,
  RotateCcw,
} from 'lucide-react';
import { Badge, Button, Input, Select, useToast } from '@/components/ui/primitives';
import { useBoqStore, computeBoqTotals } from '@/stores/boq-store';
import { apiFetch, downloadExportUrl } from '@/lib/api-client';
import {
  amountToWordsAMOGE,
  cn,
  formatDateAMOGE,
  formatMoney,
  formatPaymentTermLabel,
  renderSafeRichText,
} from '@/lib/amoge-format';
import { CatalogDrawer } from './catalog-drawer';
import { ExcelPasteModal } from './excel-paste-modal';
import { FireDoorDrawer } from './fire-door-drawer';
import { CoverGalleryModal } from './cover-gallery-modal';
import { QaPreflightModal, runClientQaPreflight } from './qa-preflight-modal';
import type {
  DocumentItem,
  DocumentRecord,
  RoundingMode,
  SessionUser,
} from '@/lib/types';

function SortableRow({
  id,
  children,
}: {
  id: string;
  children: (dragProps: {
    attributes: ReturnType<typeof useSortable>['attributes'];
    listeners: ReturnType<typeof useSortable>['listeners'];
    setActivatorNodeRef: ReturnType<typeof useSortable>['setActivatorNodeRef'];
  }) => React.ReactNode;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.55 : 1,
    position: 'relative',
    zIndex: isDragging ? 20 : undefined,
  };
  return (
    <tr ref={setNodeRef} style={style} className="group border-b border-slate-100 bg-white hover:bg-slate-50/70">
      {children({ attributes, listeners, setActivatorNodeRef })}
    </tr>
  );
}

export function BoqWorkbench({
  initialDocument,
  currentUser,
  onDocumentMutated,
}: {
  initialDocument: DocumentRecord;
  currentUser: SessionUser | null;
  onDocumentMutated?: (doc: DocumentRecord) => void;
}) {
  const { notify } = useToast();
  const isAdmin = currentUser?.role === 'admin';

  const store = useBoqStore();
  const [docMeta, setDocMeta] = useState<DocumentRecord>(initialDocument);
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [sectionMarkupDraft, setSectionMarkupDraft] = useState<Record<string, string>>({});
  const [activeDescRowId, setActiveDescRowId] = useState<string | null>(null);
  const descRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});

  // Modals & Drawers
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [fireDoorOpen, setFireDoorOpen] = useState(false);
  const [coverOpen, setCoverOpen] = useState(false);
  const [qaOpen, setQaOpen] = useState(false);
  const [pendingExport, setPendingExport] = useState<'pdf' | 'xlsx' | null>(null);

  // Split-screen PDF preview
  const [showPreview, setShowPreview] = useState(true);
  const [previewNonce, setPreviewNonce] = useState(1);

  // Hydrate store on document change
  useEffect(() => {
    setDocMeta(initialDocument);
    void store.hydrate(initialDocument);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialDocument.id]);

  // Listen to global Cmd+K trigger from DashboardShell
  useEffect(() => {
    const handler = (e: Event) => { e.preventDefault(); setCatalogOpen(true); };
    window.addEventListener('amoge:open-catalog-cmdk', handler);
    return () => window.removeEventListener('amoge:open-catalog-cmdk', handler);
  }, []);

  // Tab-scoped Ctrl+Z / Ctrl+Y (ignores focused input/textarea/contenteditable!)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        target?.isContentEditable
      ) {
        return; // Preserve native text editing undo/redo
      }
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        useBoqStore.temporal.getState().undo();
      } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
        e.preventDefault();
        useBoqStore.temporal.getState().redo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Save draft in-place (ZERO version bump)
  const saveDraft = useCallback(
    async (silent = false) => {
      if (!store.documentId) return;
      store.setSaving(true, null);
      try {
        const snapshot = store.getEditableSnapshot();
        const totals = computeBoqTotals(snapshot);
        const res = await apiFetch<{ document: DocumentRecord }>(
          `/api/documents/${store.documentId}`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              ...snapshot,
              grandTotalUsd: totals.grandTotalUsd,
              grandTotalBdt: totals.grandTotalBdt,
            }),
          }
        );
        const savedIso = res.document?.updatedAt || new Date().toISOString();
        await store.markSaved(savedIso);
        setDocMeta((prev) => ({ ...prev, ...res.document }));
        setPreviewNonce((n) => n + 1);
        if (res.document) onDocumentMutated?.(res.document);
        if (!silent) {
          // Zero audio chime on routine saves!
          notify({
            title: 'Draft saved',
            description: `${docMeta.fullRef} saved (${formatDateAMOGE(snapshot.issueDate)}).`,
            kind: 'success',
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Autosave failed';
        store.setSaving(false, msg);
        if (!silent) {
          notify({ title: 'Save failed', description: msg, kind: 'error' });
        }
      }
    },
    [docMeta.fullRef, notify, onDocumentMutated, store]
  );

  // 5-second debounced server autosave
  useEffect(() => {
    if (!store.dirty || !store.documentId) return;
    const timer = window.setTimeout(() => {
      void saveDraft(true);
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [store.dirty, store.items, store.issueDate, store.paymentTerm, store.vatMode, store.vatManualAmount, store.aitMode, store.aitManualAmount, store.coverAssetId, store.documentId, saveDraft]);

  // Mark as Sent
  async function handleMarkAsSent() {
    if (store.dirty) await saveDraft(true);
    try {
      const res = await apiFetch<{ document: DocumentRecord }>(
        `/api/documents/${docMeta.id}/send`,
        { method: 'POST' }
      );
      setDocMeta(res.document);
      onDocumentMutated?.(res.document);
      notify({
        title: 'Document marked as Sent',
        description: `${res.document.fullRef} is now eligible for V${res.document.version + 1} revisions.`,
        kind: 'success',
      });
    } catch (err) {
      notify({
        title: 'Could not mark as sent',
        description: err instanceof Error ? err.message : 'Error updating status.',
        kind: 'error',
      });
    }
  }

  // Create Revision (V2/V3) — strictly allowed ONLY after Sent
  async function handleCreateRevision() {
    try {
      const res = await apiFetch<{ document: DocumentRecord }>(
        `/api/documents/${docMeta.id}/revise`,
        { method: 'POST' }
      );
      notify({
        title: `Created Revision ${res.document.fullRef}`,
        description: 'Opened new revision.',
        kind: 'success',
      });
      setDocMeta(res.document);
      await store.hydrate(res.document);
      onDocumentMutated?.(res.document);
    } catch (err) {
      notify({
        title: 'Could not create revision',
        description: err instanceof Error ? err.message : 'Mark the current version as Sent first.',
        kind: 'error',
      });
    }
  }

  // Format toolbar (Bold / Italic) for focused description textarea (fixes dead #description-toolbar)
  function applyFormatTag(tag: 'b' | 'i') {
    if (!activeDescRowId) {
      notify({
        title: 'Select a description field',
        description: 'Click inside any row description first, then apply Bold or Italic.',
        kind: 'info',
      });
      return;
    }
    const el = descRefs.current[activeDescRowId];
    const row = store.items.find((i) => i.id === activeDescRowId);
    if (!el || !row) return;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    const text = row.descriptionHtml || '';
    const selected = text.slice(start, end) || 'text';
    const next = `${text.slice(0, start)}<${tag}>${selected}</${tag}>${text.slice(end)}`;
    store.updateItem(activeDescRowId, { descriptionHtml: next });
    window.setTimeout(() => {
      el.focus();
      el.setSelectionRange(start + 3, start + 3 + selected.length);
    }, 0);
  }

  // Arrow / Tab / Enter cell navigation
  function handleCellKeyDown(
    e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
    rowIdx: number,
    colIdx: number
  ) {
    if (e.key === 'Enter' && e.currentTarget.tagName.toLowerCase() === 'input') {
      e.preventDefault();
      const next = document.querySelector<HTMLElement>(
        `[data-boq-cell="${rowIdx + 1}-${colIdx}"]`
      );
      next?.focus();
    } else if (e.key === 'ArrowDown' && e.altKey) {
      e.preventDefault();
      document
        .querySelector<HTMLElement>(`[data-boq-cell="${rowIdx + 1}-${colIdx}"]`)
        ?.focus();
    } else if (e.key === 'ArrowUp' && e.altKey) {
      e.preventDefault();
      document
        .querySelector<HTMLElement>(`[data-boq-cell="${rowIdx - 1}-${colIdx}"]`)
        ?.focus();
    }
  }

  const totals = useMemo(
    () => computeBoqTotals(store.getEditableSnapshot()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      store.items,
      store.vatMode,
      store.vatPct,
      store.vatManualAmount,
      store.aitMode,
      store.aitPct,
      store.aitManualAmount,
      store.globalMarkupPct,
      store.roundingMode,
      store.paymentTerm,
    ]
  );

  // TanStack Table v8 definition (strictly typed)
  const columns = useMemo<ColumnDef<DocumentItem>[]>(
    () => [
      { id: 'drag', header: '' },
      { id: 'sl', header: 'SL' },
      { id: 'description', header: 'Item Description' },
      { id: 'qty', header: 'Qty' },
      { id: 'unit', header: 'Unit' },
      { id: 'usd', header: 'Foreign (USD)' },
      { id: 'local', header: 'Local (BDT)' },
      { id: 'install', header: 'Install (BDT)' },
      { id: 'total', header: 'Line Total' },
      { id: 'actions', header: '' },
    ],
    []
  );

  const table = useReactTable({
    data: store.items,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  // dnd-kit sensors
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = store.items.findIndex((i) => i.id === active.id);
    const newIndex = store.items.findIndex((i) => i.id === over.id);
    if (oldIndex !== -1 && newIndex !== -1) {
      store.reorderItems(oldIndex, newIndex);
    }
  }

  // Group rows by section preserving global order
  const sections = useMemo(() => {
    const map = new Map<string, Array<{ rowIndex: number; item: DocumentItem }>>();
    store.items.forEach((item, idx) => {
      const key = item.sectionName || 'Section 1: Primary Equipment';
      const arr = map.get(key) || [];
      arr.push({ rowIndex: idx, item });
      map.set(key, arr);
    });
    return Array.from(map.entries());
  }, [store.items]);

  const paymentMismatch = totals.grandTotalUsd > 0 && store.paymentTerm !== totals.recommendedTerm;
  const qaIssues = useMemo(
    () =>
      runClientQaPreflight({
        docType: docMeta.docType,
        items: store.items,
        foreignTotalUsd: totals.grandTotalUsd,
        paymentTerm: store.paymentTerm,
        coverAssetId: store.coverAssetId,
      }),
    [docMeta.docType, store.coverAssetId, store.items, store.paymentTerm, totals.grandTotalUsd]
  );

  const canCreateRevision = Boolean(docMeta.sentAt || docMeta.status === 'sent' || docMeta.status === 'delivered');
  const previewUrl = `/api/documents/${docMeta.id}/export/pdf?preview=1&v=${previewNonce}`;

  function triggerExportWithQa(kind: 'pdf' | 'xlsx') {
    setPendingExport(kind);
    setQaOpen(true);
  }

  function executeExport() {
    if (!pendingExport) return;
    downloadExportUrl(`/api/documents/${docMeta.id}/export/${pendingExport}`);
    setPendingExport(null);
  }

  const defaultSection = sections[sections.length - 1]?.[0] || 'Section 1: Primary Equipment';

  // Touch table.getRowModel() so TanStack Table stays synchronized with store rows
  const rowCount = table.getRowModel().rows.length;

  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col overflow-hidden bg-slate-50">
      {/* Crash Recovery Banner */}
      {store.recoverySnapshot ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-300 bg-amber-50 px-4 py-2 text-xs text-amber-900">
          <div className="flex items-center gap-2">
            <RotateCcw className="h-4 w-4 shrink-0 text-amber-700" />
            <span>
              <strong>Offline draft recovered</strong> from{' '}
              {formatDateAMOGE(store.recoverySnapshot.savedAt)} (newer than the last saved version).
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button size="xs" variant="emerald" onClick={() => store.restoreRecovery()}>
              Restore Draft
            </Button>
            <Button size="xs" variant="outline" onClick={() => void store.discardRecovery()}>
              Discard
            </Button>
          </div>
        </div>
      ) : null}

      {/* $20,000 Payment Terms Guardrail Banner */}
      {paymentMismatch ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-300 bg-amber-100/80 px-4 py-2 text-xs text-amber-950">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
            <span>
              <strong>Payment Terms Notice:</strong> Foreign USD total is{' '}
              <strong className="tabular-nums">{formatMoney(totals.grandTotalUsd, 'USD')}</strong>.
              AMOGE policy recommends{' '}
              <strong>{formatPaymentTermLabel(totals.recommendedTerm)}</strong> (currently{' '}
              <strong>{formatPaymentTermLabel(store.paymentTerm)}</strong>).
            </span>
          </div>
          <Button
            size="xs"
            variant="primary"
            onClick={() => store.setField('paymentTerm', totals.recommendedTerm)}
          >
            Apply {formatPaymentTermLabel(totals.recommendedTerm)}
          </Button>
        </div>
      ) : null}

      {/* Top Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2.5 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-sm font-bold text-[#0b1f3a]">{docMeta.fullRef}</span>
          <Badge tone={docMeta.status === 'sent' ? 'emerald' : docMeta.status === 'approved' ? 'teal' : 'slate'}>
            {docMeta.status.replace('_', ' ').toUpperCase()}
          </Badge>
          <span className="text-[11px] text-slate-500">
            {formatDateAMOGE(store.issueDate)} · {rowCount} rows
          </span>
          {store.saving ? (
            <Badge tone="blue">Saving...</Badge>
          ) : store.dirty ? (
            <Badge tone="amber">Unsaved changes</Badge>
          ) : store.lastSavedAt ? (
            <Badge tone="emerald">
              <CheckCircle2 className="mr-1 h-3 w-3" />
              Saved
            </Badge>
          ) : null}
          {isAdmin && totals.marginPct !== null ? (
            <Badge tone={totals.marginPct >= 18 ? 'emerald' : totals.marginPct >= 10 ? 'amber' : 'rose'}>
              Margin: {totals.marginPct.toFixed(1)}%
            </Badge>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="xs"
            variant="outline"
            onClick={() => useBoqStore.temporal.getState().undo()}
            title="Undo (Ctrl+Z)"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="xs"
            variant="outline"
            onClick={() => useBoqStore.temporal.getState().redo()}
            title="Redo (Ctrl+Y)"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </Button>
          <Button size="xs" variant="outline" onClick={() => setShowPreview((p) => !p)}>
            {showPreview ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            Preview
          </Button>
          <Button size="xs" variant="outline" onClick={() => void saveDraft(false)} loading={store.saving}>
            <Save className="h-3.5 w-3.5" />
            Save Draft
          </Button>
          {!canCreateRevision ? (
            <Button size="xs" variant="emerald" onClick={() => void handleMarkAsSent()}>
              <Send className="h-3.5 w-3.5" />
              Mark as Sent
            </Button>
          ) : null}
          <Button
            size="xs"
            variant="secondary"
            disabled={!canCreateRevision}
            onClick={() => void handleCreateRevision()}
            title={
              canCreateRevision
                ? `Create V${docMeta.version + 1} revision`
                : 'Disabled until current version is marked as Sent'
            }
          >
            <GitBranch className="h-3.5 w-3.5" />
            Create Revision (V{docMeta.version + 1})
          </Button>
          <Button size="xs" variant="primary" onClick={() => triggerExportWithQa('pdf')}>
            <FileDown className="h-3.5 w-3.5" />
            PDF
          </Button>
          <Button size="xs" variant="outline" onClick={() => triggerExportWithQa('xlsx')}>
            <FileSpreadsheet className="h-3.5 w-3.5" />
            XLSX
          </Button>
        </div>
      </div>

      {/* Main Split-Screen Workbench */}
      <PanelGroup direction="horizontal" className="min-h-0 flex-1">
        <Panel defaultSize={showPreview ? 58 : 100} minSize={38} className="flex min-w-0 flex-col bg-white">
          {/* Sub-Toolbar: Insert Tools, Format Toolbar, Markup, Rounding, Cover */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Button size="xs" variant="emerald" onClick={() => setCatalogOpen(true)}>
                <Search className="h-3.5 w-3.5" />
                Catalog (⌘K)
              </Button>
              <Button size="xs" variant="outline" onClick={() => setPasteOpen(true)}>
                <ClipboardPaste className="h-3.5 w-3.5" />
                Excel Paste
              </Button>
              <Button size="xs" variant="outline" onClick={() => setFireDoorOpen(true)}>
                <DoorClosed className="h-3.5 w-3.5" />
                Fire Door
              </Button>
              <Button
                size="xs"
                variant="outline"
                onClick={() =>
                  store.addItems([
                    {
                      sectionName: defaultSection,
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
                    },
                  ])
                }
              >
                <Plus className="h-3.5 w-3.5" />
                Blank Row
              </Button>
              <Button size="xs" variant="outline" onClick={() => setCoverOpen(true)}>
                <ImageIcon className="h-3.5 w-3.5" />
                {store.coverAssetId ? 'Cover Set' : 'Pick Cover'}
              </Button>

              {/* Working Bold/Italic Toolbar for Descriptions */}
              <div className="ml-1 flex items-center rounded border border-slate-300 bg-white">
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => applyFormatTag('b')}
                  className="px-2 py-1 text-slate-700 hover:bg-slate-100 cursor-pointer"
                  title="Bold selected text in description"
                  aria-label="Bold"
                >
                  <Bold className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => applyFormatTag('i')}
                  className="border-l border-slate-200 px-2 py-1 text-slate-700 hover:bg-slate-100 cursor-pointer"
                  title="Italicize selected text in description"
                  aria-label="Italic"
                >
                  <Italic className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Global Markup & Commercial Rounding */}
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-[11px] text-slate-500">Markup %</span>
              <input
                type="number"
                step="0.5"
                value={store.globalMarkupPct}
                onChange={(e) => {
                  const pct = Number.parseFloat(e.target.value) || 0;
                  store.applyGlobalMarkupAndRounding(pct, store.roundingMode);
                }}
                className="h-7 w-14 rounded border border-slate-300 bg-white px-1.5 text-center text-xs tabular-nums"
              />
              <Select
                value={store.roundingMode}
                onChange={(e) =>
                  store.applyGlobalMarkupAndRounding(
                    store.globalMarkupPct,
                    e.target.value as RoundingMode
                  )
                }
                className="h-7 w-32 text-xs"
                options={[
                  { value: 'none', label: 'Exact (.00)' },
                  { value: 'int', label: 'Round .00' },
                  { value: 'half', label: 'Round .50' },
                  { value: 'ten', label: 'Nearest 10' },
                ]}
              />
              <Select
                value={store.paymentTerm}
                onChange={(e) =>
                  store.setField('paymentTerm', e.target.value as 'LC_AT_SIGHT' | 'ADVANCE_TT')
                }
                className="h-7 w-32 text-xs"
                options={[
                  { value: 'ADVANCE_TT', label: 'Advance TT' },
                  { value: 'LC_AT_SIGHT', label: 'LC at Sight' },
                ]}
              />
            </div>
          </div>

          {/* Drag-Reorderable BOQ Grid */}
          <div className="workbench-scroll flex-1 overflow-auto">
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
              <SortableContext
                items={store.items.map((i) => i.id)}
                strategy={verticalListSortingStrategy}
              >
                <table className="min-w-[820px] w-full border-collapse text-xs">
                  <thead className="sticky top-0 z-10 bg-[#0b1f3a] text-white">
                    <tr>
                      <th className="w-7 px-1.5 py-2" />
                      <th className="w-10 px-1.5 py-2 text-center font-semibold">SL</th>
                      <th className="px-2.5 py-2 text-left font-semibold">Item Description</th>
                      <th className="w-20 px-1.5 py-2 text-center font-semibold">Qty</th>
                      <th className="w-16 px-1.5 py-2 text-center font-semibold">Unit</th>
                      <th className="w-24 px-1.5 py-2 text-right font-semibold">USD Rate</th>
                      <th className="w-24 px-1.5 py-2 text-right font-semibold">Local BDT</th>
                      <th className="w-24 px-1.5 py-2 text-right font-semibold">Install BDT</th>
                      <th className="w-28 px-2 py-2 text-right font-semibold">Total</th>
                      <th className="w-9 px-1 py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {sections.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="px-4 py-12 text-center text-slate-500">
                          BOQ is empty. Use <strong>Catalog (⌘K)</strong>, <strong>Excel Paste</strong>, or{' '}
                          <strong>Fire Door</strong> quick-add to start building this offer.
                        </td>
                      </tr>
                    ) : (
                      sections.map(([sectionName, entries]) => {
                        const collapsed = Boolean(collapsedSections[sectionName]);
                        return (
                          <React.Fragment key={sectionName}>
                            {/* Collapsible Section Header */}
                            <tr className="border-y border-slate-200 bg-slate-100/90">
                              <td colSpan={10} className="px-2.5 py-1.5">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setCollapsedSections((p) => ({
                                        ...p,
                                        [sectionName]: !p[sectionName],
                                      }))
                                    }
                                    className="flex items-center gap-1.5 text-left text-xs font-bold text-[#0b1f3a] cursor-pointer"
                                  >
                                    {collapsed ? (
                                      <ChevronRight className="h-3.5 w-3.5" />
                                    ) : (
                                      <ChevronDown className="h-3.5 w-3.5" />
                                    )}
                                    {sectionName}
                                    <span className="font-normal text-slate-500">
                                      ({entries.length})
                                    </span>
                                  </button>
                                  <div className="flex items-center gap-1.5">
                                    <input
                                      type="number"
                                      placeholder="Sec %"
                                      value={sectionMarkupDraft[sectionName] || ''}
                                      onChange={(e) =>
                                        setSectionMarkupDraft((p) => ({
                                          ...p,
                                          [sectionName]: e.target.value,
                                        }))
                                      }
                                      className="h-6 w-14 rounded border border-slate-300 bg-white px-1.5 text-center text-[11px]"
                                    />
                                    <Button
                                      size="xs"
                                      variant="outline"
                                      onClick={() =>
                                        store.applySectionMarkup(
                                          sectionName,
                                          Number.parseFloat(sectionMarkupDraft[sectionName] || '0') || 0
                                        )
                                      }
                                    >
                                      Apply %
                                    </Button>
                                  </div>
                                </div>
                              </td>
                            </tr>

                            {!collapsed
                              ? entries.map(({ item, rowIndex }) => {
                                  const lineUsd = item.qty * item.foreignUnitUsd;
                                  const lineBdt = item.qty * (item.localUnitBdt + item.installUnitBdt);
                                  const isEditingDesc = activeDescRowId === item.id;
                                  return (
                                    <SortableRow key={item.id} id={item.id}>
                                      {({ attributes, listeners, setActivatorNodeRef }) => (
                                        <>
                                          <td className="px-1 py-1.5 text-center align-top">
                                            <button
                                              type="button"
                                              ref={setActivatorNodeRef}
                                              {...attributes}
                                              {...listeners}
                                              className="mt-1 cursor-grab text-slate-300 hover:text-slate-600 active:cursor-grabbing"
                                              aria-label="Drag to reorder row"
                                            >
                                              <GripVertical className="h-4 w-4" />
                                            </button>
                                          </td>
                                          <td className="px-1.5 py-2 text-center align-top font-mono text-[11px] text-slate-500">
                                            {rowIndex + 1}
                                          </td>
                                          <td className="px-2 py-1.5 align-top">
                                            {isEditingDesc ? (
                                              <textarea
                                                ref={(el) => {
                                                  descRefs.current[item.id] = el;
                                                }}
                                                data-boq-cell={`${rowIndex}-0`}
                                                rows={3}
                                                value={item.descriptionHtml}
                                                onChange={(e) =>
                                                  store.updateItem(item.id, {
                                                    descriptionHtml: e.target.value,
                                                  })
                                                }
                                                onBlur={() => setActiveDescRowId(null)}
                                                onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 0)}
                                                className="w-full rounded border border-teal-500 bg-white px-2 py-1 text-left text-xs text-slate-900 focus:outline-none focus:ring-1 focus:ring-teal-500"
                                                autoFocus
                                              />
                                            ) : (
                                              <button
                                                type="button"
                                                onClick={() => setActiveDescRowId(item.id)}
                                                className="w-full rounded px-1 py-0.5 text-left text-xs leading-relaxed text-slate-900 hover:bg-teal-50/60 cursor-text"
                                              >
                                                {item.itemCode ? (
                                                  <span className="mr-1.5 font-mono text-[10px] font-semibold text-teal-700">
                                                    [{item.itemCode}]
                                                  </span>
                                                ) : null}
                                                {item.descriptionHtml
                                                  ? renderSafeRichText(item.descriptionHtml)
                                                  : <span className="italic text-slate-400">Click to enter description...</span>}
                                              </button>
                                            )}
                                          </td>
                                          <td className="px-1 py-1.5 align-top">
                                            <input
                                              type="number"
                                              min="0"
                                              step="any"
                                              data-boq-cell={`${rowIndex}-1`}
                                              value={item.qty}
                                              onChange={(e) =>
                                                store.updateItem(item.id, {
                                                  qty: Number.parseFloat(e.target.value) || 0,
                                                })
                                              }
                                              onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 1)}
                                              className="h-7 w-full rounded border border-transparent bg-transparent px-1.5 text-center text-xs tabular-nums hover:border-slate-300 focus:border-teal-500 focus:bg-white focus:outline-none"
                                            />
                                          </td>
                                          <td className="px-1 py-1.5 align-top">
                                            <input
                                              type="text"
                                              data-boq-cell={`${rowIndex}-2`}
                                              value={item.unit}
                                              onChange={(e) =>
                                                store.updateItem(item.id, { unit: e.target.value })
                                              }
                                              onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 2)}
                                              className="h-7 w-full rounded border border-transparent bg-transparent px-1 text-center text-xs hover:border-slate-300 focus:border-teal-500 focus:bg-white focus:outline-none"
                                            />
                                          </td>
                                          <td className="px-1 py-1.5 align-top">
                                            <input
                                              type="number"
                                              min="0"
                                              step="0.01"
                                              data-boq-cell={`${rowIndex}-3`}
                                              value={item.foreignUnitUsd}
                                              onChange={(e) =>
                                                store.updateItem(item.id, {
                                                  foreignUnitUsd:
                                                    Number.parseFloat(e.target.value) || 0,
                                                })
                                              }
                                              onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 3)}
                                              className="h-7 w-full rounded border border-transparent bg-transparent px-1.5 text-right text-xs tabular-nums hover:border-slate-300 focus:border-teal-500 focus:bg-white focus:outline-none"
                                            />
                                          </td>
                                          <td className="px-1 py-1.5 align-top">
                                            <input
                                              type="number"
                                              min="0"
                                              step="0.01"
                                              data-boq-cell={`${rowIndex}-4`}
                                              value={item.localUnitBdt}
                                              onChange={(e) =>
                                                store.updateItem(item.id, {
                                                  localUnitBdt:
                                                    Number.parseFloat(e.target.value) || 0,
                                                })
                                              }
                                              onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 4)}
                                              className="h-7 w-full rounded border border-transparent bg-transparent px-1.5 text-right text-xs tabular-nums hover:border-slate-300 focus:border-teal-500 focus:bg-white focus:outline-none"
                                            />
                                          </td>
                                          <td className="px-1 py-1.5 align-top">
                                            <input
                                              type="number"
                                              min="0"
                                              step="0.01"
                                              data-boq-cell={`${rowIndex}-5`}
                                              value={item.installUnitBdt}
                                              onChange={(e) =>
                                                store.updateItem(item.id, {
                                                  installUnitBdt:
                                                    Number.parseFloat(e.target.value) || 0,
                                                })
                                              }
                                              onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 5)}
                                              className="h-7 w-full rounded border border-transparent bg-transparent px-1.5 text-right text-xs tabular-nums hover:border-slate-300 focus:border-teal-500 focus:bg-white focus:outline-none"
                                            />
                                          </td>
                                          <td className="px-2 py-2 text-right align-top tabular-nums">
                                            {lineUsd > 0 ? (
                                              <p className="font-semibold text-slate-900">
                                                {formatMoney(lineUsd, 'USD')}
                                              </p>
                                            ) : null}
                                            {lineBdt > 0 ? (
                                              <p className="text-[11px] font-medium text-teal-800">
                                                {formatMoney(lineBdt, 'BDT')}
                                              </p>
                                            ) : null}
                                            {lineUsd === 0 && lineBdt === 0 ? (
                                              <span className="text-slate-400">0.00</span>
                                            ) : null}
                                          </td>
                                          <td className="px-1 py-1.5 text-center align-top">
                                            <button
                                              type="button"
                                              onClick={() => store.removeItem(item.id)}
                                              className="mt-1 rounded p-1 text-slate-300 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                                              aria-label="Delete row"
                                            >
                                              <Trash2 className="h-3.5 w-3.5" />
                                            </button>
                                          </td>
                                        </>
                                      )}
                                    </SortableRow>
                                  );
                                })
                              : null}
                          </React.Fragment>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </SortableContext>
            </DndContext>
          </div>

          {/* Summary Footer with Auto 7.5%/Manual VAT & Auto 5%/Manual AIT Pills */}
          <div className="border-t border-slate-200 bg-slate-50 px-4 py-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-3">
                {/* VAT Pill */}
                <div className="flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-2.5 py-1">
                  <button
                    type="button"
                    onClick={() =>
                      store.setField('vatMode', store.vatMode === 'auto' ? 'manual' : 'auto')
                    }
                    className={cn(
                      'rounded-full px-2 py-0.5 text-[10px] font-semibold cursor-pointer',
                      store.vatMode === 'auto'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-amber-100 text-amber-800'
                    )}
                  >
                    VAT: {store.vatMode === 'auto' ? `Auto ${store.vatPct}%` : 'Manual'}
                  </button>
                  {store.vatMode === 'manual' ? (
                    <input
                      type="number"
                      className="w-20 rounded border border-slate-200 px-1.5 text-right text-[11px] tabular-nums"
                      value={store.vatManualAmount}
                      onChange={(e) =>
                        store.setField('vatManualAmount', Number.parseFloat(e.target.value) || 0)
                      }
                    />
                  ) : (
                    <span className="tabular-nums text-slate-700">
                      {formatMoney(totals.vatAmountBdt, 'BDT')}
                    </span>
                  )}
                </div>

                {/* AIT Pill */}
                <div className="flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-2.5 py-1">
                  <button
                    type="button"
                    onClick={() =>
                      store.setField('aitMode', store.aitMode === 'auto' ? 'manual' : 'auto')
                    }
                    className={cn(
                      'rounded-full px-2 py-0.5 text-[10px] font-semibold cursor-pointer',
                      store.aitMode === 'auto'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-amber-100 text-amber-800'
                    )}
                  >
                    AIT: {store.aitMode === 'auto' ? `Auto ${store.aitPct}%` : 'Manual'}
                  </button>
                  {store.aitMode === 'manual' ? (
                    <input
                      type="number"
                      className="w-20 rounded border border-slate-200 px-1.5 text-right text-[11px] tabular-nums"
                      value={store.aitManualAmount}
                      onChange={(e) =>
                        store.setField('aitManualAmount', Number.parseFloat(e.target.value) || 0)
                      }
                    />
                  ) : (
                    <span className="tabular-nums text-slate-700">
                      {formatMoney(totals.aitAmountBdt, 'BDT')}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-baseline gap-5 text-right">
                <div>
                  <span className="block text-[10px] uppercase tracking-wider text-slate-500">
                    Foreign Total (USD)
                  </span>
                  <span className="text-base font-bold text-[#0b1f3a] tabular-nums">
                    {formatMoney(totals.grandTotalUsd, 'USD')}
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] uppercase tracking-wider text-slate-500">
                    Local + Install incl. VAT/AIT
                  </span>
                  <span className="text-base font-bold text-emerald-700 tabular-nums">
                    {formatMoney(totals.grandTotalBdt, 'BDT')}
                  </span>
                </div>
              </div>
            </div>

            {/* In Words — strictly bold label + regular text per AMOGE rule */}
            <div className="mt-2 space-y-0.5 text-[11px] text-slate-600">
              {totals.grandTotalUsd > 0 ? (
                <p>
                  <strong>In words:</strong>{' '}
                  <span>{amountToWordsAMOGE(totals.grandTotalUsd, 'USD')}</span>
                </p>
              ) : null}
              {totals.grandTotalBdt > 0 ? (
                <p>
                  <strong>In words:</strong>{' '}
                  <span>{amountToWordsAMOGE(totals.grandTotalBdt, 'BDT')}</span>
                </p>
              ) : null}
            </div>
          </div>
        </Panel>

        {/* Resizable Split-Screen Live PDF Preview */}
        {showPreview ? (
          <>
            <PanelResizeHandle className="w-1.5 bg-slate-200 transition-colors hover:bg-emerald-500" />
            <Panel defaultSize={42} minSize={25} className="flex min-w-0 flex-col bg-slate-200">
              <div className="flex items-center justify-between border-b border-slate-300 bg-slate-100 px-3 py-1.5 text-xs">
                <span className="font-semibold text-slate-700">Live A4 PDF Preview</span>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => setPreviewNonce((n) => n + 1)}
                >
                  <RefreshCw className="h-3 w-3" />
                  Refresh
                </Button>
              </div>
              <iframe
                key={previewUrl}
                title="Live PDF Preview"
                src={previewUrl}
                className="h-full w-full flex-1 border-0 bg-white"
              />
            </Panel>
          </>
        ) : null}
      </PanelGroup>

      {/* Modals & Drawers */}
      <CatalogDrawer
        open={catalogOpen}
        onClose={() => setCatalogOpen(false)}
        defaultSection={defaultSection}
        isAdmin={isAdmin}
        onInsert={(items) => store.addItems(items)}
      />
      <ExcelPasteModal
        open={pasteOpen}
        onClose={() => setPasteOpen(false)}
        defaultSection={defaultSection}
        onInsert={(items) => store.addItems(items)}
      />
      <FireDoorDrawer
        open={fireDoorOpen}
        onClose={() => setFireDoorOpen(false)}
        onInsert={(items) => store.addItems(items)}
      />
      <CoverGalleryModal
        open={coverOpen}
        onClose={() => setCoverOpen(false)}
        selectedCoverId={store.coverAssetId}
        onSelect={(id) => store.setField('coverAssetId', id)}
      />
      <QaPreflightModal
        open={qaOpen}
        onClose={() => setQaOpen(false)}
        issues={qaIssues}
        exportLabel={pendingExport === 'xlsx' ? 'Excel (.xlsx)' : 'PDF (.pdf)'}
        onProceed={executeExport}
      />
    </div>
  );
}
