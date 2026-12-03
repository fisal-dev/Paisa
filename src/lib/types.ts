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

export type SlipSource = 'manual' | 'share' | 'email';

export interface Slip {
  id: string;
  month: string; // YYYY-MM
  fileName: string;
  driveFileId: string;
  size: number; // bytes
  sha256: string; // 64-char lowercase hex
  source: SlipSource;
  receivedAt: string; // ISO datetime
  updatedAt: string; // ISO datetime
  deleted: boolean;
  syncedAt?: string;
  entryId?: string; // Linked salary Entry ID (synced via updateSlip)
}

export type OutboxTable =
  | 'entries'
  | 'categories'
  | 'recurring'
  | 'slipUpload'
  | 'slipUpdate'
  | 'slipDelete';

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

export type SyncBadgeStatus =
  | 'not_configured'
  | 'synced'
  | 'pending'
  | 'offline'
  | 'slow'
  | 'error';

export interface ApiSuccessResponse<T> {
  ok: true;
  data: T;
  serverTime: string;
}

export interface ApiErrorResponse {
  ok: false;
  error: string;
  data?: Record<string, unknown>;
}

export type ApiResponse<T> = ApiSuccessResponse<T> | ApiErrorResponse;

export interface VerifyKeyData {
  valid: boolean;
  weakKey?: boolean;
}

export interface RegisterDevicePayload {
  deviceId: string;
  verifier: string;
  share: string;
}

export interface RegisterDeviceData {
  deviceId: string;
  weakKey?: boolean;
}

export interface UnlockDevicePayload {
  deviceId: string;
  verifier: string;
}

export interface UnlockDeviceData {
  share: string;
}

export interface ChangeDevicePinPayload {
  deviceId: string;
  verifier: string;
  share: string;
}

export interface ChangeDevicePinData {
  deviceId: string;
}

export interface RevokeDevicePayload {
  deviceId: string;
}

export interface RevokeDeviceData {
  deviceId: string;
}

export interface PingData {
  serverTime: string;
}

export interface PullPayload {
  since?: string;
  includeSlips?: boolean;
  slipsSince?: string;
  knownVersion?: string;
}

export interface PullData {
  entries?: Entry[];
  categories?: Category[];
  recurring?: RecurringRule[];
  slips?: Slip[];
  dataVersion?: string;
  unchanged?: boolean;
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

export interface UploadSlipPayload {
  id: string;
  month: string;
  fileName: string;
  size: number;
  sha256: string;
  source: SlipSource;
  receivedAt: string;
  dataBase64: string;
}

export interface UploadSlipResult {
  slip: Slip;
}

export interface ListSlipsPayload {
  since?: string;
}

export interface ListSlipsResult {
  slips: Slip[];
}

export interface GetSlipPayload {
  id: string;
}

export interface GetSlipResult {
  dataBase64: string;
  sha256: string;
  size: number;
  fileName: string;
}

export interface UpdateSlipPayload {
  id: string;
  month?: string;
  entryId?: string;
}

export interface UpdateSlipResult {
  slip: Slip;
}

export interface DeleteSlipPayload {
  id: string;
}

export interface DeleteSlipResult {
  id: string;
}

export interface ImportSlipsNowResult {
  imported: number;
  skipped: number;
}

export interface ApiActionMap {
  warm: {
    payload: Record<string, never>;
    response: Record<string, never>;
  };
  verifyKey: {
    payload: Record<string, never>;
    response: VerifyKeyData;
  };
  registerDevice: {
    payload: RegisterDevicePayload;
    response: RegisterDeviceData;
  };
  unlockDevice: {
    payload: UnlockDevicePayload;
    response: UnlockDeviceData;
  };
  changeDevicePin: {
    payload: ChangeDevicePinPayload;
    response: ChangeDevicePinData;
  };
  revokeDevice: {
    payload: RevokeDevicePayload;
    response: RevokeDeviceData;
  };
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
  uploadSlip: {
    payload: UploadSlipPayload;
    response: UploadSlipResult;
  };
  listSlips: {
    payload: ListSlipsPayload;
    response: ListSlipsResult;
  };
  getSlip: {
    payload: GetSlipPayload;
    response: GetSlipResult;
  };
  updateSlip: {
    payload: UpdateSlipPayload;
    response: UpdateSlipResult;
  };
  deleteSlip: {
    payload: DeleteSlipPayload;
    response: DeleteSlipResult;
  };
  importSlipsNow: {
    payload: Record<string, never>;
    response: ImportSlipsNowResult;
  };
}

export type ApiAction = keyof ApiActionMap;
