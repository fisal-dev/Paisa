export type EntryType = 'income' | 'expense';

/** Matches the `Entries` sheet columns 1:1. */
export interface Entry {
  id: string;
  date: string; // YYYY-MM-DD (plain text in Sheet)
  type: EntryType;
  category: string;
  item: string;
  amount: number; // Whole INR, always positive
  note: string;
  recurringId: string;
  createdAt: string; // ISO datetime
  updatedAt: string; // ISO datetime
  deleted: boolean;
  syncedAt?: string; // Server-stamped ISO datetime (used for sync cursor only)
}

/** Matches the `Categories` sheet columns 1:1. */
export interface Category {
  name: string;
  type: EntryType;
  icon: string;
  color: string;
  order: number;
  archived: boolean;
}

/** Matches the `Recurring` sheet columns 1:1. */
export interface RecurringRule {
  id: string;
  type: EntryType;
  category: string;
  item: string;
  amount: number;
  dayOfMonth: number; // 1–28
  startMonth: string; // YYYY-MM
  endMonth: string; // YYYY-MM or empty string
  active: boolean;
  lastGenerated: string; // YYYY-MM or empty string
}

export type OutboxTable = 'entries' | 'categories' | 'recurring';

export interface OutboxRow {
  seq?: number; // Auto-increment primary key (++seq)
  table: OutboxTable;
  rowId: string;
  updatedAt: string;
  prevName?: string; // Used when renaming a Category
}

export interface MetaRecord {
  key: string;
  value: string;
}

export type SyncBadgeStatus = 'not_configured' | 'synced' | 'pending' | 'offline' | 'error';

export interface ApiSuccessResponse<T> {
  ok: true;
  data: T;
  serverTime: string;
}

export interface ApiErrorResponse {
  ok: false;
  error: string;
}

export type ApiResponse<T> = ApiSuccessResponse<T> | ApiErrorResponse;

export interface PingData {
  serverTime: string;
}

export interface PullPayload {
  since?: string;
}

export interface PullData {
  entries: Entry[];
  categories: Category[];
  recurring: RecurringRule[];
}

export type CategoryUpsertInput = Category & { prevName?: string };

export interface BatchUpsertPayload {
  entries?: Entry[];
  categories?: CategoryUpsertInput[];
  recurring?: RecurringRule[];
}

export interface BatchUpsertResult {
  ids: string[];
  entries: string[];
  categories: string[];
  recurring: string[];
}

export interface GenerateRecurringResult {
  month: string;
  created: string[];
  skipped: number;
}

export interface ApiActionMap {
  ping: {
    payload: Record<string, never>;
    response: PingData;
  };
  pull: {
    payload: PullPayload;
    response: PullData;
  };
  batchUpsert: {
    payload: BatchUpsertPayload;
    response: BatchUpsertResult;
  };
  generateRecurring: {
    payload: Record<string, never>;
    response: GenerateRecurringResult;
  };
}

export type ApiAction = keyof ApiActionMap;
