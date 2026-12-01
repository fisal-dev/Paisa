# Paisa — Personal Salary & Expense PWA

Dec 1, 2026 · @Faizal

## Overview

Paisa is a private, installable web app for logging salary and expenses in under 5 seconds per entry, for every year, with no new file each January. It replaces the yearly Excel file (`Salary 2026.xlsx`) and imports its 164 rows on day one.

**Decisions locked**

| Area | Choice |
| --- | --- |
| App | React + Vite + TypeScript + Tailwind, installable PWA |
| Hosting | Cloudflare Pages |
| Data | One Google Sheet, read and written through an Apps Script web app |
| Lock | 4-digit PIN on open + a device secret key checked by Apps Script |
| v1 features | Quick add, month view, year dashboard, category charts, recurring entries, offline add + sync, Excel export |
| Users | One (you). No sign-up, no multi-user |

**Out of scope for v1:** bank SMS parsing, multiple users, budgets per category (easy to add in v2), receipts/photos.

## Stack & architecture

The phone is the source of truth for the UI. Google Sheets is the durable store, and the two meet only through the sync engine.

&#91;embedded content: Paisa architecture · phone, Cloudflare, Apps Script, Sheet\]

The app never waits on the network: Quick Add writes to IndexedDB and returns at once, and the outbox ships changes to Apps Script when online.

| Layer | Library | Why |
| --- | --- | --- |
| Build | Vite + React 18 + TypeScript (strict) | Your usual stack |
| Styling | Tailwind CSS | Your usual stack |
| PWA | vite-plugin-pwa (Workbox) | Install + offline shell |
| Local DB | Dexie + dexie-react-hooks | Live queries, indexes |
| Charts | Recharts (lazy, /year only) | Keeps first load small |
| Export | SheetJS `xlsx` (lazy, on click) | Real .xlsx in the browser |
| Backend | Google Apps Script web app | Free, data stays in your Sheet |
| Hosting | Cloudflare Pages | Your usual host |

## Data model (Google Sheet)

One spreadsheet named `Paisa DB` holds all years in four tabs. Row 1 is the header. Never sort or reorder columns by hand; the API finds rows by `id`.

**Tab `Entries`** — one row per income or expense

| Column | Type | Example | Notes |
| --- | --- | --- | --- |
| id | string | `e_lq3x9a_k2f` | Made on the device (timestamp + random), so offline entries never clash |
| date | `YYYY-MM-DD` text | 2026-03-04 | Stored as text so Sheets never converts it |
| type | `income` \| `expense` | expense |  |
| category | string | Food | Must match a row in `Categories` |
| item | string | Burger King meal | Short name |
| amount | number (₹, whole) | 500 | Always positive; `type` decides the sign |
| note | string | 6.94 Ltr | Optional |
| recurringId | string | r\_gym | Set when made by a recurring rule, else empty |
| createdAt | ISO datetime | 2026-12-01T11:40:00+05:30 |  |
| updatedAt | ISO datetime |  | Used for last-write-wins on edits |
| deleted | `TRUE`/`FALSE` | FALSE | Soft delete, so offline devices sync deletes safely |

**Tab `Categories`** — `name`, `type` (income/expense), `icon` (emoji or lucide name), `color` (Tailwind token), `order`, `archived`. Seed: Salary, Freelance, Other Income · Food, Groceries, Transport, Travel, Shopping, Bills Recharge & Fees, Gym & Fitness, Personal Care, Entertainment, Gifts & Family, Home & Setup, Loan / Kadam, Medical, Savings / Investments, Other.

**Tab `Recurring`** — `id`, `type`, `category`, `item`, `amount`, `dayOfMonth` (1–28), `startMonth` (`YYYY-MM`), `endMonth` (optional), `active`, `lastGenerated` (`YYYY-MM`). Seed suggestions: Monthly Salary ₹25,000 on the 1st, Gym ₹1,100, Recharge ₹400.

**Tab `Settings`** — key/value rows: `apiKeyHash`, `currency` = INR, `salaryCountsIn` = `credited-month`.

**Migration:** the all-years Excel file already has the 164 rows of 2026 with Date, Type, Category, Item, Amount, Notes. Prompt 2 includes a one-time import script that reads a CSV export of it and writes `Entries` rows with fresh ids. The blank November "Train Ticket" amount has to be filled in before import.

## Security (PIN + secret key)

The secret key protects the data and the PIN protects the open app. The key is never put in the code or the build.

1. **Secret key (server side).** Generate a random 32-character key once. Store only its SHA-256 hash in `Settings!apiKeyHash`. Every API request carries the key in its JSON body. Apps Script hashes it with `Utilities.computeDigest` and rejects the request if it doesn't match.
2. **Key on the device.** On first launch the app shows a Setup screen: paste the API URL + key once. Both go in `localStorage`. They are not in `.env` or the bundle, so the public Cloudflare URL is useless without them.
3. **PIN (device side).** A 4-digit PIN is set on first launch and stored as a salted SHA-256 hash in `localStorage`. The app asks for it on every open and after 5 minutes in the background. 5 wrong tries lock it for 60 s.
4. **Brute force.** Apps Script counts bad keys in `CacheService`; after 10 bad requests in 10 min it refuses all requests for 10 min.
5. **Deploy settings.** Apps Script web app: *Execute as: Me*, *Who has access: Anyone*. The Sheet itself stays private in your Drive.
6. **CORS.** Send every request as `POST` with `Content-Type: text/plain;charset=utf-8` and a JSON string body. This avoids the preflight Apps Script can't answer. Return JSON with `ContentService`.

**What this does not cover:** someone holding your unlocked phone who knows the PIN, or anyone you give the key to. The PIN is a lock screen, not encryption. If the key leaks, rotate it: put a new hash in `Settings` and re-enter it on your devices.

## Screens & features

The app has five screens behind a bottom tab bar, with a floating **+** button on every screen. It's mobile-first and works on desktop as a centred 480 px column.

| Screen | What it shows | Key actions |
| --- | --- | --- |
| Lock / Setup | PIN pad; Setup (API URL + key + new PIN) on first launch | Unlock, reset device |
| Home (This month) | Balance card (income − expenses), spent % bar, today's and recent entries grouped by day | Swipe left to delete, tap to edit, month switcher ‹ › |
| Quick Add (sheet) | Big amount keypad, category chips (last used first), item text with suggestions from past items, date (defaults to today), note | Save in 1 tap; Expense/Income toggle |
| Year | Year picker; 12-month bar chart (income vs expense); KPI cards: total income, total spent, saved, savings rate, avg monthly spend; category donut + ranked list | Tap a month to open it; Export year |
| Settings | Categories (add, rename, color, archive), Recurring rules, Export all, Change PIN, Sync status, App version |  |

**Quick add rules**

- Opening to saving takes 3 taps max: amount → category → Save.
- Item suggestions come from the 50 most recent distinct items in that category.
- After saving: a toast with **Undo** for 5 s, and the sheet stays open with "Add another".

**Offline add + sync**

- All entries live in IndexedDB first (use `idb-keyval` or Dexie). The UI reads only from IndexedDB, so it opens instantly even with no network.
- Every create/edit/delete also goes into an `outbox` queue with its id and `updatedAt`.
- The sync runs on app open, on `online`, every 60 s while open, and after each save. It POSTs the outbox in one `batchUpsert`, then pulls rows changed since the last sync (`since` = last server time).
- Conflict rule: the newest `updatedAt` wins. Deletes are soft (`deleted=TRUE`).
- Header badge: ✓ Synced · ↻ 3 pending · ⚠ Offline.

**Recurring entries**

- Each rule makes one entry per month on `dayOfMonth`. Generation runs in Apps Script (a daily time trigger at 6 AM IST), so it works even if the app isn't opened.
- Ids are deterministic (`r_<ruleId>_<YYYY-MM>`), so the same month can never be created twice.
- Made entries look like normal ones and can be edited or deleted for that month only.

**Export to Excel**

- Done in the browser with SheetJS (`xlsx`), loaded with lazy `import()` only when you tap Export.
- The file `Paisa_<year>.xlsx` has three sheets: Entries (that year), Monthly summary (12 rows + total), and Categories (totals + % share).
- "Export all" adds a Years sheet with one row per year.