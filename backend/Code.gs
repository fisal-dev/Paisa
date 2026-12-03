/**
 * Paisa — Personal Salary & Expense PWA Backend (Google Apps Script)
 *
 * Bound to the "Paisa DB" Google Spreadsheet.
 * Tabs: Entries, Categories, Recurring, Settings.
 *
 * API: POST only (Content-Type: text/plain;charset=utf-8)
 * Body: JSON string { key, action, payload }
 * Response: { ok: true, data, serverTime } | { ok: false, error }
 */

const TIMEZONE = 'Asia/Kolkata';

const SCHEMAS = {
  Entries: [
    'id',
    'date',
    'type',
    'category',
    'item',
    'amount',
    'note',
    'recurringId',
    'createdAt',
    'updatedAt',
    'deleted',
    'syncedAt',
  ],
  Categories: ['name', 'type', 'icon', 'color', 'order', 'archived'],
  Recurring: [
    'id',
    'type',
    'category',
    'item',
    'amount',
    'dayOfMonth',
    'startMonth',
    'endMonth',
    'active',
    'lastGenerated',
  ],
  Settings: ['key', 'value'],
  Slips: [
    'id',
    'month',
    'fileName',
    'driveFileId',
    'size',
    'sha256',
    'source',
    'receivedAt',
    'updatedAt',
    'deleted',
    'syncedAt',
    'entryId',
  ],
};

// Columns forced to plain-text ('@') format so Sheets never auto-converts dates/months
const TEXT_FORMAT_COLUMNS = {
  Entries: ['date', 'createdAt', 'updatedAt', 'syncedAt'],
  Recurring: ['startMonth', 'endMonth', 'lastGenerated'],
  Slips: ['month', 'receivedAt', 'updatedAt', 'syncedAt', 'entryId'],
};

const SEED_CATEGORIES = [
  ['Salary', 'income', '💰', 'emerald', 1, false],
  ['Freelance', 'income', '💻', 'teal', 2, false],
  ['Other Income', 'income', '✨', 'green', 3, false],
  ['Food', 'expense', '🍽️', 'orange', 4, false],
  ['Groceries', 'expense', '🛒', 'lime', 5, false],
  ['Transport', 'expense', '🚗', 'sky', 6, false],
  ['Travel', 'expense', '✈️', 'blue', 7, false],
  ['Shopping', 'expense', '🛍️', 'pink', 8, false],
  ['Bills Recharge & Fees', 'expense', '🧾', 'amber', 9, false],
  ['Gym & Fitness', 'expense', '🏋️', 'red', 10, false],
  ['Personal Care', 'expense', '🧴', 'rose', 11, false],
  ['Entertainment', 'expense', '🎬', 'purple', 12, false],
  ['Gifts & Family', 'expense', '🎁', 'fuchsia', 13, false],
  ['Home & Setup', 'expense', '🏠', 'cyan', 14, false],
  ['Loan / Kadam', 'expense', '🤝', 'indigo', 15, false],
  ['Medical', 'expense', '🩺', 'violet', 16, false],
  ['Savings / Investments', 'expense', '📈', 'yellow', 17, false],
  ['Other', 'expense', '📦', 'slate', 18, false],
];

const MAX_AUTH_FAILURES = 10;
const AUTH_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const AUTH_FAILS_PROP = 'authFails';
const AUTH_WINDOW_START_PROP = 'authFailWindowStart';
const DEVICE_PROP_PREFIX = 'device:';
const DEVICE_MAX_FAILS = 5;
const DEVICE_COOLDOWN_MS = 2000; // 2 seconds after a wrong PIN
const MIN_STRONG_KEY_LEN = 32;
const MAX_BODY_BYTES = 1024 * 1024; // 1 MB for all standard actions
const MAX_UPLOAD_SLIP_BODY_BYTES = 14 * 1024 * 1024; // 14 MB base64 ONLY for uploadSlip
const MAX_SLIP_BYTES = 10 * 1024 * 1024; // 10 MB raw PDF max
const SLIPS_FOLDER_NAME = 'Paisa Salary Slips';
const SLIPS_FOLDER_ID_PROP = 'slipsFolderId';
const SLIP_EMAIL_QUERY_PROP = 'slipEmailQuery';
const SLIP_NOTIFY_PROP = 'slipNotify';
const PAISA_APP_URL = 'https://mypaisa.pages.dev';
const SLIP_SEEN_MSG_IDS_PROP = 'slipSeenMessageIds';
const SLIP_LAST_IMPORT_PROP = 'lastSlipImportAt';
const SLIP_IMPORT_COOLDOWN_MS = 60 * 1000; // 1 minute rate limit for importSlipsNow
const SLIP_SEEN_MAX = 500;
const DEFAULT_SLIP_EMAIL_QUERY = 'subject:"Cha-ching" (from:razorpay.com OR from:adx-clerator.com)';
const MAX_ITEM_LEN = 500;
const MAX_NOTE_LEN = 500;
const MAX_CATEGORY_LEN = 60;
const MAX_FILENAME_LEN = 180;
const LOCK_TIMEOUT_MS = 30000;

/* ============================================================================
 * Web App Entrypoint (POST only)
 * ========================================================================== */

function doPost(e) {
  try {
    if (!e || !e.postData || typeof e.postData.contents !== 'string') {
      return jsonError_('MISSING_BODY');
    }

    const rawBody = e.postData.contents;
    if (rawBody.length > MAX_UPLOAD_SLIP_BODY_BYTES) {
      return jsonError_('PAYLOAD_TOO_LARGE');
    }

    let body;
    try {
      body = JSON.parse(rawBody);
    } catch (_err) {
      if (rawBody.length > MAX_BODY_BYTES) {
        return jsonError_('PAYLOAD_TOO_LARGE');
      }
      return jsonError_('INVALID_JSON');
    }

    if (!body || typeof body !== 'object') {
      return jsonError_('INVALID_PAYLOAD');
    }

    const action = String(body.action || '').trim();
    // Enforce 1 MB cap for every action except uploadSlip (14 MB cap above)
    if (action !== 'uploadSlip' && rawBody.length > MAX_BODY_BYTES) {
      return jsonError_('PAYLOAD_TOO_LARGE');
    }

    const payload = body.payload && typeof body.payload === 'object' ? body.payload : {};
    const serverTime = new Date().toISOString();

    // unlockDevice and warm are the ONLY actions allowed without the secret key
    if (action === 'warm') {
      return jsonOk_({}, serverTime);
    }
    if (action === 'unlockDevice') {
      return handleUnlockDevice_(payload, serverTime);
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    ensureAllSheets_(ss);

    const authResult = authenticate_(ss, body.key);
    if (!authResult.ok) {
      return jsonError_(authResult.error);
    }

    switch (action) {
      case 'verifyKey':
        return jsonOk_({ valid: true, weakKey: authResult.weakKey }, serverTime);

      case 'registerDevice':
        return handleRegisterDevice_(payload, authResult.weakKey, serverTime);

      case 'changeDevicePin':
        return handleChangeDevicePin_(payload, serverTime);

      case 'revokeDevice':
        return handleRevokeDevice_(payload, serverTime);

      case 'ping':
        return jsonOk_({ serverTime: serverTime }, serverTime);

      case 'pull':
        return jsonOk_(handlePull_(ss, payload), serverTime);

      case 'batchUpsert': {
        const result = withScriptLock_(function () {
          return handleBatchUpsert_(ss, payload, serverTime);
        });
        return jsonOk_(result, serverTime);
      }

      case 'generateRecurring': {
        const result = withScriptLock_(function () {
          return generateRecurringUnlocked_(ss, serverTime);
        });
        return jsonOk_(result, serverTime);
      }

      case 'uploadSlip':
        return handleUploadSlip_(ss, payload, serverTime);

      case 'listSlips':
        return jsonOk_(handleListSlips_(ss, payload), serverTime);

      case 'getSlip':
        return handleGetSlip_(ss, payload, serverTime);

      case 'updateSlip':
        return handleUpdateSlip_(ss, payload, serverTime);

      case 'deleteSlip':
        return handleDeleteSlip_(ss, payload, serverTime);

      case 'importSlipsNow':
        return handleImportSlipsNow_(ss, serverTime);

      default:
        return jsonError_('UNKNOWN_ACTION');
    }
  } catch (err) {
    if (err && err.message === 'SERVER_BUSY') {
      return jsonError_('SERVER_BUSY');
    }
    return jsonError_('SERVER_ERROR');
  }
}

/* ============================================================================
 * Manual Setup & Scheduled Trigger Functions
 * ========================================================================== */

/**
 * Run once by hand to store the SHA-256 hash of your 32-char secret key
 * in Settings!apiKeyHash (also ensures default settings exist).
 *
 * Example in Apps Script editor: create a temporary one-liner or run from a
 * scratch function calling setupKey('your-32-character-random-secret-key').
 */
function setupKey(plainKey) {
  if (typeof plainKey !== 'string' || plainKey.trim().length === 0) {
    throw new Error('setupKey(plainKey) requires a non-empty secret key string.');
  }

  const hash = sha256Hex_(plainKey.trim());
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureAllSheets_(ss);

  withScriptLock_(function () {
    const sheet = ss.getSheetByName('Settings');
    const existing = readSettingsMap_(sheet);
    existing.apiKeyHash = hash;
    if (!existing.currency) existing.currency = 'INR';
    if (!existing.salaryCountsIn) existing.salaryCountsIn = 'credited-month';
    writeSettingsMap_(sheet, existing);
  });
  CacheService.getScriptCache().remove(API_KEY_HASH_CACHE_KEY);

  Logger.log('Settings!apiKeyHash saved successfully (SHA-256 length: ' + hash.length + ').');
  return { ok: true };
}

/**
 * Seeds the 18 default categories ONLY if the Categories tab has no data rows.
 * Safe no-op when Categories is already populated.
 */
function seedCategories() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureAllSheets_(ss);

  return withScriptLock_(function () {
    const sheet = ss.getSheetByName('Categories');
    if (sheet.getLastRow() > 1) {
      Logger.log('Categories already has ' + (sheet.getLastRow() - 1) + ' rows; skipping seed.');
      return { seeded: false, count: sheet.getLastRow() - 1 };
    }

    sheet
      .getRange(2, 1, SEED_CATEGORIES.length, SCHEMAS.Categories.length)
      .setValues(SEED_CATEGORIES);

    Logger.log('Seeded ' + SEED_CATEGORIES.length + ' default categories.');
    return { seeded: true, count: SEED_CATEGORIES.length };
  });
}

/**
 * Run once by hand to install (or replace) the daily 06:00 Asia/Kolkata trigger
 * for generateRecurring().
 */
function setupDailyTrigger() {
  const triggers = ScriptApp.getProjectTriggers();
  for (let i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'generateRecurring') {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }

  ScriptApp.newTrigger('generateRecurring')
    .timeBased()
    .inTimezone(TIMEZONE)
    .everyDays(1)
    .atHour(6)
    .nearMinute(0)
    .create();

  Logger.log('Daily trigger installed for generateRecurring at 06:00 ' + TIMEZONE + '.');
  return { ok: true };
}

/**
 * Daily time-trigger target (06:00 Asia/Kolkata). Also safe to run manually.
 * Creates the current month's entry for each active Recurring rule if missing.
 */
function generateRecurring() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureAllSheets_(ss);
  const serverTime = new Date().toISOString();

  return withScriptLock_(function () {
    return generateRecurringUnlocked_(ss, serverTime);
  });
}

/* ============================================================================
 * Action Handlers
 * ========================================================================== */

function handlePull_(ss, payload) {
  const props = PropertiesService.getScriptProperties();
  let dataVersion = props.getProperty(DATA_VERSION_PROP) || '';
  const verifiedAt = Number(props.getProperty(DATA_VERIFIED_AT_PROP)) || 0;
  const knownVersion =
    payload && typeof payload.knownVersion === 'string' ? payload.knownVersion : '';

  // Nothing written since the client's last full pull, and verified recently: skip all Sheet reads.
  if (
    knownVersion !== '' &&
    dataVersion !== '' &&
    knownVersion === dataVersion &&
    Date.now() - verifiedAt < DATA_VERSION_MAX_AGE_MS
  ) {
    return { unchanged: true, dataVersion: dataVersion };
  }

  // Full read: make sure a version exists, and read it BEFORE the Sheet so a concurrent write is never hidden.
  if (dataVersion === '') {
    bumpDataVersion_();
    dataVersion = props.getProperty(DATA_VERSION_PROP) || '';
  }

  const since =
    payload && typeof payload.since === 'string' && payload.since.trim() !== ''
      ? payload.since.trim()
      : '';

  const allEntries = readObjects_(ss.getSheetByName('Entries'), SCHEMAS.Entries, normalizeEntryRow_);
  const entries = since
    ? allEntries.filter(function (row) {
        const cursor = row.syncedAt || row.updatedAt;
        return cursor && compareIso_(cursor, since) > 0;
      })
    : allEntries;

  // Categories and Recurring do not have an updatedAt column, so return all rows
  const categories = readObjects_(
    ss.getSheetByName('Categories'),
    SCHEMAS.Categories,
    normalizeCategoryRow_
  );
  const recurring = readObjects_(
    ss.getSheetByName('Recurring'),
    SCHEMAS.Recurring,
    normalizeRecurringRow_
  );

  const result = {
    entries: entries,
    categories: categories,
    recurring: recurring,
    dataVersion: dataVersion,
  };

  // Speed: let one pull carry the slips too (one round trip instead of two).
  if (payload && payload.includeSlips === true) {
    const slipsSince =
      typeof payload.slipsSince === 'string' && payload.slipsSince.trim() !== ''
        ? payload.slipsSince.trim()
        : '';
    result.slips = handleListSlips_(ss, { since: slipsSince }).slips;
  }

  props.setProperty(DATA_VERIFIED_AT_PROP, String(Date.now()));
  return result;
}

function handleBatchUpsert_(ss, payload, serverTime) {
  const incomingEntries = Array.isArray(payload.entries) ? payload.entries : [];
  const incomingCategories = Array.isArray(payload.categories) ? payload.categories : [];
  const incomingRecurring = Array.isArray(payload.recurring) ? payload.recurring : [];

  const writtenEntries = upsertEntries_(ss.getSheetByName('Entries'), incomingEntries, serverTime);
  const writtenRecurring = upsertRecurring_(ss.getSheetByName('Recurring'), incomingRecurring);
  const writtenCategories = upsertCategories_(ss, incomingCategories, serverTime);

  return {
    ids: writtenEntries.concat(writtenCategories, writtenRecurring),
    entries: writtenEntries,
    categories: writtenCategories,
    recurring: writtenRecurring,
  };
}

function upsertEntries_(sheet, incomingList, serverTime) {
  if (incomingList.length === 0) return [];

  const headers = SCHEMAS.Entries;
  const existingObjs = readObjects_(sheet, headers, normalizeEntryRow_);
  const indexById = Object.create(null);

  for (let i = 0; i < existingObjs.length; i++) {
    if (existingObjs[i].id) {
      indexById[existingObjs[i].id] = i;
    }
  }

  const writtenIds = [];
  let dirty = false;

  for (let i = 0; i < incomingList.length; i++) {
    const raw = incomingList[i];
    if (!raw || typeof raw !== 'object') continue;

    const id = String(raw.id || '').trim();
    if (!id) continue;

    const incomingUpdatedAt = normalizeIso_(raw.updatedAt) || serverTime;
    const existingIdx = indexById[id];

    if (existingIdx !== undefined) {
      const current = existingObjs[existingIdx];
      // Last-write-wins: only overwrite if incoming updatedAt is strictly newer
      if (current.updatedAt && compareIso_(incomingUpdatedAt, current.updatedAt) <= 0) {
        continue;
      }

      existingObjs[existingIdx] = buildEntryObj_(
        raw,
        id,
        current.createdAt || serverTime,
        incomingUpdatedAt,
        serverTime
      );
      writtenIds.push(id);
      dirty = true;
    } else {
      const createdAt = normalizeIso_(raw.createdAt) || incomingUpdatedAt;
      indexById[id] = existingObjs.length;
      existingObjs.push(buildEntryObj_(raw, id, createdAt, incomingUpdatedAt, serverTime));
      writtenIds.push(id);
      dirty = true;
    }
  }

  if (dirty) {
    writeObjects_(sheet, headers, existingObjs, TEXT_FORMAT_COLUMNS.Entries);
  }

  return writtenIds;
}

function upsertCategories_(ss, incomingList, serverTime) {
  if (incomingList.length === 0) return [];

  const sheet = ss.getSheetByName('Categories');
  const headers = SCHEMAS.Categories;
  const existingObjs = readObjects_(sheet, headers, normalizeCategoryRow_);
  const indexByName = Object.create(null);

  for (let i = 0; i < existingObjs.length; i++) {
    if (existingObjs[i].name) {
      indexByName[existingObjs[i].name] = i;
    }
  }

  const writtenNames = [];
  const renames = Object.create(null); // lookupKey -> newName
  let dirty = false;

  for (let i = 0; i < incomingList.length; i++) {
    const raw = incomingList[i];
    if (!raw || typeof raw !== 'object') continue;

    const name = String(raw.name || '').trim().slice(0, MAX_CATEGORY_LEN);
    if (!name) continue;

    const lookupKey =
      typeof raw.prevName === 'string' && raw.prevName.trim() !== ''
        ? raw.prevName.trim().slice(0, MAX_CATEGORY_LEN)
        : name;

    const nextObj = {
      name: name,
      type: raw.type === 'income' ? 'income' : 'expense',
      icon: String(raw.icon || ''),
      color: String(raw.color || ''),
      order: toNumber_(raw.order, existingObjs.length + 1),
      archived: toBoolean_(raw.archived),
    };

    const existingIdx = indexByName[lookupKey];
    if (existingIdx !== undefined) {
      if (lookupKey !== name) {
        delete indexByName[lookupKey];
        indexByName[name] = existingIdx;
        renames[lookupKey] = name;
      }
      existingObjs[existingIdx] = nextObj;
    } else {
      if (lookupKey !== name) {
        renames[lookupKey] = name;
      }
      indexByName[name] = existingObjs.length;
      existingObjs.push(nextObj);
    }

    writtenNames.push(name);
    dirty = true;
  }

  if (dirty) {
    writeObjects_(sheet, headers, existingObjs, []);
  }

  // Cascade category renames to matching Entries (updating updatedAt) and Recurring rows
  if (Object.keys(renames).length > 0) {
    const entriesSheet = ss.getSheetByName('Entries');
    const entries = readObjects_(entriesSheet, SCHEMAS.Entries, normalizeEntryRow_);
    let entriesDirty = false;
    for (let i = 0; i < entries.length; i++) {
      const nextCat = renames[entries[i].category];
      if (nextCat) {
        entries[i].category = nextCat;
        entries[i].updatedAt = serverTime;
        entries[i].syncedAt = serverTime;
        entriesDirty = true;
      }
    }
    if (entriesDirty) {
      writeObjects_(entriesSheet, SCHEMAS.Entries, entries, TEXT_FORMAT_COLUMNS.Entries);
    }

    const recurringSheet = ss.getSheetByName('Recurring');
    const rules = readObjects_(recurringSheet, SCHEMAS.Recurring, normalizeRecurringRow_);
    let recurringDirty = false;
    for (let i = 0; i < rules.length; i++) {
      const nextCat = renames[rules[i].category];
      if (nextCat) {
        rules[i].category = nextCat;
        recurringDirty = true;
      }
    }
    if (recurringDirty) {
      writeObjects_(recurringSheet, SCHEMAS.Recurring, rules, TEXT_FORMAT_COLUMNS.Recurring);
    }
  }

  return writtenNames;
}

function upsertRecurring_(sheet, incomingList) {
  if (incomingList.length === 0) return [];

  const headers = SCHEMAS.Recurring;
  const existingObjs = readObjects_(sheet, headers, normalizeRecurringRow_);
  const indexById = Object.create(null);

  for (let i = 0; i < existingObjs.length; i++) {
    if (existingObjs[i].id) {
      indexById[existingObjs[i].id] = i;
    }
  }

  const writtenIds = [];
  let dirty = false;

  for (let i = 0; i < incomingList.length; i++) {
    const raw = incomingList[i];
    if (!raw || typeof raw !== 'object') continue;

    const id = String(raw.id || '').trim();
    if (!id) continue;

    const existingIdx = indexById[id];
    const current = existingIdx !== undefined ? existingObjs[existingIdx] : null;

    const incomingLastGen = normalizeMonth_(raw.lastGenerated);
    const existingLastGen = current ? current.lastGenerated : '';
    const lastGenerated =
      existingLastGen && (!incomingLastGen || existingLastGen > incomingLastGen)
        ? existingLastGen
        : incomingLastGen;

    const nextObj = {
      id: id,
      type: raw.type === 'income' ? 'income' : 'expense',
      category: String(raw.category || '').trim().slice(0, MAX_CATEGORY_LEN),
      item: String(raw.item || '').trim().slice(0, MAX_ITEM_LEN),
      amount: Math.abs(toNumber_(raw.amount, 0)),
      dayOfMonth: clampInt_(raw.dayOfMonth, 1, 28, 1),
      startMonth: normalizeMonth_(raw.startMonth),
      endMonth: normalizeMonth_(raw.endMonth),
      active: toBoolean_(raw.active),
      lastGenerated: lastGenerated,
    };

    if (existingIdx !== undefined) {
      existingObjs[existingIdx] = nextObj;
    } else {
      indexById[id] = existingObjs.length;
      existingObjs.push(nextObj);
    }

    writtenIds.push(id);
    dirty = true;
  }

  if (dirty) {
    writeObjects_(sheet, headers, existingObjs, TEXT_FORMAT_COLUMNS.Recurring);
  }

  return writtenIds;
}

function generateRecurringUnlocked_(ss, serverTime) {
  const now = new Date();
  const currentMonth = Utilities.formatDate(now, TIMEZONE, 'yyyy-MM');
  const currentDay = Number(Utilities.formatDate(now, TIMEZONE, 'd'));

  const recurringSheet = ss.getSheetByName('Recurring');
  const entriesSheet = ss.getSheetByName('Entries');

  const rules = readObjects_(recurringSheet, SCHEMAS.Recurring, normalizeRecurringRow_);
  if (rules.length === 0) {
    return { month: currentMonth, created: [], skipped: 0 };
  }

  const entries = readObjects_(entriesSheet, SCHEMAS.Entries, normalizeEntryRow_);
  const existingEntryIds = Object.create(null);
  for (let i = 0; i < entries.length; i++) {
    if (entries[i].id) {
      existingEntryIds[entries[i].id] = true;
    }
  }

  const createdIds = [];
  let skipped = 0;
  let entriesDirty = false;
  let recurringDirty = false;

  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i];

    if (!rule.id || !rule.active) {
      skipped++;
      continue;
    }
    if (rule.startMonth && currentMonth < rule.startMonth) {
      skipped++;
      continue;
    }
    if (rule.endMonth && currentMonth > rule.endMonth) {
      skipped++;
      continue;
    }

    const day = clampInt_(rule.dayOfMonth, 1, 28, 1);
    if (currentDay < day) {
      skipped++;
      continue;
    }

    const entryId = 'r_' + rule.id + '_' + currentMonth;

    // Respect deterministic ID even if the user soft-deleted this month's entry
    if (existingEntryIds[entryId]) {
      if (rule.lastGenerated !== currentMonth) {
        rule.lastGenerated = currentMonth;
        recurringDirty = true;
      }
      skipped++;
      continue;
    }

    const dateStr = currentMonth + '-' + (day < 10 ? '0' + day : String(day));
    entries.push({
      id: entryId,
      date: dateStr,
      type: rule.type === 'income' ? 'income' : 'expense',
      category: rule.category,
      item: rule.item,
      amount: Math.abs(toNumber_(rule.amount, 0)),
      note: '',
      recurringId: rule.id,
      createdAt: serverTime,
      updatedAt: serverTime,
      deleted: false,
      syncedAt: serverTime,
    });

    existingEntryIds[entryId] = true;
    rule.lastGenerated = currentMonth;
    createdIds.push(entryId);
    entriesDirty = true;
    recurringDirty = true;
  }

  if (entriesDirty) {
    writeObjects_(entriesSheet, SCHEMAS.Entries, entries, TEXT_FORMAT_COLUMNS.Entries);
  }
  if (recurringDirty) {
    writeObjects_(recurringSheet, SCHEMAS.Recurring, rules, TEXT_FORMAT_COLUMNS.Recurring);
  }

  return {
    month: currentMonth,
    created: createdIds,
    skipped: skipped,
  };
}

/* ============================================================================
 * Device PIN Auth Handlers (Script Properties, never stored in the Sheet)
 * ========================================================================== */

function isValidDeviceId_(id) {
  return typeof id === 'string' && id.length >= 8 && id.length <= 128 && /^[A-Za-z0-9_-]+$/.test(id);
}

function isValidHexOrB64_(val) {
  return typeof val === 'string' && val.length >= 16 && val.length <= 512;
}

function handleRegisterDevice_(payload, weakKey, serverTime) {
  const deviceId = String(payload.deviceId || '').trim();
  const verifier = String(payload.verifier || '').trim();
  const share = String(payload.share || '').trim();

  if (!isValidDeviceId_(deviceId) || !isValidHexOrB64_(verifier) || !isValidHexOrB64_(share)) {
    return jsonError_('INVALID_PAYLOAD');
  }

  withPropLock_(function () {
    const props = PropertiesService.getScriptProperties();
    const record = {
      verifier: verifier,
      share: share,
      fails: 0,
      locked: false,
      createdAt: serverTime,
      lastFailAt: 0,
    };
    props.setProperty(DEVICE_PROP_PREFIX + deviceId, JSON.stringify(record));
  });

  return jsonOk_({ deviceId: deviceId, weakKey: Boolean(weakKey) }, serverTime);
}

function handleUnlockDevice_(payload, serverTime) {
  const deviceId = String(payload.deviceId || '').trim();
  const verifier = String(payload.verifier || '').trim();

  if (!isValidDeviceId_(deviceId) || !isValidHexOrB64_(verifier)) {
    return jsonError_('DEVICE_LOCKED');
  }

  const outcome = withPropLock_(function () {
    const props = PropertiesService.getScriptProperties();
    const propKey = DEVICE_PROP_PREFIX + deviceId;
    const raw = props.getProperty(propKey);
    if (!raw) {
      return { ok: false, error: 'DEVICE_LOCKED' };
    }

    let record;
    try {
      record = JSON.parse(raw);
    } catch (_err) {
      return { ok: false, error: 'DEVICE_LOCKED' };
    }

    if (!record || typeof record !== 'object' || record.locked || !record.share || !record.verifier) {
      return { ok: false, error: 'DEVICE_LOCKED' };
    }

    const nowMs = Date.now();
    const lastFailAt = Number(record.lastFailAt || 0);
    if (lastFailAt > 0 && nowMs - lastFailAt < DEVICE_COOLDOWN_MS) {
      return {
        ok: false,
        error: 'RETRY_AFTER',
        data: { retryAfterMs: DEVICE_COOLDOWN_MS - (nowMs - lastFailAt) },
      };
    }

    if (constantTimeEquals_(verifier, String(record.verifier))) {
      record.fails = 0;
      record.lastFailAt = 0;
      props.setProperty(propKey, JSON.stringify(record));
      return { ok: true, data: { share: String(record.share) } };
    }

    const nextFails = Number(record.fails || 0) + 1;
    record.fails = nextFails;
    record.lastFailAt = nowMs;

    if (nextFails >= DEVICE_MAX_FAILS) {
      record.locked = true;
      delete record.share;
      props.setProperty(propKey, JSON.stringify(record));
      return { ok: false, error: 'DEVICE_LOCKED' };
    }

    props.setProperty(propKey, JSON.stringify(record));
    return {
      ok: false,
      error: 'WRONG_PIN',
      data: { attemptsLeft: DEVICE_MAX_FAILS - nextFails },
    };
  });

  if (!outcome.ok) {
    return jsonError_(outcome.error, outcome.data);
  }
  return jsonOk_(outcome.data, serverTime);
}

function handleChangeDevicePin_(payload, serverTime) {
  const deviceId = String(payload.deviceId || '').trim();
  const verifier = String(payload.verifier || '').trim();
  const share = String(payload.share || '').trim();

  if (!isValidDeviceId_(deviceId) || !isValidHexOrB64_(verifier) || !isValidHexOrB64_(share)) {
    return jsonError_('INVALID_PAYLOAD');
  }

  withPropLock_(function () {
    const props = PropertiesService.getScriptProperties();
    const propKey = DEVICE_PROP_PREFIX + deviceId;
    let createdAt = serverTime;
    const raw = props.getProperty(propKey);
    if (raw) {
      try {
        const existing = JSON.parse(raw);
        if (existing && existing.createdAt) createdAt = existing.createdAt;
      } catch (_err) {
        // Ignore corrupt prior record
      }
    }
    const record = {
      verifier: verifier,
      share: share,
      fails: 0,
      locked: false,
      createdAt: createdAt,
      lastFailAt: 0,
    };
    props.setProperty(propKey, JSON.stringify(record));
  });

  return jsonOk_({ deviceId: deviceId }, serverTime);
}

function handleRevokeDevice_(payload, serverTime) {
  const deviceId = String(payload.deviceId || '').trim();
  if (!isValidDeviceId_(deviceId)) {
    return jsonOk_({ deviceId: '' }, serverTime);
  }

  withPropLock_(function () {
    const props = PropertiesService.getScriptProperties();
    props.deleteProperty(DEVICE_PROP_PREFIX + deviceId);
  });

  return jsonOk_({ deviceId: deviceId }, serverTime);
}

/* ============================================================================
 * Auth & Brute-Force Protection (Script Properties + LockService)
 * ========================================================================== */

function authenticate_(ss, key) {
  const expectedHash = getApiKeyHash_(ss);

  if (!expectedHash) {
    return { ok: false, error: 'NOT_CONFIGURED' };
  }

  const providedKey = typeof key === 'string' ? key.trim() : '';
  const providedHash = providedKey ? sha256Hex_(providedKey) : '';
  const keyMatches = Boolean(providedHash) && constantTimeEquals_(providedHash, expectedHash);

  return withPropLock_(function () {
    const props = PropertiesService.getScriptProperties();
    const nowMs = Date.now();
    let fails = Number(props.getProperty(AUTH_FAILS_PROP) || 0);
    let windowStart = Number(props.getProperty(AUTH_WINDOW_START_PROP) || 0);
    const windowActive = windowStart > 0 && nowMs - windowStart < AUTH_WINDOW_MS;

    // More than 10 failures in 15 min -> reject every keyed action with RATE_LIMITED
    // for the full 15 min window, even with the right key.
    if (fails > MAX_AUTH_FAILURES && windowActive) {
      return { ok: false, error: 'RATE_LIMITED' };
    }

    // If window expired, reset counter before evaluating this attempt
    if (!windowActive && (fails > 0 || windowStart > 0)) {
      fails = 0;
      windowStart = 0;
    }

    if (!keyMatches) {
      const nextFails = fails + 1;
      const nextWindowStart = nextFails > MAX_AUTH_FAILURES ? nowMs : (windowStart || nowMs);
      props.setProperty(AUTH_FAILS_PROP, String(nextFails));
      props.setProperty(AUTH_WINDOW_START_PROP, String(nextWindowStart));
      if (nextFails > MAX_AUTH_FAILURES) {
        return { ok: false, error: 'RATE_LIMITED' };
      }
      return { ok: false, error: 'UNAUTHORIZED' };
    }

    // Correct key outside an active lockout: clear expired window counters
    if (fails === 0 && windowStart === 0) {
      props.deleteProperty(AUTH_FAILS_PROP);
      props.deleteProperty(AUTH_WINDOW_START_PROP);
    }

    return {
      ok: true,
      weakKey: providedKey.length < MIN_STRONG_KEY_LEN,
    };
  });
}

function sha256Hex_(input) {
  const bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(input),
    Utilities.Charset.UTF_8
  );
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i] < 0 ? bytes[i] + 256 : bytes[i];
    hex += (b < 16 ? '0' : '') + b.toString(16);
  }
  return hex;
}

function constantTimeEquals_(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/* ============================================================================
 * Sheet Read / Write Helpers (Whole-Range Only)
 * ========================================================================== */

const SCHEMA_OK_CACHE_KEY = 'schemaOk:v7';

// Data version: bumped on every write; lets pull answer "unchanged" without reading the Sheet.
const DATA_VERSION_PROP = 'dataVersion';
const DATA_VERIFIED_AT_PROP = 'dataVerifiedAt';
const DATA_VERSION_MAX_AGE_MS = 10 * 60 * 1000; // force a real Sheet read at least every 10 minutes

const SCHEMA_OK_CACHE_SECONDS = 3600;
const API_KEY_HASH_CACHE_KEY = 'apiKeyHash';
const API_KEY_HASH_CACHE_SECONDS = 600;

function ensureAllSheets_(ss) {
  // Speed: once every tab/header has been verified, skip the ~10 Sheets reads
  // for the next hour (a cache miss simply re-runs the full check).
  const cache = CacheService.getScriptCache();
  if (cache.get(SCHEMA_OK_CACHE_KEY)) return;
  const names = Object.keys(SCHEMAS);
  for (let i = 0; i < names.length; i++) {
    ensureSheet_(ss, names[i]);
  }
  cache.put(SCHEMA_OK_CACHE_KEY, '1', SCHEMA_OK_CACHE_SECONDS);
}

function getApiKeyHash_(ss) {
  const cache = CacheService.getScriptCache();
  const hit = cache.get(API_KEY_HASH_CACHE_KEY);
  if (hit) return hit;
  const settings = readSettingsMap_(ss.getSheetByName('Settings'));
  const hash = String(settings.apiKeyHash || '').trim().toLowerCase();
  if (hash) cache.put(API_KEY_HASH_CACHE_KEY, hash, API_KEY_HASH_CACHE_SECONDS);
  return hash;
}

function ensureSheet_(ss, name) {
  const headers = SCHEMAS[name];
  let sheet = ss.getSheetByName(name);

  if (!sheet) {
    sheet = ss.insertSheet(name);
  }

  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);

    const textCols = TEXT_FORMAT_COLUMNS[name] || [];
    for (let i = 0; i < textCols.length; i++) {
      const colIdx = headers.indexOf(textCols[i]);
      if (colIdx !== -1) {
        sheet.getRange(2, colIdx + 1, Math.max(sheet.getMaxRows() - 1, 1), 1).setNumberFormat('@');
      }
    }
  } else {
    // Ensure any newly added trailing schema columns (e.g. Entries.syncedAt in L1) exist
    const headerRow = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
    const textCols = TEXT_FORMAT_COLUMNS[name] || [];
    for (let i = 0; i < headers.length; i++) {
      if (String(headerRow[i] || '').trim() === '') {
        sheet.getRange(1, i + 1).setValue(headers[i]);
        if (textCols.indexOf(headers[i]) !== -1) {
          sheet
            .getRange(2, i + 1, Math.max(sheet.getMaxRows() - 1, 1), 1)
            .setNumberFormat('@');
        }
      }
    }
  }

  return sheet;
}

function readObjects_(sheet, headers, normalizer) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];

  const values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
  const result = [];

  for (let r = 0; r < values.length; r++) {
    const row = values[r];
    if (isBlankRow_(row)) continue;

    const obj = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = row[c];
    }
    result.push(normalizer ? normalizer(obj) : obj);
  }

  return result;
}

function writeObjects_(sheet, headers, objects, textColumnNames) {
  const numCols = headers.length;
  const numRows = objects.length;

  if (numRows === 0) {
    const lastRow = sheet.getLastRow();
    if (lastRow > 1) {
      sheet.getRange(2, 1, lastRow - 1, numCols).clearContent();
    }
    return;
  }

  // Set plain-text format ('@') BEFORE setValues so Sheets never parses dates/months
  if (textColumnNames && textColumnNames.length > 0) {
    for (let i = 0; i < textColumnNames.length; i++) {
      const colIdx = headers.indexOf(textColumnNames[i]);
      if (colIdx !== -1) {
        sheet.getRange(2, colIdx + 1, numRows, 1).setNumberFormat('@');
      }
    }
  }

  const matrix = new Array(numRows);
  for (let r = 0; r < numRows; r++) {
    const obj = objects[r];
    const row = new Array(numCols);
    for (let c = 0; c < numCols; c++) {
      const val = obj[headers[c]];
      row[c] = val === undefined || val === null ? '' : val;
    }
    matrix[r] = row;
  }

  sheet.getRange(2, 1, numRows, numCols).setValues(matrix);

  // Clear any trailing stale rows if the dataset shrank
  const existingLastRow = sheet.getLastRow();
  const newLastRow = numRows + 1;
  if (existingLastRow > newLastRow) {
    sheet.getRange(newLastRow + 1, 1, existingLastRow - newLastRow, numCols).clearContent();
  }
}

function readSettingsMap_(sheet) {
  const map = Object.create(null);
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return map;

  const values = sheet.getRange(2, 1, lastRow - 1, 2).getValues();
  for (let i = 0; i < values.length; i++) {
    const k = String(values[i][0] || '').trim();
    if (k) {
      map[k] = values[i][1] === undefined || values[i][1] === null ? '' : String(values[i][1]);
    }
  }
  return map;
}

function writeSettingsMap_(sheet, map) {
  const keys = Object.keys(map);
  if (keys.length === 0) return;

  const rows = keys.map(function (k) {
    return [k, map[k]];
  });

  sheet.getRange(2, 1, rows.length, 2).setNumberFormat('@');
  sheet.getRange(2, 1, rows.length, 2).setValues(rows);

  const existingLastRow = sheet.getLastRow();
  const newLastRow = rows.length + 1;
  if (existingLastRow > newLastRow) {
    sheet.getRange(newLastRow + 1, 1, existingLastRow - newLastRow, 2).clearContent();
  }
}

/* ============================================================================
 * Row Normalization & Utility Helpers
 * ========================================================================== */

function buildEntryObj_(raw, id, createdAt, updatedAt, syncedAt) {
  return {
    id: id,
    date: normalizeDate_(raw.date),
    type: raw.type === 'income' ? 'income' : 'expense',
    category: String(raw.category || '').trim().slice(0, MAX_CATEGORY_LEN),
    item: String(raw.item || '').trim().slice(0, MAX_ITEM_LEN),
    amount: Math.abs(toNumber_(raw.amount, 0)),
    note: String(raw.note || '').slice(0, MAX_NOTE_LEN),
    recurringId: String(raw.recurringId || '').trim(),
    createdAt: createdAt,
    updatedAt: updatedAt,
    deleted: toBoolean_(raw.deleted),
    syncedAt: syncedAt || '',
  };
}

function normalizeEntryRow_(row) {
  return {
    id: String(row.id || '').trim(),
    date: normalizeDate_(row.date),
    type: String(row.type || '').trim() === 'income' ? 'income' : 'expense',
    category: String(row.category || '').trim(),
    item: String(row.item || '').trim(),
    amount: Math.abs(toNumber_(row.amount, 0)),
    note: row.note === undefined || row.note === null ? '' : String(row.note),
    recurringId: String(row.recurringId || '').trim(),
    createdAt: normalizeIso_(row.createdAt),
    updatedAt: normalizeIso_(row.updatedAt),
    deleted: toBoolean_(row.deleted),
    syncedAt: normalizeIso_(row.syncedAt),
  };
}

function normalizeCategoryRow_(row) {
  return {
    name: String(row.name || '').trim(),
    type: String(row.type || '').trim() === 'income' ? 'income' : 'expense',
    icon: String(row.icon || ''),
    color: String(row.color || ''),
    order: toNumber_(row.order, 0),
    archived: toBoolean_(row.archived),
  };
}

function normalizeRecurringRow_(row) {
  return {
    id: String(row.id || '').trim(),
    type: String(row.type || '').trim() === 'income' ? 'income' : 'expense',
    category: String(row.category || '').trim(),
    item: String(row.item || '').trim(),
    amount: Math.abs(toNumber_(row.amount, 0)),
    dayOfMonth: clampInt_(row.dayOfMonth, 1, 28, 1),
    startMonth: normalizeMonth_(row.startMonth),
    endMonth: normalizeMonth_(row.endMonth),
    active: toBoolean_(row.active),
    lastGenerated: normalizeMonth_(row.lastGenerated),
  };
}

function normalizeDate_(val) {
  if (!val) return '';
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, TIMEZONE, 'yyyy-MM-dd');
  }
  const str = String(val).trim();
  const match = str.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : str;
}

function normalizeMonth_(val) {
  if (!val) return '';
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, TIMEZONE, 'yyyy-MM');
  }
  const str = String(val).trim();
  const match = str.match(/^(\d{4}-\d{2})/);
  return match ? match[1] : str;
}

function normalizeIso_(val) {
  if (!val) return '';
  if (val instanceof Date && !isNaN(val.getTime())) {
    return val.toISOString();
  }
  return String(val).trim();
}

function compareIso_(a, b) {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (!isNaN(ta) && !isNaN(tb)) {
    return ta - tb;
  }
  if (a === b) return 0;
  return a > b ? 1 : -1;
}

function toBoolean_(val) {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  const str = String(val || '').trim().toUpperCase();
  return str === 'TRUE' || str === '1' || str === 'YES';
}

function toNumber_(val, fallback) {
  const n = Number(val);
  return isFinite(n) ? n : fallback;
}

function clampInt_(val, min, max, fallback) {
  const n = Math.floor(Number(val));
  if (!isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function isBlankRow_(row) {
  for (let i = 0; i < row.length; i++) {
    if (row[i] !== '' && row[i] !== null && row[i] !== undefined) {
      return false;
    }
  }
  return true;
}

function bumpDataVersion_() {
  try {
    PropertiesService.getScriptProperties().setProperty(
      DATA_VERSION_PROP,
      String(Date.now()) + '-' + Math.floor(Math.random() * 1e6)
    );
  } catch (err) {
    // Never fail a write because the version could not be bumped.
  }
}

function withPropLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_TIMEOUT_MS)) {
    throw new Error('SERVER_BUSY');
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function withScriptLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_TIMEOUT_MS)) {
    throw new Error('SERVER_BUSY');
  }
  try {
    const result = fn();
    SpreadsheetApp.flush();
    bumpDataVersion_();
    return result;
  } finally {
    lock.releaseLock();
  }
}

/* ============================================================================
 * Salary Slips (Drive + Slips Tab + Gmail Auto-Import)
 * ========================================================================== */

const SLIP_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const SLIP_SHA256_RE = /^[a-f0-9]{64}$/;
const SLIP_MONTH_NAMES = [
  ['january', 'jan'],
  ['february', 'feb'],
  ['march', 'mar'],
  ['april', 'apr'],
  ['may', 'may'],
  ['june', 'jun'],
  ['july', 'jul'],
  ['august', 'aug'],
  ['september', 'sep', 'sept'],
  ['october', 'oct'],
  ['november', 'nov'],
  ['december', 'dec'],
];

function isPdfBytes_(bytes) {
  if (!bytes || bytes.length < 5) return false;
  // %PDF- -> 0x25, 0x50, 0x44, 0x46, 0x2D
  return (
    bytes[0] === 37 &&
    bytes[1] === 80 &&
    bytes[2] === 68 &&
    bytes[3] === 70 &&
    bytes[4] === 45
  );
}

function sha256HexBytes_(bytes) {
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes);
  let hex = '';
  for (let i = 0; i < digest.length; i++) {
    const b = digest[i] < 0 ? digest[i] + 256 : digest[i];
    hex += (b < 16 ? '0' : '') + b.toString(16);
  }
  return hex;
}

function sanitiseDriveFileName_(name) {
  const cleaned = String(name || 'slip.pdf')
    .replace(/[/\\:*?"<>|\r\n]+/g, '_')
    .trim()
    .slice(0, MAX_FILENAME_LEN);
  return cleaned || 'slip.pdf';
}

function normalizeSlipRow_(row) {
  return {
    id: String(row.id || '').trim(),
    month: normalizeMonth_(row.month),
    fileName: String(row.fileName || '').trim(),
    driveFileId: String(row.driveFileId || '').trim(),
    size: Math.max(0, Math.floor(toNumber_(row.size, 0))),
    sha256: String(row.sha256 || '').trim().toLowerCase(),
    source:
      row.source === 'share' || row.source === 'email' ? String(row.source) : 'manual',
    receivedAt: normalizeIso_(row.receivedAt),
    updatedAt: normalizeIso_(row.updatedAt),
    deleted: toBoolean_(row.deleted),
    syncedAt: normalizeIso_(row.syncedAt),
    entryId: String(row.entryId || '').trim(),
  };
}

function getOrCreateSlipsFolder_() {
  const props = PropertiesService.getScriptProperties();
  const savedId = String(props.getProperty(SLIPS_FOLDER_ID_PROP) || '').trim();
  if (savedId) {
    try {
      const existing = DriveApp.getFolderById(savedId);
      if (existing && !existing.isTrashed()) {
        return existing;
      }
    } catch (_err) {
      // Folder missing or trashed; create a new private folder below
    }
  }

  // Never set sharing; stays private in user's Drive
  const folder = DriveApp.createFolder(SLIPS_FOLDER_NAME);
  props.setProperty(SLIPS_FOLDER_ID_PROP, folder.getId());
  return folder;
}

function handleUploadSlip_(ss, payload, serverTime) {
  const id = String(payload.id || '').trim();
  const month = String(payload.month || '').trim();
  const fileName = String(payload.fileName || '').trim().slice(0, MAX_FILENAME_LEN);
  const size = Math.floor(Number(payload.size));
  const sha256 = String(payload.sha256 || '').trim().toLowerCase();
  const source =
    payload.source === 'share' || payload.source === 'email'
      ? String(payload.source)
      : 'manual';
  const receivedAt = normalizeIso_(payload.receivedAt) || serverTime;
  const dataBase64 = typeof payload.dataBase64 === 'string' ? payload.dataBase64.trim() : '';

  if (
    !id ||
    id.length > 128 ||
    !SLIP_MONTH_RE.test(month) ||
    !fileName ||
    !isFinite(size) ||
    size <= 0 ||
    size > MAX_SLIP_BYTES ||
    !SLIP_SHA256_RE.test(sha256) ||
    !dataBase64
  ) {
    return jsonError_('INVALID_PAYLOAD');
  }

  let bytes;
  try {
    bytes = Utilities.base64Decode(dataBase64);
  } catch (_err) {
    return jsonError_('INVALID_PDF');
  }

  if (!bytes || bytes.length !== size || !isPdfBytes_(bytes)) {
    return jsonError_('INVALID_PDF');
  }

  const computedHash = sha256HexBytes_(bytes);
  if (!constantTimeEquals_(computedHash, sha256)) {
    return jsonError_('HASH_MISMATCH');
  }

  const row = withScriptLock_(function () {
    const sheet = ensureSheet_(ss, 'Slips');
    const existingList = readObjects_(sheet, SCHEMAS.Slips, normalizeSlipRow_);

    // Idempotent by id: retry returns existing row without duplicating Drive file
    for (let i = 0; i < existingList.length; i++) {
      if (existingList[i].id === id) {
        return existingList[i];
      }
    }

    const folder = getOrCreateSlipsFolder_();
    const driveName = month + ' - ' + sanitiseDriveFileName_(fileName);
    const blob = Utilities.newBlob(bytes, 'application/pdf', driveName);
    const driveFile = folder.createFile(blob);

    const newRow = {
      id: id,
      month: month,
      fileName: fileName,
      driveFileId: driveFile.getId(),
      size: size,
      sha256: sha256,
      source: source,
      receivedAt: receivedAt,
      updatedAt: serverTime,
      deleted: false,
      syncedAt: serverTime,
      entryId: '',
    };

    existingList.push(newRow);
    writeObjects_(sheet, SCHEMAS.Slips, existingList, TEXT_FORMAT_COLUMNS.Slips);
    return newRow;
  });

  return jsonOk_({ slip: row }, serverTime);
}

function handleListSlips_(ss, payload) {
  const since =
    payload && typeof payload.since === 'string' && payload.since.trim() !== ''
      ? payload.since.trim()
      : '';

  const sheet = ensureSheet_(ss, 'Slips');
  const allSlips = readObjects_(sheet, SCHEMAS.Slips, normalizeSlipRow_);
  const slips = since
    ? allSlips.filter(function (row) {
        const cursor = row.syncedAt || row.updatedAt;
        return cursor && compareIso_(cursor, since) > 0;
      })
    : allSlips;

  return { slips: slips };
}

function handleGetSlip_(ss, payload, serverTime) {
  const id = String(payload.id || '').trim();
  if (!id) return jsonError_('INVALID_PAYLOAD');

  const sheet = ensureSheet_(ss, 'Slips');
  const allSlips = readObjects_(sheet, SCHEMAS.Slips, normalizeSlipRow_);
  let match = null;
  for (let i = 0; i < allSlips.length; i++) {
    if (allSlips[i].id === id && !allSlips[i].deleted) {
      match = allSlips[i];
      break;
    }
  }

  if (!match || !match.driveFileId) {
    return jsonError_('NOT_FOUND');
  }

  let bytes;
  try {
    const file = DriveApp.getFileById(match.driveFileId);
    if (!file || file.isTrashed()) {
      return jsonError_('NOT_FOUND');
    }
    bytes = file.getBlob().getBytes();
  } catch (_err) {
    return jsonError_('NOT_FOUND');
  }

  return jsonOk_(
    {
      dataBase64: Utilities.base64Encode(bytes),
      sha256: match.sha256,
      size: match.size,
      fileName: match.fileName,
    },
    serverTime
  );
}

function handleUpdateSlip_(ss, payload, serverTime) {
  const id = String(payload.id || '').trim();
  const hasMonth = typeof payload.month === 'string' && payload.month.trim().length > 0;
  const month = hasMonth ? payload.month.trim() : '';
  const hasEntryId = typeof payload.entryId === 'string';
  const entryId = hasEntryId ? payload.entryId.trim().slice(0, 100) : '';

  if (!id || (!hasMonth && !hasEntryId)) {
    return jsonError_('INVALID_PAYLOAD');
  }
  if (hasMonth && !SLIP_MONTH_RE.test(month)) {
    return jsonError_('INVALID_PAYLOAD');
  }

  const updated = withScriptLock_(function () {
    const sheet = ensureSheet_(ss, 'Slips');
    const allSlips = readObjects_(sheet, SCHEMAS.Slips, normalizeSlipRow_);
    let found = null;
    for (let i = 0; i < allSlips.length; i++) {
      if (allSlips[i].id === id && !allSlips[i].deleted) {
        if (hasMonth) {
          allSlips[i].month = month;
        }
        if (hasEntryId) {
          allSlips[i].entryId = entryId;
        }
        allSlips[i].updatedAt = serverTime;
        allSlips[i].syncedAt = serverTime;
        found = allSlips[i];
        break;
      }
    }
    if (found) {
      writeObjects_(sheet, SCHEMAS.Slips, allSlips, TEXT_FORMAT_COLUMNS.Slips);
    }
    return found;
  });

  if (!updated) {
    return jsonError_('NOT_FOUND');
  }
  return jsonOk_({ slip: updated }, serverTime);
}

function handleDeleteSlip_(ss, payload, serverTime) {
  const id = String(payload.id || '').trim();
  if (!id) return jsonError_('INVALID_PAYLOAD');

  const deletedRow = withScriptLock_(function () {
    const sheet = ensureSheet_(ss, 'Slips');
    const allSlips = readObjects_(sheet, SCHEMAS.Slips, normalizeSlipRow_);
    let found = null;
    for (let i = 0; i < allSlips.length; i++) {
      if (allSlips[i].id === id) {
        if (allSlips[i].driveFileId) {
          try {
            const file = DriveApp.getFileById(allSlips[i].driveFileId);
            if (file && !file.isTrashed()) {
              file.setTrashed(true);
            }
          } catch (_err) {
            // Ignore already-trashed or missing Drive file
          }
        }
        allSlips[i].deleted = true;
        allSlips[i].updatedAt = serverTime;
        allSlips[i].syncedAt = serverTime;
        found = allSlips[i];
        break;
      }
    }
    if (found) {
      writeObjects_(sheet, SCHEMAS.Slips, allSlips, TEXT_FORMAT_COLUMNS.Slips);
    }
    return found;
  });

  if (!deletedRow) {
    return jsonError_('NOT_FOUND');
  }
  return jsonOk_({ id: id }, serverTime);
}

function handleImportSlipsNow_(ss, serverTime) {
  const allowed = withPropLock_(function () {
    const props = PropertiesService.getScriptProperties();
    const nowMs = Date.now();
    const lastMs = Number(props.getProperty(SLIP_LAST_IMPORT_PROP) || 0);
    if (lastMs > 0 && nowMs - lastMs < SLIP_IMPORT_COOLDOWN_MS) {
      return false;
    }
    props.setProperty(SLIP_LAST_IMPORT_PROP, String(nowMs));
    return true;
  });

  if (!allowed) {
    return jsonError_('RATE_LIMITED');
  }

  const result = importSlipsFromGmail_(ss);
  return jsonOk_(result, serverTime);
}

/**
 * Month detection order (Prompt 22 Addendum — RazorpayX payroll emails):
 * 1. File name: first match of (\d{2})[-_.](\d{2})[-_.](\d{2,4}) as dd-mm-yy(yy)
 *    (month 01-12, year 2000-2100).
 * 2. Subject: month name (Jan-Dec, full or 3-letter) with optional year; if no year,
 *    use email's IST year (or previous year if that month would be in the future).
 * 3. Fallback: previous calendar month of the email's received date in IST.
 * Never reads the email body.
 */
function detectSlipMonth_(fileName, subject, receivedDate) {
  const nameStr = String(fileName || '');
  const fnMatch = nameStr.match(/(\d{2})[-_.](\d{2})[-_.](\d{2,4})/);
  if (fnMatch) {
    const mm = parseInt(fnMatch[2], 10);
    let yyyy = parseInt(fnMatch[3], 10);
    if (fnMatch[3].length === 2) {
      yyyy = 2000 + yyyy;
    }
    if (mm >= 1 && mm <= 12 && yyyy >= 2000 && yyyy <= 2100) {
      return String(yyyy) + '-' + (mm < 10 ? '0' : '') + String(mm);
    }
  }

  // Compute email's received year & month in IST
  const dt = receivedDate && typeof receivedDate.getTime === 'function' && !isNaN(receivedDate.getTime())
    ? receivedDate
    : new Date();
  const istYm = Utilities.formatDate(dt, TIMEZONE, 'yyyy-MM');
  const istYear = parseInt(istYm.slice(0, 4), 10);
  const istMonth = parseInt(istYm.slice(5, 7), 10);

  const subjStr = String(subject || '').toLowerCase();
  for (let mIdx = 0; mIdx < SLIP_MONTH_NAMES.length; mIdx++) {
    const names = SLIP_MONTH_NAMES[mIdx];
    const pattern = new RegExp('\\b(?:' + names.join('|') + ')\\b(?:[\\s\\-_,]+(\\d{4}))?', 'i');
    const m = subjStr.match(pattern);
    if (m) {
      const detectedMonth = mIdx + 1;
      let detectedYear = m[1] ? parseInt(m[1], 10) : istYear;
      if (!m[1] && detectedMonth > istMonth) {
        detectedYear = istYear - 1;
      }
      if (detectedYear >= 2000 && detectedYear <= 2100) {
        return (
          String(detectedYear) +
          '-' +
          (detectedMonth < 10 ? '0' : '') +
          String(detectedMonth)
        );
      }
    }
  }

  // Fallback: previous calendar month in IST
  let prevYear = istYear;
  let prevMonth = istMonth - 1;
  if (prevMonth < 1) {
    prevMonth = 12;
    prevYear = istYear - 1;
  }
  return String(prevYear) + '-' + (prevMonth < 10 ? '0' : '') + String(prevMonth);
}

/**
 * Daily trigger target (~7 AM IST) & manual importSlipsNow handler.
 * Reads ONLY attachments, message date, and subject (never body).
 * Never modifies, labels, archives, or deletes any email.
 */
function importSlipsFromGmail_(optSs) {
  const props = PropertiesService.getScriptProperties();
  const savedQuery = String(props.getProperty(SLIP_EMAIL_QUERY_PROP) || '').trim();
  if (!savedQuery) {
    return { imported: 0, skipped: 0 };
  }

  const fullQuery = 'newer_than:45d has:attachment filename:pdf ' + savedQuery;
  const threads = GmailApp.search(fullQuery, 0, 50);
  if (!threads || threads.length === 0) {
    return { imported: 0, skipped: 0 };
  }

  // Time-driven triggers pass an event object as the first argument; only trust a real Spreadsheet.
  const ss =
    optSs && typeof optSs.getSheetByName === 'function'
      ? optSs
      : SpreadsheetApp.getActiveSpreadsheet();
  ensureAllSheets_(ss);

  return withScriptLock_(function () {
    let seenIds = [];
    try {
      const rawSeen = props.getProperty(SLIP_SEEN_MSG_IDS_PROP);
      if (rawSeen) {
        const parsed = JSON.parse(rawSeen);
        if (Array.isArray(parsed)) seenIds = parsed;
      }
    } catch (_err) {
      seenIds = [];
    }
    const seenSet = Object.create(null);
    for (let i = 0; i < seenIds.length; i++) {
      seenSet[String(seenIds[i])] = true;
    }

    const sheet = ensureSheet_(ss, 'Slips');
    const existingSlips = readObjects_(sheet, SCHEMAS.Slips, normalizeSlipRow_);
    const activeHashes = Object.create(null);
    for (let i = 0; i < existingSlips.length; i++) {
      if (!existingSlips[i].deleted && existingSlips[i].sha256) {
        activeHashes[existingSlips[i].sha256] = true;
      }
    }

    let imported = 0;
    let skipped = 0;
    let dirty = false;
    let seenDirty = false;
    const importedMonths = [];
    const serverTime = new Date().toISOString();
    let folder = null;

    for (let t = 0; t < threads.length; t++) {
      const messages = threads[t].getMessages();
      for (let m = 0; m < messages.length; m++) {
        const msg = messages[m];
        const msgId = String(msg.getId() || '');
        if (!msgId || seenSet[msgId]) {
          continue;
        }

        const subject = String(msg.getSubject() || '');
        const msgDate = msg.getDate();
        const receivedIso =
          msgDate instanceof Date && !isNaN(msgDate.getTime())
            ? msgDate.toISOString()
            : serverTime;
        const attachments = msg.getAttachments({ includeInlineImages: false });

        for (let a = 0; a < attachments.length; a++) {
          const att = attachments[a];
          const origName = String(att.getName() || '').trim().slice(0, MAX_FILENAME_LEN);
          const contentType = String(att.getContentType() || '').toLowerCase();
          const isPdfMimeOrExt =
            contentType.indexOf('application/pdf') !== -1 ||
            origName.toLowerCase().slice(-4) === '.pdf';
          if (!isPdfMimeOrExt) {
            skipped++;
            continue;
          }

          const bytes = att.getBytes();
          if (!bytes || bytes.length === 0 || bytes.length > MAX_SLIP_BYTES || !isPdfBytes_(bytes)) {
            skipped++;
            continue;
          }

          const hash = sha256HexBytes_(bytes);
          if (activeHashes[hash]) {
            skipped++;
            continue;
          }

          const month = detectSlipMonth_(origName, subject, msgDate);
          if (!folder) {
            folder = getOrCreateSlipsFolder_();
          }
          const driveName = month + ' - ' + sanitiseDriveFileName_(origName);
          const blob = Utilities.newBlob(bytes, 'application/pdf', driveName);
          const driveFile = folder.createFile(blob);

          const slipId =
            'slip_' +
            Date.now().toString(36) +
            '_' +
            Math.floor(Math.random() * 1e6).toString(36);

          existingSlips.push({
            id: slipId,
            month: month,
            fileName: origName || 'salary-slip.pdf',
            driveFileId: driveFile.getId(),
            size: bytes.length,
            sha256: hash,
            source: 'email',
            receivedAt: receivedIso,
            updatedAt: serverTime,
            deleted: false,
            syncedAt: serverTime,
            entryId: '',
          });
          activeHashes[hash] = true;
          importedMonths.push(month);
          imported++;
          dirty = true;
        }

        seenSet[msgId] = true;
        seenIds.push(msgId);
        seenDirty = true;
      }
    }

    if (dirty) {
      writeObjects_(sheet, SCHEMAS.Slips, existingSlips, TEXT_FORMAT_COLUMNS.Slips);
    }
    if (seenDirty) {
      if (seenIds.length > SLIP_SEEN_MAX) {
        seenIds = seenIds.slice(seenIds.length - SLIP_SEEN_MAX);
      }
      props.setProperty(SLIP_SEEN_MSG_IDS_PROP, JSON.stringify(seenIds));
    }

    if (importedMonths.length > 0) {
      sendSlipImportNotification_(props, importedMonths);
    }

    return { imported: imported, skipped: skipped };
  });
}

function formatSlipMonthLabel_(ym) {
  const parts = String(ym || '').split('-');
  const year = parts[0] || '';
  const mIdx = parseInt(parts[1], 10) - 1;
  const fullNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];
  const name = mIdx >= 0 && mIdx < 12 ? fullNames[mIdx] : ym;
  return year ? name + ' ' + year : name;
}

/**
 * Sends a single plain-text email ping to the script owner when Gmail import saves new slips.
 * Never includes amounts, file names, attachments, or email contents; never throws.
 */
function sendSlipImportNotification_(props, importedMonths) {
  try {
    const notifySetting = String(props.getProperty(SLIP_NOTIFY_PROP) || 'on')
      .trim()
      .toLowerCase();
    if (notifySetting === 'off') {
      return;
    }

    const recipient = String(Session.getEffectiveUser().getEmail() || '').trim();
    if (!recipient) {
      return;
    }

    const labels = [];
    for (let i = 0; i < importedMonths.length; i++) {
      labels.push(formatSlipMonthLabel_(importedMonths[i]));
    }

    const subject =
      labels.length === 1
        ? 'Paisa: ' + labels[0] + ' payslip saved'
        : 'Paisa: ' + String(labels.length) + ' new payslips saved';

    const body =
      labels.length === 1
        ? 'New payslip saved for ' + labels[0] + '.\n\nOpen Paisa: ' + PAISA_APP_URL
        : 'New payslips saved for: ' + labels.join(', ') + '.\n\nOpen Paisa: ' + PAISA_APP_URL;

    MailApp.sendEmail(recipient, subject, body);
  } catch (_err) {
    // A failed notification email must never fail the import
  }
}

/**
 * Daily trigger target (no arguments, public so triggers can run it).
 */
function runSlipEmailImport() {
  return importSlipsFromGmail_();
}

/**
 * Run once by hand in Apps Script editor to save the Gmail search query
 * (defaults to RazorpayX payroll query if omitted), optional notify setting ('on'|'off'),
 * and install the daily ~7 AM IST trigger.
 */
function setupSlipEmail(query, notify) {
  const props = PropertiesService.getScriptProperties();
  const q =
    typeof query === 'string' && query.trim().length > 0
      ? query.trim()
      : DEFAULT_SLIP_EMAIL_QUERY;
  props.setProperty(SLIP_EMAIL_QUERY_PROP, q);

  if (notify !== undefined) {
    const isOff =
      notify === false ||
      (typeof notify === 'string' && notify.trim().toLowerCase() === 'off');
    props.setProperty(SLIP_NOTIFY_PROP, isOff ? 'off' : 'on');
  } else if (!props.getProperty(SLIP_NOTIFY_PROP)) {
    props.setProperty(SLIP_NOTIFY_PROP, 'on');
  }

  removeSlipEmailTrigger();

  ScriptApp.newTrigger('runSlipEmailImport')
    .timeBased()
    .inTimezone(TIMEZONE)
    .everyDays(1)
    .atHour(7)
    .nearMinute(0)
    .create();

  Logger.log('Slip email query saved and daily 07:00 IST trigger installed.');
  return { ok: true, query: q };
}

/**
 * Removes the daily Gmail slip import trigger.
 */
function removeSlipEmailTrigger() {
  const triggers = ScriptApp.getProjectTriggers();
  for (let i = 0; i < triggers.length; i++) {
    const handler = triggers[i].getHandlerFunction();
    if (handler === 'runSlipEmailImport' || handler === 'importSlipsFromGmail_') {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  return { ok: true };
}

function jsonOk_(data, serverTime) {
  return ContentService.createTextOutput(
    JSON.stringify({
      ok: true,
      data: data,
      serverTime: serverTime || new Date().toISOString(),
    })
  ).setMimeType(ContentService.MimeType.JSON);
}

function jsonError_(code, data) {
  const body = {
    ok: false,
    error: String(code || 'SERVER_ERROR'),
  };
  if (data && typeof data === 'object') {
    body.data = data;
  }
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(
    ContentService.MimeType.JSON
  );
}
