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
import type { Entry } from '@/lib/types';

export interface ToastMessage {
  id: number;
  text: string;
  onUndo?: () => Promise<void> | void;
}

export interface QuickAddContextValue {
  open: boolean;
  editingEntry: Entry | null;
  toast: ToastMessage | null;
  openQuickAdd: () => void;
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
    setOpen(true);
  }, []);

  const openEditEntry = useCallback((entry: Entry) => {
    setEditingEntry(entry);
    setOpen(true);
  }, []);

  const closeSheet = useCallback(() => {
    setOpen(false);
    setEditingEntry(null);
  }, []);

  const value = useMemo<QuickAddContextValue>(
    () => ({
      open,
      editingEntry,
      toast,
      openQuickAdd,
      openEditEntry,
      closeSheet,
      showToast,
      dismissToast,
    }),
    [open, editingEntry, toast, openQuickAdd, openEditEntry, closeSheet, showToast, dismissToast]
  );

  return <QuickAddContext.Provider value={value}>{children}</QuickAddContext.Provider>;
}

export function useQuickAdd(): QuickAddContextValue {
  const ctx = useContext(QuickAddContext);
  if (!ctx) {
    throw new Error('useQuickAdd must be used inside a QuickAddProvider.');
  }
  return ctx;
}
