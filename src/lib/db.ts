import Dexie, { type EntityTable } from 'dexie';
import type {
  Category,
  Entry,
  MetaRecord,
  OutboxRow,
  RecurringRule,
} from './types';

export class PaisaDatabase extends Dexie {
  entries!: EntityTable<Entry, 'id'>;
  categories!: EntityTable<Category, 'name'>;
  recurring!: EntityTable<RecurringRule, 'id'>;
  outbox!: EntityTable<OutboxRow, 'seq'>;
  meta!: EntityTable<MetaRecord, 'key'>;

  constructor() {
    super('paisa');

    this.version(1).stores({
      entries: 'id, date, type, category, [date+type], updatedAt, deleted',
      categories: 'name, type, order, archived',
      recurring: 'id, active, dayOfMonth',
      outbox: '++seq, table, rowId',
      meta: 'key',
    });
  }
}

export const db = new PaisaDatabase();

type LocalWriteListener = () => void;
const writeListeners = new Set<LocalWriteListener>();

export function subscribeLocalWrites(listener: LocalWriteListener): () => void {
  writeListeners.add(listener);
  return () => {
    writeListeners.delete(listener);
  };
}

export function notifyLocalWrite(): void {
  for (const listener of writeListeners) {
    listener();
  }
}

/** Creates a collision-free client-side ID from base36 timestamp + random suffix. */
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

/** Writes an entry locally to Dexie and queues an outbox row atomically. */
export async function saveEntryLocal(input: SaveEntryInput): Promise<Entry> {
  const nowIso = new Date().toISOString();
  const id = input.id?.trim() || createEntryId();

  const saved = await db.transaction('rw', [db.entries, db.outbox], async () => {
    const existing = await db.entries.get(id);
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

    await db.entries.put(entry);
    await db.outbox.add({
      table: 'entries',
      rowId: entry.id,
      updatedAt: nowIso,
    });
    return entry;
  });

  notifyLocalWrite();
  return saved;
}

/** Soft-deletes an entry locally (`deleted = true`) and queues an outbox row. */
export async function softDeleteEntryLocal(id: string): Promise<Entry | null> {
  const nowIso = new Date().toISOString();

  const deletedEntry = await db.transaction('rw', [db.entries, db.outbox], async () => {
    const existing = await db.entries.get(id);
    if (!existing) return null;

    const updated: Entry = {
      ...existing,
      deleted: true,
      updatedAt: nowIso,
    };
    await db.entries.put(updated);
    await db.outbox.add({
      table: 'entries',
      rowId: updated.id,
      updatedAt: nowIso,
    });
    return updated;
  });

  if (deletedEntry) {
    notifyLocalWrite();
  }
  return deletedEntry;
}

/** Restores a soft-deleted entry (`deleted = false`) — used for 5s Undo toast. */
export async function restoreEntryLocal(id: string): Promise<Entry | null> {
  const nowIso = new Date().toISOString();

  const restored = await db.transaction('rw', [db.entries, db.outbox], async () => {
    const existing = await db.entries.get(id);
    if (!existing) return null;

    const updated: Entry = {
      ...existing,
      deleted: false,
      updatedAt: nowIso,
    };
    await db.entries.put(updated);
    await db.outbox.add({
      table: 'entries',
      rowId: updated.id,
      updatedAt: nowIso,
    });
    return updated;
  });

  if (restored) {
    notifyLocalWrite();
  }
  return restored;
}

/**
 * Saves (or renames) a category locally and queues outbox rows.
 * When renaming (`prevName` differs from `category.name`), also relabels every
 * matching entry (same category & type) and matching recurring rule in the same
 * transaction, updating `updatedAt` and queueing an outbox row for each.
 */
export async function saveCategoryLocal(
  category: Category,
  prevName?: string
): Promise<Category> {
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

  await db.transaction(
    'rw',
    [db.categories, db.entries, db.recurring, db.outbox],
    async () => {
      if (isRename) {
        await db.categories.delete(trimmedPrev);

        const matchingEntries = (
          await db.entries.where('category').equals(trimmedPrev).toArray()
        ).filter((entry) => entry.type === normalized.type);

        if (matchingEntries.length > 0) {
          const relabeledEntries: Entry[] = matchingEntries.map((entry) => ({
            ...entry,
            category: normalized.name,
            updatedAt: nowIso,
          }));
          await db.entries.bulkPut(relabeledEntries);
          await db.outbox.bulkAdd(
            relabeledEntries.map((entry) => ({
              table: 'entries' as const,
              rowId: entry.id,
              updatedAt: nowIso,
            }))
          );
        }

        const matchingRecurring = (await db.recurring.toArray()).filter(
          (rule) => rule.category === trimmedPrev && rule.type === normalized.type
        );
        if (matchingRecurring.length > 0) {
          const relabeledRules: RecurringRule[] = matchingRecurring.map((rule) => ({
            ...rule,
            category: normalized.name,
          }));
          await db.recurring.bulkPut(relabeledRules);
          await db.outbox.bulkAdd(
            relabeledRules.map((rule) => ({
              table: 'recurring' as const,
              rowId: rule.id,
              updatedAt: nowIso,
            }))
          );
        }
      }

      await db.categories.put(normalized);
      await db.outbox.add({
        table: 'categories',
        rowId: normalized.name,
        updatedAt: nowIso,
        ...(isRename ? { prevName: trimmedPrev } : {}),
      });
    }
  );

  notifyLocalWrite();
  return normalized;
}

/** Updates the order of multiple categories atomically and queues outbox rows. */
export async function reorderCategoriesLocal(categories: readonly Category[]): Promise<void> {
  if (categories.length === 0) return;
  const nowIso = new Date().toISOString();

  await db.transaction('rw', [db.categories, db.outbox], async () => {
    await db.categories.bulkPut([...categories]);
    await db.outbox.bulkAdd(
      categories.map((cat) => ({
        table: 'categories' as const,
        rowId: cat.name,
        updatedAt: nowIso,
      }))
    );
  });

  notifyLocalWrite();
}

/** Saves a recurring rule locally and queues an outbox row. */
export async function saveRecurringRuleLocal(
  input: Omit<RecurringRule, 'id'> & { id?: string }
): Promise<RecurringRule> {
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

  await db.transaction('rw', [db.recurring, db.outbox], async () => {
    await db.recurring.put(rule);
    await db.outbox.add({
      table: 'recurring',
      rowId: rule.id,
      updatedAt: nowIso,
    });
  });

  notifyLocalWrite();
  return rule;
}
