'use client';

import { create } from 'zustand';
import { temporal } from 'zundo';
import { get as idbGet, set as idbSet, del as idbDel } from 'idb-keyval';
import { applyCommercialRounding, getRecommendedPaymentTerm } from '@/lib/amoge-format';
import type { DocumentItem, DocumentRecord, PaymentTerm, RoundingMode } from '@/lib/types';

export interface BoqEditableState {
  items: DocumentItem[];
  issueDate: string;
  paymentTerm: PaymentTerm;
  paymentTermOverride: boolean;
  fxRate: number;
  customsDutyPct: number;
  vatMode: 'auto' | 'manual';
  vatPct: number;
  vatManualAmount: number;
  aitMode: 'auto' | 'manual';
  aitPct: number;
  aitManualAmount: number;
  globalMarkupPct: number;
  roundingMode: RoundingMode;
  coverAssetId: string | null;
  signatoryId: string | null;
  notes: string;
}

export interface BoqStoreState extends BoqEditableState {
  documentId: string | null;
  dirty: boolean;
  saving: boolean;
  lastSavedAt: string | null;
  autosaveError: string | null;
  recoverySnapshot: { savedAt: string; state: BoqEditableState } | null;

  hydrate: (doc: DocumentRecord) => Promise<void>;
  setField: <K extends keyof BoqEditableState>(key: K, value: BoqEditableState[K]) => void;
  addItems: (newItems: Array<Omit<DocumentItem, 'id' | 'sortOrder'>>) => void;
  updateItem: (id: string, patch: Partial<DocumentItem>) => void;
  removeItem: (id: string) => void;
  reorderItems: (fromIndex: number, toIndex: number) => void;
  applySectionMarkup: (sectionName: string, markupPct: number) => void;
  applyGlobalMarkupAndRounding: (markupPct: number, rounding: RoundingMode) => void;
  restoreRecovery: () => void;
  discardRecovery: () => Promise<void>;
  markSaved: (iso: string) => Promise<void>;
  setSaving: (saving: boolean, error?: string | null) => void;
  getEditableSnapshot: () => BoqEditableState;
}

const DEFAULT_EDITABLE: BoqEditableState = {
  items: [],
  issueDate: new Date().toISOString().slice(0, 10),
  paymentTerm: 'ADVANCE_TT',
  paymentTermOverride: false,
  fxRate: 120,
  customsDutyPct: 35,
  vatMode: 'auto',
  vatPct: 7.5,
  vatManualAmount: 0,
  aitMode: 'auto',
  aitPct: 5,
  aitManualAmount: 0,
  globalMarkupPct: 0,
  roundingMode: 'none',
  coverAssetId: null,
  signatoryId: null,
  notes: '',
};

export function idbKeyForDoc(documentId: string): string {
  return `amoge:boq-draft:${documentId}`;
}

export function computeBoqTotals(state: BoqEditableState) {
  const foreignSubtotalUsd = state.items.reduce(
    (sum, item) => sum + Number(item.qty || 0) * Number(item.foreignUnitUsd || 0),
    0
  );
  const localSupplyBdt = state.items.reduce(
    (sum, item) => sum + Number(item.qty || 0) * Number(item.localUnitBdt || 0),
    0
  );
  const installTotalBdt = state.items.reduce(
    (sum, item) => sum + Number(item.qty || 0) * Number(item.installUnitBdt || 0),
    0
  );
  const baseBdt = localSupplyBdt + installTotalBdt;

  const vatAmountBdt =
    state.vatMode === 'auto'
      ? Math.round(baseBdt * (state.vatPct / 100) * 100) / 100
      : Number(state.vatManualAmount || 0);

  const aitAmountBdt =
    state.aitMode === 'auto'
      ? Math.round(baseBdt * (state.aitPct / 100) * 100) / 100
      : Number(state.aitManualAmount || 0);

  const grandTotalBdt = Math.round((baseBdt + vatAmountBdt + aitAmountBdt) * 100) / 100;
  const grandTotalUsd = Math.round(foreignSubtotalUsd * 100) / 100;
  const recommendedTerm = getRecommendedPaymentTerm(grandTotalUsd);

  // Admin-only margin computation (only valid if server sent poUnitUsd)
  let totalCostUsd = 0;
  let hasCostData = false;
  for (const item of state.items) {
    if (typeof item.poUnitUsd === 'number' && Number.isFinite(item.poUnitUsd) && item.poUnitUsd > 0) {
      hasCostData = true;
      totalCostUsd += Number(item.qty || 0) * item.poUnitUsd;
    }
  }
  const marginPct =
    hasCostData && grandTotalUsd > 0
      ? Math.round(((grandTotalUsd - totalCostUsd) / grandTotalUsd) * 1000) / 10
      : null;

  return {
    foreignSubtotalUsd: grandTotalUsd,
    localSupplyBdt,
    installTotalBdt,
    baseBdt,
    vatAmountBdt,
    aitAmountBdt,
    grandTotalUsd,
    grandTotalBdt,
    recommendedTerm,
    totalCostUsd,
    marginPct,
    hasCostData,
  };
}

function makeItemId(): string {
  return `row-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function persistCrashSnapshot(documentId: string | null, state: BoqEditableState) {
  if (!documentId || typeof window === 'undefined') return;
  void idbSet(idbKeyForDoc(documentId), {
    savedAt: new Date().toISOString(),
    state,
  }).catch(() => {
    // IndexedDB may be disabled in private mode; ignore gracefully
  });
}

function extractEditable(s: BoqEditableState): BoqEditableState {
  return {
    items: s.items,
    issueDate: s.issueDate,
    paymentTerm: s.paymentTerm,
    paymentTermOverride: s.paymentTermOverride,
    fxRate: s.fxRate,
    customsDutyPct: s.customsDutyPct,
    vatMode: s.vatMode,
    vatPct: s.vatPct,
    vatManualAmount: s.vatManualAmount,
    aitMode: s.aitMode,
    aitPct: s.aitPct,
    aitManualAmount: s.aitManualAmount,
    globalMarkupPct: s.globalMarkupPct,
    roundingMode: s.roundingMode,
    coverAssetId: s.coverAssetId,
    signatoryId: s.signatoryId,
    notes: s.notes,
  };
}

export const useBoqStore = create<BoqStoreState>()(
  temporal(
    (set, get) => ({
      ...DEFAULT_EDITABLE,
      documentId: null,
      dirty: false,
      saving: false,
      lastSavedAt: null,
      autosaveError: null,
      recoverySnapshot: null,

      hydrate: async (doc) => {
        const editable: BoqEditableState = {
          items: (doc.items || []).map((item, idx) => ({
            ...item,
            id: item.id || makeItemId(),
            sortOrder: item.sortOrder ?? idx,
            sectionName: item.sectionName || 'Section 1: Primary Equipment',
            qty: Number(item.qty ?? 1),
            foreignUnitUsd: Number(item.foreignUnitUsd ?? 0),
            localUnitBdt: Number(item.localUnitBdt ?? 0),
            installUnitBdt: Number(item.installUnitBdt ?? 0),
            markupPct: Number(item.markupPct ?? 0),
            deliveredQty: Number(item.deliveredQty ?? 0),
          })),
          issueDate: doc.issueDate || new Date().toISOString().slice(0, 10),
          paymentTerm: doc.paymentTerm || 'ADVANCE_TT',
          paymentTermOverride: Boolean(doc.paymentTermOverride),
          fxRate: Number(doc.fxRate || 120),
          customsDutyPct: Number(doc.customsDutyPct ?? 35),
          vatMode: doc.vatMode || 'auto',
          vatPct: Number(doc.vatPct ?? 7.5),
          vatManualAmount: Number(doc.vatManualAmount ?? 0),
          aitMode: doc.aitMode || 'auto',
          aitPct: Number(doc.aitPct ?? 5),
          aitManualAmount: Number(doc.aitManualAmount ?? 0),
          globalMarkupPct: Number(doc.globalMarkupPct ?? 0),
          roundingMode: doc.roundingMode || 'none',
          coverAssetId: doc.coverAssetId ?? null,
          signatoryId: doc.signatoryId ?? null,
          notes: doc.notes || '',
        };

        let recovery: { savedAt: string; state: BoqEditableState } | null = null;
        if (typeof window !== 'undefined') {
          try {
            const cached = (await idbGet(idbKeyForDoc(doc.id))) as
              | { savedAt: string; state: BoqEditableState }
              | undefined;
            if (cached?.savedAt && cached?.state) {
              const serverTs = doc.updatedAt ? new Date(doc.updatedAt).getTime() : 0;
              const cacheTs = new Date(cached.savedAt).getTime();
              if (cacheTs > serverTs + 2000) {
                recovery = cached;
              }
            }
          } catch {
            // ignore IDB read failures
          }
        }

        set({
          ...editable,
          documentId: doc.id,
          dirty: false,
          saving: false,
          autosaveError: null,
          lastSavedAt: doc.updatedAt || null,
          recoverySnapshot: recovery,
        });
        useBoqStore.temporal.getState().clear();
      },

      setField: (key, value) => {
        set((state) => {
          const next = { ...state, [key]: value, dirty: true };
          persistCrashSnapshot(state.documentId, extractEditable(next));
          return { [key]: value, dirty: true } as Partial<BoqStoreState>;
        });
      },

      addItems: (newItems) => {
        set((state) => {
          const baseOrder = state.items.length;
          const mapped: DocumentItem[] = newItems.map((item, idx) => ({
            ...item,
            id: makeItemId(),
            sortOrder: baseOrder + idx,
          }));
          const items = [...state.items, ...mapped];
          const nextEditable = { ...extractEditable(state), items };
          persistCrashSnapshot(state.documentId, nextEditable);
          return { items, dirty: true };
        });
      },

      updateItem: (id, patch) => {
        set((state) => {
          const items = state.items.map((item) =>
            item.id === id ? { ...item, ...patch } : item
          );
          const nextEditable = { ...extractEditable(state), items };
          persistCrashSnapshot(state.documentId, nextEditable);
          return { items, dirty: true };
        });
      },

      removeItem: (id) => {
        set((state) => {
          const items = state.items
            .filter((item) => item.id !== id)
            .map((item, idx) => ({ ...item, sortOrder: idx }));
          const nextEditable = { ...extractEditable(state), items };
          persistCrashSnapshot(state.documentId, nextEditable);
          return { items, dirty: true };
        });
      },

      reorderItems: (fromIndex, toIndex) => {
        if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0) return;
        set((state) => {
          const items = [...state.items];
          const [moved] = items.splice(fromIndex, 1);
          if (!moved) return state;
          items.splice(toIndex, 0, moved);
          const normalized = items.map((item, idx) => ({ ...item, sortOrder: idx }));
          const nextEditable = { ...extractEditable(state), items: normalized };
          persistCrashSnapshot(state.documentId, nextEditable);
          return { items: normalized, dirty: true };
        });
      },

      applySectionMarkup: (sectionName, markupPct) => {
        set((state) => {
          const items = state.items.map((item) => {
            if (item.sectionName !== sectionName) return item;
            const base =
              typeof item.poUnitUsd === 'number' && item.poUnitUsd > 0
                ? item.poUnitUsd
                : item.foreignUnitUsd;
            const updatedUsd =
              base > 0
                ? applyCommercialRounding(base * (1 + markupPct / 100), state.roundingMode)
                : item.foreignUnitUsd;
            return { ...item, markupPct, foreignUnitUsd: updatedUsd };
          });
          persistCrashSnapshot(state.documentId, { ...extractEditable(state), items });
          return { items, dirty: true };
        });
      },

      applyGlobalMarkupAndRounding: (markupPct, rounding) => {
        set((state) => {
          const items = state.items.map((item) => {
            const baseUsd =
              typeof item.poUnitUsd === 'number' && item.poUnitUsd > 0
                ? item.poUnitUsd * (1 + markupPct / 100)
                : item.foreignUnitUsd * (1 + (markupPct - state.globalMarkupPct) / 100);
            const nextUsd = item.foreignUnitUsd > 0 || (item.poUnitUsd ?? 0) > 0
              ? applyCommercialRounding(Math.max(0, baseUsd), rounding)
              : 0;
            const nextLocal = item.localUnitBdt > 0
              ? applyCommercialRounding(item.localUnitBdt, rounding)
              : 0;
            const nextInstall = item.installUnitBdt > 0
              ? applyCommercialRounding(item.installUnitBdt, rounding)
              : 0;
            return {
              ...item,
              markupPct,
              foreignUnitUsd: nextUsd,
              localUnitBdt: nextLocal,
              installUnitBdt: nextInstall,
            };
          });
          const nextEditable = {
            ...extractEditable(state),
            items,
            globalMarkupPct: markupPct,
            roundingMode: rounding,
          };
          persistCrashSnapshot(state.documentId, nextEditable);
          return { items, globalMarkupPct: markupPct, roundingMode: rounding, dirty: true };
        });
      },

      restoreRecovery: () => {
        const snap = get().recoverySnapshot;
        if (!snap) return;
        set({
          ...snap.state,
          dirty: true,
          recoverySnapshot: null,
        });
      },

      discardRecovery: async () => {
        const docId = get().documentId;
        if (docId && typeof window !== 'undefined') {
          try {
            await idbDel(idbKeyForDoc(docId));
          } catch {
            // ignore
          }
        }
        set({ recoverySnapshot: null });
      },

      markSaved: async (iso) => {
        const docId = get().documentId;
        if (docId && typeof window !== 'undefined') {
          try {
            await idbDel(idbKeyForDoc(docId));
          } catch {
            // ignore
          }
        }
        set({ dirty: false, saving: false, autosaveError: null, lastSavedAt: iso });
      },

      setSaving: (saving, error = null) => {
        set({ saving, autosaveError: error });
      },

      getEditableSnapshot: () => extractEditable(get()),
    }),
    {
      limit: 50,
      partialize: (state) => extractEditable(state),
    }
  )
);
