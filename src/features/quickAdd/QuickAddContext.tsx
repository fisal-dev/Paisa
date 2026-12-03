import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Entry, EntryType } from '@/lib/types';

export interface QuickAddPrefill {
  type: EntryType;
  category: string;
  date: string; // YYYY-MM-DD
  note: string;
  item?: string;
  sourceSlipId?: string;
}

export interface ToastMessage {
  id: number;
  text: string;
  onUndo?: () => Promise<void> | void;
}

export interface QuickAddContextValue {
  open: boolean;
  editingEntry: Entry | null;
  prefill: QuickAddPrefill | null;
  toast: ToastMessage | null;
  openQuickAdd: () => void;
  openQuickAddPrefilled: (prefill: QuickAddPrefill) => void;
  openEditEntry: (entry: Entry) => void;
  closeSheet: () => void;
  showToast: (text: string, onUndo?: () => Promise<void> | void) => void;
  dismissToast: () => void;
}

const TOAST_DURATION_MS = 5_000;

const QuickAddContext = createContext<QuickAddContextValue | null>(null);

export function QuickAddProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<Entry | null>(null);
  const [prefill, setPrefill] = useState<QuickAddPrefill | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const toastIdRef = useRef(0);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback(
    (text: string, onUndo?: () => Promise<void> | void) => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      const nextId = ++toastIdRef.current;
      setToast({ id: nextId, text, onUndo });
      toastTimerRef.current = window.setTimeout(() => {
        toastTimerRef.current = null;
        setToast((current) => (current?.id === nextId ? null : current));
      }, TOAST_DURATION_MS);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const openQuickAdd = useCallback(() => {
    setEditingEntry(null);
    setPrefill(null);
    setOpen(true);
  }, []);

  const openQuickAddPrefilled = useCallback((nextPrefill: QuickAddPrefill) => {
    setEditingEntry(null);
    setPrefill(nextPrefill);
    setOpen(true);
  }, []);

  const openEditEntry = useCallback((entry: Entry) => {
    setPrefill(null);
    setEditingEntry(entry);
    setOpen(true);
  }, []);

  const closeSheet = useCallback(() => {
    setOpen(false);
    setEditingEntry(null);
    setPrefill(null);
  }, []);

  const value = useMemo<QuickAddContextValue>(
    () => ({
      open,
      editingEntry,
      prefill,
      toast,
      openQuickAdd,
      openQuickAddPrefilled,
      openEditEntry,
      closeSheet,
      showToast,
      dismissToast,
    }),
    [
      open,
      editingEntry,
      prefill,
      toast,
      openQuickAdd,
      openQuickAddPrefilled,
      openEditEntry,
      closeSheet,
      showToast,
      dismissToast,
    ]
  );

  return <QuickAddContext.Provider value={value}>{children}</QuickAddContext.Provider>;
}

export function useOptionalQuickAdd(): QuickAddContextValue | null {
  return useContext(QuickAddContext);
}

export function useQuickAdd(): QuickAddContextValue {
  const ctx = useContext(QuickAddContext);
  if (!ctx) {
    throw new Error('useQuickAdd must be used inside a QuickAddProvider.');
  }
  return ctx;
}
