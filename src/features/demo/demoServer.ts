import { ApiError } from '@/lib/api';
import { DEFAULT_CATEGORIES } from '@/lib/categoryColors';
import { currentMonthKeyIST, todayIST } from '@/lib/dates';
import type {
  ApiAction,
  ApiActionMap,
  BatchUpsertPayload,
  Category,
  Entry,
  GenerateRecurringResult,
  PullData,
  PullPayload,
  RecurringRule,
  Slip,
} from '@/lib/types';
import { buildSampleData } from './sampleData';

/**
 * Stands in for the Apps Script backend in demo mode. It answers the same actions from
 * memory, so the app's own sync, lock and export code runs unchanged. Reloading starts over.
 */

const entries = new Map<string, Entry>();
const categories = new Map<string, Category>(DEFAULT_CATEGORIES.map((c) => [c.name, { ...c }]));
const recurring = new Map<string, RecurringRule>();
const slips = new Map<string, Slip>();
let slipFiles = new Map<string, string>();
let device: { verifier: string; share: string } | null = null;
let version = 1;
let ready: Promise<void> | null = null;

async function load(): Promise<void> {
  const sample = await buildSampleData();
  for (const e of sample.entries) entries.set(e.id, e);
  for (const r of sample.recurring) recurring.set(r.id, r);
  for (const s of sample.slips) slips.set(s.id, s);
  slipFiles = sample.slipFiles;
}

function pull(payload: PullPayload): PullData {
  const dataVersion = String(version);
  if (payload.knownVersion === dataVersion) return { unchanged: true, dataVersion };
  const { since, slipsSince } = payload;
  return {
    entries: [...entries.values()].filter((e) => !since || (e.syncedAt ?? '') > since),
    categories: [...categories.values()],
    recurring: [...recurring.values()],
    slips: [...slips.values()].filter((s) => !slipsSince || (s.syncedAt ?? '') > slipsSince),
    dataVersion,
  };
}

function batchUpsert(payload: BatchUpsertPayload, now: string) {
  for (const e of payload.entries ?? []) entries.set(e.id, { ...e, syncedAt: now });
  for (const { prevName, ...category } of payload.categories ?? []) {
    if (prevName) categories.delete(prevName);
    categories.set(category.name, category);
  }
  for (const r of payload.recurring ?? []) recurring.set(r.id, r);
  const entryIds = (payload.entries ?? []).map((e) => e.id);
  const categoryNames = (payload.categories ?? []).map((c) => c.name);
  const recurringIds = (payload.recurring ?? []).map((r) => r.id);
  return {
    ids: [...entryIds, ...categoryNames, ...recurringIds],
    entries: entryIds,
    categories: categoryNames,
    recurring: recurringIds,
  };
}

/** Same rules as `generateRecurringUnlocked_` in backend/Code.gs. */
function generateRecurring(now: string): GenerateRecurringResult {
  const month = currentMonthKeyIST();
  const today = todayIST();
  const created: string[] = [];
  let skipped = 0;
  for (const r of recurring.values()) {
    const date = `${month}-${String(r.dayOfMonth).padStart(2, '0')}`;
    const id = `r_${r.id}_${month}`;
    const due =
      r.active &&
      (!r.startMonth || month >= r.startMonth) &&
      (!r.endMonth || month <= r.endMonth) &&
      date <= today;
    if (!due || entries.has(id)) {
      skipped += 1;
      continue;
    }
    entries.set(id, {
      id,
      date,
      type: r.type,
      category: r.category,
      item: r.item,
      amount: r.amount,
      note: '',
      recurringId: r.id,
      createdAt: now,
      updatedAt: now,
      deleted: false,
      syncedAt: now,
    });
    recurring.set(r.id, { ...r, lastGenerated: month });
    created.push(id);
  }
  return { month, created, skipped };
}

function getSlip(id: string): Slip {
  const slip = slips.get(id);
  if (!slip || slip.deleted) throw new ApiError('File not found', { code: 'NOT_FOUND' });
  return slip;
}

type Handlers = {
  [A in ApiAction]: (payload: ApiActionMap[A]['payload'], now: string) => ApiActionMap[A]['response'];
};

const handlers: Handlers = {
  warm: () => ({}),
  ping: (_, now) => ({ serverTime: now }),
  verifyKey: () => ({ valid: true }),
  registerDevice: ({ deviceId, verifier, share }) => {
    device = { verifier, share };
    return { deviceId };
  },
  unlockDevice: ({ verifier }) => {
    if (!device || device.verifier !== verifier) {
      throw new ApiError('Wrong PIN.', { code: 'WRONG_PIN' });
    }
    return { share: device.share };
  },
  changeDevicePin: ({ deviceId, verifier, share }) => {
    device = { verifier, share };
    return { deviceId };
  },
  revokeDevice: ({ deviceId }) => ({ deviceId }),
  pull,
  batchUpsert,
  generateRecurring: (_, now) => generateRecurring(now),
  listSlips: () => ({ slips: [...slips.values()] }),
  uploadSlip: ({ dataBase64, ...meta }, now) => {
    const slip: Slip = { ...meta, driveFileId: '', updatedAt: now, deleted: false, syncedAt: now };
    slips.set(slip.id, slip);
    slipFiles.set(slip.id, dataBase64);
    return { slip };
  },
  getSlip: ({ id }) => {
    const { sha256, size, fileName } = getSlip(id);
    return { dataBase64: slipFiles.get(id) ?? '', sha256, size, fileName };
  },
  updateSlip: ({ id, month, entryId }, now) => {
    const current = getSlip(id);
    const slip: Slip = {
      ...current,
      month: month ?? current.month,
      entryId: entryId ?? current.entryId,
      updatedAt: now,
      syncedAt: now,
    };
    slips.set(id, slip);
    return { slip };
  },
  deleteSlip: ({ id }, now) => {
    slips.set(id, { ...getSlip(id), deleted: true, updatedAt: now, syncedAt: now });
    slipFiles.delete(id);
    return { id };
  },
  importSlipsNow: () => ({ imported: 0, skipped: 0 }),
};

const WRITES: ReadonlySet<ApiAction> = new Set([
  'batchUpsert',
  'generateRecurring',
  'uploadSlip',
  'updateSlip',
  'deleteSlip',
]);

export async function demoPost<A extends ApiAction>(
  action: A,
  payload: ApiActionMap[A]['payload']
): Promise<{ data: ApiActionMap[A]['response']; serverTime: string }> {
  ready ??= load();
  await ready;
  const serverTime = new Date().toISOString();
  const data = handlers[action](payload, serverTime);
  if (WRITES.has(action)) version += 1;
  return { data, serverTime };
}
