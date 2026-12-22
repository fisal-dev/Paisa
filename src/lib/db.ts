import { useSyncExternalStore } from 'react';
import Dexie, { type EntityTable } from 'dexie';
import {
  clearRuntimeCredentials,
  setRuntimeCredentials,
} from './api';
import {
  decryptBytes,
  decryptJson,
  encryptBytes,
  encryptJson,
  hmacRowKeyHex,
  type DataKeyBundle,
} from './crypto';
import { DEMO_DB_NAME, isDemo } from './demo';
import { getDeviceRecord } from './deviceRecord';
import type {
  Category,
  Entry,
  MetaRecord,
  OutboxRow,
  RecurringRule,
  Slip,
  SlipSource,
} from './types';

export const ENCRYPTED_DB_NAME = isDemo ? DEMO_DB_NAME : 'paisa_enc';
export const API_KEY_META_KEY = 'apiKey';
const DISMISSED_SLIPS_META_KEY = 'dismissedSlipIds';

export class LockedError extends Error {
  constructor(message = 'Paisa is locked. Unlock to access local data.') {
    super(message);
    this.name = 'LockedError';
  }
}

export interface EncryptedRow {
  k: string;
  iv: string;
  ct: string;
}

export interface EncryptedOutboxRow {
  seq?: number;
  iv: string;
  ct: string;
}

export interface EncryptedBinaryRow {
  k: string;
  iv: string;
  ct: ArrayBuffer;
}

/**
 * Fully encrypted Dexie schema — ZERO secondary indexes, ZERO plaintext metadata.
 * - `entries`, `recurring`, `slips`, `slipFiles`: `k` is the random client ID.
 * - `categories`, `meta`: `k` is `HMAC-SHA256(DK, name)` in hex.
 * - `outbox`: `seq` is auto-increment integer; full payload lives inside `ct`.
 */
export class PaisaEncryptedDatabase extends Dexie {
  entries!: EntityTable<EncryptedRow, 'k'>;
  categories!: EntityTable<EncryptedRow, 'k'>;
  recurring!: EntityTable<EncryptedRow, 'k'>;
  outbox!: EntityTable<EncryptedOutboxRow, 'seq'>;
  meta!: EntityTable<EncryptedRow, 'k'>;
  slips!: EntityTable<EncryptedRow, 'k'>;
  slipFiles!: EntityTable<EncryptedBinaryRow, 'k'>;

  constructor() {
    super(ENCRYPTED_DB_NAME);

    this.version(2).stores({
      entries: 'k',
      categories: 'k',
      recurring: 'k',
      outbox: '++seq',
      meta: 'k',
    });

    this.version(3).stores({
      entries: 'k',
      categories: 'k',
      recurring: 'k',
      outbox: '++seq',
      meta: 'k',
      slips: 'k',
      slipFiles: 'k',
    });
  }
}

export const encDb = new PaisaEncryptedDatabase();

/* ============================================================================
 * In-Memory Decrypted Store (single source of truth while unlocked)
 * ========================================================================== */

let activeKey: DataKeyBundle | null = null;

const entriesMap = new Map<string, Entry>();
const categoriesMap = new Map<string, Category>();
const recurringMap = new Map<string, RecurringRule>();
const outboxMap = new Map<number, OutboxRow>();
const metaMap = new Map<string, string>();
const slipsMap = new Map<string, Slip>();
const cachedSlipIdsSet = new Set<string>();

let entriesSnap: Entry[] = [];
let categoriesSnap: Category[] = [];
let recurringSnap: RecurringRule[] = [];
let outboxSnap: OutboxRow[] = [];
let slipsSnap: Slip[] = [];
let cachedSlipIdsSnap: ReadonlySet<string> = new Set<string>();
let dismissedSlipIdsSnap: ReadonlySet<string> = new Set<string>();

const storeListeners = new Set<() => void>();
const localWriteListeners = new Set<() => void>();
const lockCleanupListeners = new Set<() => void>();

export function registerLockCleanup(fn: () => void): () => void {
  lockCleanupListeners.add(fn);
  return () => {
    lockCleanupListeners.delete(fn);
  };
}

function emitStoreChange(): void {
  for (const listener of storeListeners) {
    listener();
  }
}

function rebuildEntriesSnap(): void {
  entriesSnap = Array.from(entriesMap.values());
}

function rebuildCategoriesSnap(): void {
  categoriesSnap = Array.from(categoriesMap.values());
}

function rebuildRecurringSnap(): void {
  recurringSnap = Array.from(recurringMap.values());
}

function rebuildOutboxSnap(): void {
  outboxSnap = Array.from(outboxMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, row]) => row);
}

function rebuildSlipsSnap(): void {
  slipsSnap = Array.from(slipsMap.values())
    .filter((s) => !s.deleted)
    .sort((a, b) => {
      const m = b.month.localeCompare(a.month);
      if (m !== 0) return m;
      return b.receivedAt.localeCompare(a.receivedAt);
    });
}

function rebuildCachedSlipIdsSnap(): void {
  cachedSlipIdsSnap = new Set(cachedSlipIdsSet);
}

function rebuildDismissedSlipIdsSnap(): void {
  const raw = metaMap.get(DISMISSED_SLIPS_META_KEY);
  if (!raw) {
    dismissedSlipIdsSnap = new Set<string>();
    return;
  }
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      dismissedSlipIdsSnap = new Set(
        parsed.filter((x): x is string => typeof x === 'string' && x.length > 0)
      );
      return;
    }
  } catch {
    // Ignore malformed JSON
  }
  dismissedSlipIdsSnap = new Set<string>();
}

export function subscribeStore(listener: () => void): () => void {
  storeListeners.add(listener);
  return () => {
    storeListeners.delete(listener);
  };
}

export function subscribeLocalWrites(listener: () => void): () => void {
  localWriteListeners.add(listener);
  return () => {
    localWriteListeners.delete(listener);
  };
}

export function notifyLocalWrite(): void {
  for (const listener of localWriteListeners) {
    listener();
  }
}

export function isStoreUnlocked(): boolean {
  return activeKey !== null;
}

export function getActiveDataKey(): DataKeyBundle {
  if (!activeKey) {
    throw new LockedError();
  }
  return activeKey;
}

function assertUnlocked(): DataKeyBundle {
  if (!activeKey) {
    throw new LockedError();
  }
  return activeKey;
}

/**
 * Decrypts all tables from `paisa_enc` into memory once on unlock and hydrates
 * runtime API credentials (secret key) from encrypted `meta`.
 */
export async function unlockEncryptedStore(dk: DataKeyBundle): Promise<void> {
  await encDb.open();
  const [
    rawEntries,
    rawCategories,
    rawRecurring,
    rawOutbox,
    rawMeta,
    rawSlips,
    rawSlipFileKeys,
  ] = await Promise.all([
    encDb.entries.toArray(),
    encDb.categories.toArray(),
    encDb.recurring.toArray(),
    encDb.outbox.orderBy('seq').toArray(),
    encDb.meta.toArray(),
    encDb.slips.toArray(),
    encDb.slipFiles.toCollection().primaryKeys(),
  ]);

  const [decEntries, decCategories, decRecurring, decOutbox, decMeta, decSlips] =
    await Promise.all([
      Promise.all(rawEntries.map((r) => decryptJson<Entry>(dk.aesKey, r.iv, r.ct))),
      Promise.all(rawCategories.map((r) => decryptJson<Category>(dk.aesKey, r.iv, r.ct))),
      Promise.all(rawRecurring.map((r) => decryptJson<RecurringRule>(dk.aesKey, r.iv, r.ct))),
      Promise.all(
        rawOutbox.map(async (r) => {
          const parsed = await decryptJson<OutboxRow>(dk.aesKey, r.iv, r.ct);
          return { ...parsed, seq: r.seq };
        })
      ),
      Promise.all(rawMeta.map((r) => decryptJson<MetaRecord>(dk.aesKey, r.iv, r.ct))),
      Promise.all(rawSlips.map((r) => decryptJson<Slip>(dk.aesKey, r.iv, r.ct))),
    ]);

  entriesMap.clear();
  for (const e of decEntries) entriesMap.set(e.id, e);

  categoriesMap.clear();
  for (const c of decCategories) categoriesMap.set(c.name, c);

  recurringMap.clear();
  for (const r of decRecurring) recurringMap.set(r.id, r);

  outboxMap.clear();
  for (const o of decOutbox) {
    if (o.seq !== undefined) outboxMap.set(o.seq, o);
  }

  metaMap.clear();
  for (const m of decMeta) metaMap.set(m.key, m.value);

  slipsMap.clear();
  for (const s of decSlips) slipsMap.set(s.id, s);

  cachedSlipIdsSet.clear();
  for (const k of rawSlipFileKeys) {
    if (typeof k === 'string') cachedSlipIdsSet.add(k);
  }

  activeKey = dk;
  rebuildEntriesSnap();
  rebuildCategoriesSnap();
  rebuildRecurringSnap();
  rebuildOutboxSnap();
  rebuildSlipsSnap();
  rebuildCachedSlipIdsSnap();
  rebuildDismissedSlipIdsSnap();

  const apiUrl = getDeviceRecord()?.apiUrl ?? '';
  const apiKey = metaMap.get(API_KEY_META_KEY) ?? '';
  if (apiUrl && apiKey) {
    setRuntimeCredentials({ apiUrl, apiKey });
  }

  emitStoreChange();
}

/**
 * Drops `DK`, decrypted API credentials, and every in-memory table immediately on lock.
 */
export function lockEncryptedStore(): void {
  activeKey = null;
  clearRuntimeCredentials();
  for (const cleanup of lockCleanupListeners) {
    try {
      cleanup();
    } catch {
      // Ignore cleanup errors
    }
  }
  entriesMap.clear();
  categoriesMap.clear();
  recurringMap.clear();
  outboxMap.clear();
  metaMap.clear();
  slipsMap.clear();
  cachedSlipIdsSet.clear();
  entriesSnap = [];
  categoriesSnap = [];
  recurringSnap = [];
  outboxSnap = [];
  slipsSnap = [];
  cachedSlipIdsSnap = new Set<string>();
  dismissedSlipIdsSnap = new Set<string>();
  emitStoreChange();
}

/**
 * Deletes the encrypted IndexedDB database (used on Reset Device).
 */
export async function deleteAllLocalDatabases(): Promise<void> {
  lockEncryptedStore();
  encDb.close();
  await Dexie.delete(ENCRYPTED_DB_NAME).catch(() => undefined);
}

/**
 * Plaintext row count of the encrypted outbox store (safe to call while locked
 * for the Reset Device unsynced-changes warning).
 */
export async function getRawOutboxCount(): Promise<number> {
  try {
    await encDb.open();
    return await encDb.outbox.count();
  } catch {
    return 0;
  }
}

/* ============================================================================
 * In-Memory Read Helpers & React Hooks (throw LockedError when locked)
 * ========================================================================== */

export function getAllEntries(): Entry[] {
  assertUnlocked();
  return entriesSnap;
}

export function getEntryById(id: string): Entry | undefined {
  assertUnlocked();
  return entriesMap.get(id);
}

export function getAllCategories(): Category[] {
  assertUnlocked();
  return categoriesSnap;
}

export function getCategoryByName(name: string): Category | undefined {
  assertUnlocked();
  return categoriesMap.get(name);
}

export function getAllRecurring(): RecurringRule[] {
  assertUnlocked();
  return recurringSnap;
}

export function getRecurringById(id: string): RecurringRule | undefined {
  assertUnlocked();
  return recurringMap.get(id);
}

export function getAllOutbox(): OutboxRow[] {
  assertUnlocked();
  return outboxSnap;
}

export function getOutboxCount(): number {
  assertUnlocked();
  return outboxSnap.length;
}

export function getMeta(key: string): string | undefined {
  assertUnlocked();
  return metaMap.get(key);
}

export function getAllSlips(): Slip[] {
  assertUnlocked();
  return slipsSnap;
}

export function getSlipById(id: string): Slip | undefined {
  assertUnlocked();
  return slipsMap.get(id);
}

// Referentially stable, non-throwing snapshot getters for React hooks so
// locking never throws `LockedError` during render.
const EMPTY_ENTRIES: Entry[] = Object.freeze([]) as unknown as Entry[];
const EMPTY_CATEGORIES: Category[] = Object.freeze([]) as unknown as Category[];
const EMPTY_RECURRING: RecurringRule[] = Object.freeze([]) as unknown as RecurringRule[];
const EMPTY_SLIPS: Slip[] = Object.freeze([]) as unknown as Slip[];
const EMPTY_SLIP_IDS: ReadonlySet<string> = new Set<string>();

const entriesSnapshot = (): Entry[] => (activeKey ? entriesSnap : EMPTY_ENTRIES);
const categoriesSnapshot = (): Category[] => (activeKey ? categoriesSnap : EMPTY_CATEGORIES);
const recurringSnapshot = (): RecurringRule[] => (activeKey ? recurringSnap : EMPTY_RECURRING);
const slipsSnapshot = (): Slip[] => (activeKey ? slipsSnap : EMPTY_SLIPS);
const cachedSlipIdsSnapshot = (): ReadonlySet<string> =>
  activeKey ? cachedSlipIdsSnap : EMPTY_SLIP_IDS;
const dismissedSlipIdsSnapshot = (): ReadonlySet<string> =>
  activeKey ? dismissedSlipIdsSnap : EMPTY_SLIP_IDS;

export function useEntries(): Entry[] {
  return useSyncExternalStore(subscribeStore, entriesSnapshot, entriesSnapshot);
}

export function useCategories(): Category[] {
  return useSyncExternalStore(subscribeStore, categoriesSnapshot, categoriesSnapshot);
}

export function useRecurring(): RecurringRule[] {
  return useSyncExternalStore(subscribeStore, recurringSnapshot, recurringSnapshot);
}

export function useSlips(): Slip[] {
  return useSyncExternalStore(subscribeStore, slipsSnapshot, slipsSnapshot);
}

export function useCachedSlipIds(): ReadonlySet<string> {
  return useSyncExternalStore(subscribeStore, cachedSlipIdsSnapshot, cachedSlipIdsSnapshot);
}

export function useDismissedSlipIds(): ReadonlySet<string> {
  return useSyncExternalStore(subscribeStore, dismissedSlipIdsSnapshot, dismissedSlipIdsSnapshot);
}

/**
 * Dismisses a slip's "new payslip" banner on this device only (encrypted local meta, not synced).
 */
export async function dismissSlipBannerLocal(slipId: string): Promise<void> {
  const dk = assertUnlocked();
  const next = new Set(dismissedSlipIdsSnap);
  if (next.has(slipId)) return;
  next.add(slipId);
  const value = JSON.stringify(Array.from(next));
  const record: MetaRecord = { key: DISMISSED_SLIPS_META_KEY, value };
  const encMeta = await encryptJson(dk.aesKey, record);
  await encDb.meta.put({ k: DISMISSED_SLIPS_META_KEY, ...encMeta });
  metaMap.set(DISMISSED_SLIPS_META_KEY, value);
  rebuildDismissedSlipIdsSnap();
  emitStoreChange();
}

export function isSlipCachedLocal(id: string): boolean {
  return activeKey !== null && cachedSlipIdsSet.has(id);
}


/* ============================================================================
 * ID Generators
 * ========================================================================== */

export function generateId(prefix = 'e'): string {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 6);
  return `${prefix}_${ts}_${rand}`;
}

export function createEntryId(): string {
  return generateId('e');
}

export function createRecurringId(): string {
  return generateId('rec');
}

export function createSlipId(): string {
  return generateId('slip');
}

/* ============================================================================
 * Encrypted Write Helpers (encrypt BEFORE transaction, update memory + Dexie)
 * ========================================================================== */

export async function storeEncryptedApiKey(
  dk: DataKeyBundle,
  apiUrl: string,
  apiKey: string
): Promise<void> {
  const trimmedKey = apiKey.trim();
  const [k, enc] = await Promise.all([
    hmacRowKeyHex(dk.hmacKey, API_KEY_META_KEY),
    encryptJson(dk.aesKey, { key: API_KEY_META_KEY, value: trimmedKey } satisfies MetaRecord),
  ]);
  await encDb.open();
  await encDb.meta.put({ k, ...enc });
  metaMap.set(API_KEY_META_KEY, trimmedKey);
  setRuntimeCredentials({ apiUrl: apiUrl.trim(), apiKey: trimmedKey });
  emitStoreChange();
}

export interface SaveEntryInput {
  id?: string;
  date: string;
  type: Entry['type'];
  category: string;
  item: string;
  amount: number;
  note?: string;
  recurringId?: string;
  createdAt?: string;
  deleted?: boolean;
}

export async function saveEntryLocal(input: SaveEntryInput): Promise<Entry> {
  const dk = assertUnlocked();
  const nowIso = new Date().toISOString();
  const id = input.id?.trim() || createEntryId();
  const existing = entriesMap.get(id);

  const entry: Entry = {
    id,
    date: input.date,
    type: input.type,
    category: input.category.trim(),
    item: input.item.trim(),
    amount: Math.round(Math.abs(input.amount)),
    note: (input.note ?? '').trim(),
    recurringId: input.recurringId ?? existing?.recurringId ?? '',
    createdAt: input.createdAt ?? existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
    deleted: input.deleted ?? false,
  };

  const outboxItem: OutboxRow = {
    table: 'entries',
    rowId: entry.id,
    updatedAt: nowIso,
  };

  const [encEntry, encOutbox] = await Promise.all([
    encryptJson(dk.aesKey, entry),
    encryptJson(dk.aesKey, outboxItem),
  ]);

  const seq = await encDb.transaction('rw', [encDb.entries, encDb.outbox], async () => {
    await encDb.entries.put({ k: entry.id, ...encEntry });
    return encDb.outbox.add(encOutbox);
  });

  entriesMap.set(entry.id, entry);
  if (typeof seq === 'number') {
    outboxMap.set(seq, { ...outboxItem, seq });
  }
  rebuildEntriesSnap();
  rebuildOutboxSnap();
  emitStoreChange();
  notifyLocalWrite();
  return entry;
}

export async function softDeleteEntryLocal(id: string): Promise<Entry | null> {
  const dk = assertUnlocked();
  const existing = entriesMap.get(id);
  if (!existing) return null;

  const nowIso = new Date().toISOString();
  const updated: Entry = {
    ...existing,
    deleted: true,
    updatedAt: nowIso,
  };
  const outboxItem: OutboxRow = {
    table: 'entries',
    rowId: updated.id,
    updatedAt: nowIso,
  };

  const [encEntry, encOutbox] = await Promise.all([
    encryptJson(dk.aesKey, updated),
    encryptJson(dk.aesKey, outboxItem),
  ]);

  const seq = await encDb.transaction('rw', [encDb.entries, encDb.outbox], async () => {
    await encDb.entries.put({ k: updated.id, ...encEntry });
    return encDb.outbox.add(encOutbox);
  });

  entriesMap.set(updated.id, updated);
  if (typeof seq === 'number') {
    outboxMap.set(seq, { ...outboxItem, seq });
  }
  rebuildEntriesSnap();
  rebuildOutboxSnap();
  emitStoreChange();
  notifyLocalWrite();

  // If any active slip was linked to this deleted entry, clear its link so the user can add again
  const linkedSlips = Array.from(slipsMap.values()).filter(
    (s) => !s.deleted && s.entryId === updated.id
  );
  for (const linked of linkedSlips) {
    await updateSlipEntryLinkLocal(linked.id, '');
  }

  return updated;
}

export async function restoreEntryLocal(id: string): Promise<Entry | null> {
  const dk = assertUnlocked();
  const existing = entriesMap.get(id);
  if (!existing) return null;

  const nowIso = new Date().toISOString();
  const updated: Entry = {
    ...existing,
    deleted: false,
    updatedAt: nowIso,
  };
  const outboxItem: OutboxRow = {
    table: 'entries',
    rowId: updated.id,
    updatedAt: nowIso,
  };

  const [encEntry, encOutbox] = await Promise.all([
    encryptJson(dk.aesKey, updated),
    encryptJson(dk.aesKey, outboxItem),
  ]);

  const seq = await encDb.transaction('rw', [encDb.entries, encDb.outbox], async () => {
    await encDb.entries.put({ k: updated.id, ...encEntry });
    return encDb.outbox.add(encOutbox);
  });

  entriesMap.set(updated.id, updated);
  if (typeof seq === 'number') {
    outboxMap.set(seq, { ...outboxItem, seq });
  }
  rebuildEntriesSnap();
  rebuildOutboxSnap();
  emitStoreChange();
  notifyLocalWrite();

  // If any active slip was linked to this deleted entry, clear its link so the user can add again
  const linkedSlips = Array.from(slipsMap.values()).filter(
    (s) => !s.deleted && s.entryId === updated.id
  );
  for (const linked of linkedSlips) {
    await updateSlipEntryLinkLocal(linked.id, '');
  }

  return updated;
}

export async function saveCategoryLocal(
  category: Category,
  prevName?: string
): Promise<Category> {
  const dk = assertUnlocked();
  const nowIso = new Date().toISOString();
  const normalized: Category = {
    name: category.name.trim(),
    type: category.type,
    icon: category.icon.trim(),
    color: category.color.trim(),
    order: category.order,
    archived: category.archived,
  };
  const trimmedPrev = prevName?.trim() ?? '';
  const isRename = trimmedPrev !== '' && trimmedPrev !== normalized.name;

  const relabeledEntries: Entry[] = isRename
    ? entriesSnap
        .filter((e) => e.category === trimmedPrev && e.type === normalized.type)
        .map((e) => ({ ...e, category: normalized.name, updatedAt: nowIso }))
    : [];

  const relabeledRules: RecurringRule[] = isRename
    ? recurringSnap
        .filter((r) => r.category === trimmedPrev && r.type === normalized.type)
        .map((r) => ({ ...r, category: normalized.name }))
    : [];

  const outboxItems: OutboxRow[] = [
    ...relabeledEntries.map((e): OutboxRow => ({
      table: 'entries',
      rowId: e.id,
      updatedAt: nowIso,
    })),
    ...relabeledRules.map((r): OutboxRow => ({
      table: 'recurring',
      rowId: r.id,
      updatedAt: nowIso,
    })),
    {
      table: 'categories',
      rowId: normalized.name,
      updatedAt: nowIso,
      ...(isRename ? { prevName: trimmedPrev } : {}),
    },
  ];

  const [
    prevCatKey,
    newCatKey,
    encCat,
    encEntries,
    encRules,
    encOutboxes,
  ] = await Promise.all([
    isRename ? hmacRowKeyHex(dk.hmacKey, trimmedPrev) : Promise.resolve(null),
    hmacRowKeyHex(dk.hmacKey, normalized.name),
    encryptJson(dk.aesKey, normalized),
    Promise.all(
      relabeledEntries.map(async (e) => ({ k: e.id, ...(await encryptJson(dk.aesKey, e)) }))
    ),
    Promise.all(
      relabeledRules.map(async (r) => ({ k: r.id, ...(await encryptJson(dk.aesKey, r)) }))
    ),
    Promise.all(outboxItems.map((o) => encryptJson(dk.aesKey, o))),
  ]);

  const seqs = await encDb.transaction(
    'rw',
    [encDb.categories, encDb.entries, encDb.recurring, encDb.outbox],
    async () => {
      if (prevCatKey) {
        await encDb.categories.delete(prevCatKey);
      }
      if (encEntries.length > 0) {
        await encDb.entries.bulkPut(encEntries);
      }
      if (encRules.length > 0) {
        await encDb.recurring.bulkPut(encRules);
      }
      await encDb.categories.put({ k: newCatKey, ...encCat });
      return encDb.outbox.bulkAdd(encOutboxes, { allKeys: true });
    }
  );

  if (isRename) {
    categoriesMap.delete(trimmedPrev);
  }
  categoriesMap.set(normalized.name, normalized);
  for (const e of relabeledEntries) entriesMap.set(e.id, e);
  for (const r of relabeledRules) recurringMap.set(r.id, r);
  seqs.forEach((seq, idx) => {
    const item = outboxItems[idx];
    if (typeof seq === 'number' && item) {
      outboxMap.set(seq, { ...item, seq });
    }
  });

  rebuildCategoriesSnap();
  if (relabeledEntries.length > 0) rebuildEntriesSnap();
  if (relabeledRules.length > 0) rebuildRecurringSnap();
  rebuildOutboxSnap();
  emitStoreChange();
  notifyLocalWrite();
  return normalized;
}

export async function reorderCategoriesLocal(categories: readonly Category[]): Promise<void> {
  if (categories.length === 0) return;
  const dk = assertUnlocked();
  const nowIso = new Date().toISOString();

  const outboxItems: OutboxRow[] = categories.map((cat) => ({
    table: 'categories',
    rowId: cat.name,
    updatedAt: nowIso,
  }));

  const [encCats, encOutboxes] = await Promise.all([
    Promise.all(
      categories.map(async (cat) => ({
        k: await hmacRowKeyHex(dk.hmacKey, cat.name),
        ...(await encryptJson(dk.aesKey, cat)),
      }))
    ),
    Promise.all(outboxItems.map((o) => encryptJson(dk.aesKey, o))),
  ]);

  const seqs = await encDb.transaction('rw', [encDb.categories, encDb.outbox], async () => {
    await encDb.categories.bulkPut(encCats);
    return encDb.outbox.bulkAdd(encOutboxes, { allKeys: true });
  });

  for (const cat of categories) categoriesMap.set(cat.name, cat);
  seqs.forEach((seq, idx) => {
    const item = outboxItems[idx];
    if (typeof seq === 'number' && item) {
      outboxMap.set(seq, { ...item, seq });
    }
  });
  rebuildCategoriesSnap();
  rebuildOutboxSnap();
  emitStoreChange();
  notifyLocalWrite();
}

export async function saveRecurringRuleLocal(
  input: Omit<RecurringRule, 'id'> & { id?: string }
): Promise<RecurringRule> {
  const dk = assertUnlocked();
  const nowIso = new Date().toISOString();
  const rule: RecurringRule = {
    id: input.id?.trim() || createRecurringId(),
    type: input.type,
    category: input.category.trim(),
    item: input.item.trim(),
    amount: Math.round(Math.abs(input.amount)),
    dayOfMonth: Math.max(1, Math.min(28, Math.floor(input.dayOfMonth))),
    startMonth: input.startMonth.trim(),
    endMonth: input.endMonth.trim(),
    active: input.active,
    lastGenerated: input.lastGenerated.trim(),
  };

  const outboxItem: OutboxRow = {
    table: 'recurring',
    rowId: rule.id,
    updatedAt: nowIso,
  };

  const [encRule, encOutbox] = await Promise.all([
    encryptJson(dk.aesKey, rule),
    encryptJson(dk.aesKey, outboxItem),
  ]);

  const seq = await encDb.transaction('rw', [encDb.recurring, encDb.outbox], async () => {
    await encDb.recurring.put({ k: rule.id, ...encRule });
    return encDb.outbox.add(encOutbox);
  });

  recurringMap.set(rule.id, rule);
  if (typeof seq === 'number') {
    outboxMap.set(seq, { ...outboxItem, seq });
  }
  rebuildRecurringSnap();
  rebuildOutboxSnap();
  emitStoreChange();
  notifyLocalWrite();
  return rule;
}

/**
 * Removes flushed outbox rows by sequence number (called after batchUpsert succeeds).
 */
export async function deleteOutboxSeqs(seqs: readonly number[]): Promise<void> {
  assertUnlocked();
  if (seqs.length === 0) return;
  await encDb.outbox.bulkDelete([...seqs]);
  for (const seq of seqs) outboxMap.delete(seq);
  rebuildOutboxSnap();
  emitStoreChange();
}

/**
 * Applies pulled data from the server into encrypted Dexie + in-memory store atomically.
 */
export async function applyPulledData(params: {
  entriesToPut: readonly Entry[];
  categoriesToReplace: readonly Category[] | null;
  recurringToReplace: readonly RecurringRule[] | null;
  metaUpdates: readonly MetaRecord[];
}): Promise<void> {
  const dk = assertUnlocked();

  const [encEntries, encCats, encRules, encMetas] = await Promise.all([
    Promise.all(
      params.entriesToPut.map(async (e) => ({
        k: e.id,
        ...(await encryptJson(dk.aesKey, e)),
      }))
    ),
    params.categoriesToReplace
      ? Promise.all(
          params.categoriesToReplace.map(async (c) => ({
            k: await hmacRowKeyHex(dk.hmacKey, c.name),
            ...(await encryptJson(dk.aesKey, c)),
          }))
        )
      : Promise.resolve(null),
    params.recurringToReplace
      ? Promise.all(
          params.recurringToReplace.map(async (r) => ({
            k: r.id,
            ...(await encryptJson(dk.aesKey, r)),
          }))
        )
      : Promise.resolve(null),
    Promise.all(
      params.metaUpdates.map(async (m) => ({
        k: await hmacRowKeyHex(dk.hmacKey, m.key),
        ...(await encryptJson(dk.aesKey, m)),
      }))
    ),
  ]);

  await encDb.transaction(
    'rw',
    [encDb.entries, encDb.categories, encDb.recurring, encDb.meta],
    async () => {
      if (encEntries.length > 0) {
        await encDb.entries.bulkPut(encEntries);
      }
      if (encCats) {
        await encDb.categories.clear();
        if (encCats.length > 0) {
          await encDb.categories.bulkPut(encCats);
        }
      }
      if (encRules) {
        await encDb.recurring.clear();
        if (encRules.length > 0) {
          await encDb.recurring.bulkPut(encRules);
        }
      }
      if (encMetas.length > 0) {
        await encDb.meta.bulkPut(encMetas);
      }
    }
  );

  for (const e of params.entriesToPut) entriesMap.set(e.id, e);
  if (params.categoriesToReplace) {
    categoriesMap.clear();
    for (const c of params.categoriesToReplace) categoriesMap.set(c.name, c);
  }
  if (params.recurringToReplace) {
    recurringMap.clear();
    for (const r of params.recurringToReplace) recurringMap.set(r.id, r);
  }
  for (const m of params.metaUpdates) metaMap.set(m.key, m.value);

  if (params.entriesToPut.length > 0) rebuildEntriesSnap();
  if (params.categoriesToReplace) rebuildCategoriesSnap();
  if (params.recurringToReplace) rebuildRecurringSnap();
  emitStoreChange();
}

/* ============================================================================
 * Encrypted Salary Slips CRUD (metadata in `slips`, AES-GCM PDF bytes in `slipFiles`)
 * ========================================================================== */

export interface SaveSlipInput {
  id?: string;
  month: string;
  fileName: string;
  size: number;
  sha256: string;
  source: SlipSource;
  receivedAt?: string;
}

/**
 * Encrypts and stores a new slip + its exact PDF bytes locally and queues a `slipUpload` outbox item.
 */
export async function saveSlipLocal(
  input: SaveSlipInput,
  pdfBytes: ArrayBuffer
): Promise<Slip> {
  const dk = assertUnlocked();
  const nowIso = new Date().toISOString();
  const id = input.id?.trim() || createSlipId();

  const slip: Slip = {
    id,
    month: input.month.trim(),
    fileName: input.fileName.trim(),
    driveFileId: '',
    size: input.size,
    sha256: input.sha256.toLowerCase(),
    source: input.source,
    receivedAt: input.receivedAt ?? nowIso,
    updatedAt: nowIso,
    deleted: false,
  };

  const outboxItem: OutboxRow = {
    table: 'slipUpload',
    rowId: slip.id,
    updatedAt: nowIso,
  };

  const [encMeta, encFile, encOutbox] = await Promise.all([
    encryptJson(dk.aesKey, slip),
    encryptBytes(dk.aesKey, pdfBytes),
    encryptJson(dk.aesKey, outboxItem),
  ]);

  const seq = await encDb.transaction(
    'rw',
    [encDb.slips, encDb.slipFiles, encDb.outbox],
    async () => {
      await encDb.slips.put({ k: slip.id, ...encMeta });
      await encDb.slipFiles.put({ k: slip.id, ...encFile });
      return encDb.outbox.add(encOutbox);
    }
  );

  slipsMap.set(slip.id, slip);
  cachedSlipIdsSet.add(slip.id);
  if (typeof seq === 'number') {
    outboxMap.set(seq, { ...outboxItem, seq });
  }
  rebuildSlipsSnap();
  rebuildCachedSlipIdsSnap();
  rebuildDismissedSlipIdsSnap();
  rebuildOutboxSnap();
  emitStoreChange();
  notifyLocalWrite();
  return slip;
}

/** Updates a slip's month locally and queues `slipUpdate`. */
export async function updateSlipMonthLocal(id: string, month: string): Promise<Slip | null> {
  const dk = assertUnlocked();
  const existing = slipsMap.get(id);
  if (!existing || existing.deleted) return null;

  const nowIso = new Date().toISOString();
  const updated: Slip = {
    ...existing,
    month: month.trim(),
    updatedAt: nowIso,
  };
  const outboxItem: OutboxRow = {
    table: 'slipUpdate',
    rowId: updated.id,
    updatedAt: nowIso,
  };

  const [encMeta, encOutbox] = await Promise.all([
    encryptJson(dk.aesKey, updated),
    encryptJson(dk.aesKey, outboxItem),
  ]);

  const seq = await encDb.transaction('rw', [encDb.slips, encDb.outbox], async () => {
    await encDb.slips.put({ k: updated.id, ...encMeta });
    return encDb.outbox.add(encOutbox);
  });

  slipsMap.set(updated.id, updated);
  if (typeof seq === 'number') {
    outboxMap.set(seq, { ...outboxItem, seq });
  }
  rebuildSlipsSnap();
  rebuildOutboxSnap();
  emitStoreChange();
  notifyLocalWrite();
  return updated;
}

/** Links (or clears when entryId is '') a salary entry on a slip and queues `slipUpdate`. */
export async function updateSlipEntryLinkLocal(
  id: string,
  entryId: string
): Promise<Slip | null> {
  const dk = assertUnlocked();
  const existing = slipsMap.get(id);
  if (!existing || existing.deleted) return null;

  const trimmedEntryId = entryId.trim();
  const nowIso = new Date().toISOString();
  const updated: Slip = {
    ...existing,
    entryId: trimmedEntryId,
    updatedAt: nowIso,
  };
  const outboxItem: OutboxRow = {
    table: 'slipUpdate',
    rowId: updated.id,
    updatedAt: nowIso,
  };

  const [encMeta, encOutbox] = await Promise.all([
    encryptJson(dk.aesKey, updated),
    encryptJson(dk.aesKey, outboxItem),
  ]);

  const seq = await encDb.transaction('rw', [encDb.slips, encDb.outbox], async () => {
    await encDb.slips.put({ k: updated.id, ...encMeta });
    return encDb.outbox.add(encOutbox);
  });

  slipsMap.set(updated.id, updated);
  if (typeof seq === 'number') {
    outboxMap.set(seq, { ...outboxItem, seq });
  }
  rebuildSlipsSnap();
  rebuildOutboxSnap();
  emitStoreChange();
  notifyLocalWrite();
  return updated;
}

/** Marks a slip deleted locally, removes its cached encrypted bytes, and queues `slipDelete`. */
export async function deleteSlipLocal(id: string): Promise<Slip | null> {
  const dk = assertUnlocked();
  const existing = slipsMap.get(id);
  if (!existing) return null;

  const nowIso = new Date().toISOString();
  const updated: Slip = {
    ...existing,
    deleted: true,
    updatedAt: nowIso,
  };
  const outboxItem: OutboxRow = {
    table: 'slipDelete',
    rowId: updated.id,
    updatedAt: nowIso,
  };

  const [encMeta, encOutbox] = await Promise.all([
    encryptJson(dk.aesKey, updated),
    encryptJson(dk.aesKey, outboxItem),
  ]);

  const seq = await encDb.transaction(
    'rw',
    [encDb.slips, encDb.slipFiles, encDb.outbox],
    async () => {
      await encDb.slips.put({ k: updated.id, ...encMeta });
      await encDb.slipFiles.delete(updated.id);
      return encDb.outbox.add(encOutbox);
    }
  );

  slipsMap.set(updated.id, updated);
  cachedSlipIdsSet.delete(updated.id);
  if (typeof seq === 'number') {
    outboxMap.set(seq, { ...outboxItem, seq });
  }
  rebuildSlipsSnap();
  rebuildCachedSlipIdsSnap();
  rebuildDismissedSlipIdsSnap();
  rebuildOutboxSnap();
  emitStoreChange();
  notifyLocalWrite();
  return updated;
}

/** Caches downloaded PDF bytes encrypted under DK for offline access. */
export async function cacheSlipBytesLocal(id: string, pdfBytes: ArrayBuffer): Promise<void> {
  const dk = assertUnlocked();
  const encFile = await encryptBytes(dk.aesKey, pdfBytes);
  await encDb.slipFiles.put({ k: id, ...encFile });
  cachedSlipIdsSet.add(id);
  rebuildCachedSlipIdsSnap();
  emitStoreChange();
}

/** Reads and decrypts cached PDF bytes for a slip, or returns null if not cached locally. */
export async function readSlipBytesLocal(id: string): Promise<ArrayBuffer | null> {
  const dk = assertUnlocked();
  const row = await encDb.slipFiles.get(id);
  if (!row) return null;
  return decryptBytes(dk.aesKey, row.iv, row.ct);
}

/** Evicts cached encrypted PDF bytes from local storage (used by "Available offline" toggle). */
export async function evictSlipBytesLocal(id: string): Promise<void> {
  assertUnlocked();
  await encDb.slipFiles.delete(id);
  cachedSlipIdsSet.delete(id);
  rebuildCachedSlipIdsSnap();
  emitStoreChange();
}

/** Applies pulled slip metadata rows and cursor updates atomically. */
export async function applyPulledSlips(params: {
  slipsToPut: readonly Slip[];
  metaUpdates: readonly MetaRecord[];
}): Promise<void> {
  const dk = assertUnlocked();

  const [encSlips, encMetas] = await Promise.all([
    Promise.all(
      params.slipsToPut.map(async (s) => ({
        k: s.id,
        ...(await encryptJson(dk.aesKey, s)),
      }))
    ),
    Promise.all(
      params.metaUpdates.map(async (m) => ({
        k: await hmacRowKeyHex(dk.hmacKey, m.key),
        ...(await encryptJson(dk.aesKey, m)),
      }))
    ),
  ]);

  const deletedIds = params.slipsToPut.filter((s) => s.deleted).map((s) => s.id);

  await encDb.transaction('rw', [encDb.slips, encDb.slipFiles, encDb.meta], async () => {
    if (encSlips.length > 0) {
      await encDb.slips.bulkPut(encSlips);
    }
    if (deletedIds.length > 0) {
      await encDb.slipFiles.bulkDelete(deletedIds);
    }
    if (encMetas.length > 0) {
      await encDb.meta.bulkPut(encMetas);
    }
  });

  for (const s of params.slipsToPut) {
    slipsMap.set(s.id, s);
    if (s.deleted) cachedSlipIdsSet.delete(s.id);
  }
  for (const m of params.metaUpdates) metaMap.set(m.key, m.value);

  if (params.slipsToPut.length > 0) rebuildSlipsSnap();
  if (deletedIds.length > 0) rebuildCachedSlipIdsSnap();
  emitStoreChange();
}

