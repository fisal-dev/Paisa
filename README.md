# Paisa

**Live:** https://mypaisa.pages.dev (needs your own Google Apps Script backend, see Deploy below)

**Demo:** https://mypaisa.pages.dev/?demo opens the app with made-up numbers. It runs fully in the browser, never contacts the backend, and keeps its data apart from a real setup on the same device (see `src/lib/demo.ts`).

Personal, offline-first salary and expense tracker PWA (single user, Indian Rupees) backed by your private Google Sheet and hosted on Cloudflare Pages.

- **Frontend:** React 18, Vite, strict TypeScript, Tailwind CSS v4, Dexie (IndexedDB), `vite-plugin-pwa` (Workbox), lazy Recharts (`/year`), lazy ExcelJS + jsPDF exports (loaded on click and cached for offline use).
- **Backend:** Google Apps Script Web App (`backend/Code.gs`) bound to a single private Google Sheet (`Paisa DB`).
- **Security:**
  - 32-character secret key stored only as a SHA-256 hash in `Settings!apiKeyHash` (never in `.env` or source code).
  - All local data (entries, categories, recurring rules, outbox, settings) is AES-GCM encrypted in IndexedDB (`paisa_enc`). The data key is wrapped with a key derived from your 4-digit PIN (PBKDF2, 310k iterations) **plus** a server share held by Apps Script, so the PIN is checked online and stolen device data can't be brute-forced offline.
  - 5 wrong PINs lock the device (server share deleted; reset needed). Optional fingerprint unlock via WebAuthn PRF.
  - Auto-lock after 60 s in the background, privacy cover in the app switcher, strict CSP and security headers (`public/_headers`).

---

## Local Development

```bash
npm install
npm run dev
```

Build and preview the production PWA locally:

```bash
npm run build
npm run preview
```

---

## Deploy

### 1. Google Apps Script Backend
1. Open your **Paisa DB** Google Sheet (`Entries`, `Categories`, `Recurring`, `Settings` tabs) -> **Extensions -> Apps Script**.
2. Paste the contents of `backend/Code.gs` into `Code.gs` and save.
3. Generate a random 32-character secret key (keep a copy in your password manager) and run `setupKey('YOUR_32_CHAR_KEY')` once from a temporary runner function, then delete the temporary runner so the plaintext key is never saved in Apps Script.
4. Run `setupDailyTrigger()` once to install the daily `06:00 Asia/Kolkata` recurring-entry trigger.
5. Click **Deploy -> New deployment -> Web app**:
   - **Execute as:** `Me`
   - **Who has access:** `Anyone`
   - Copy the deployed Web App URL (`https://script.google.com/macros/s/.../exec`).

**Backend update:** paste the new `Code.gs` into the Apps Script project **"Paisa API"** → **Deploy → Manage deployments → ✏️ Edit** the existing deployment → **Version: New version → Deploy** (keeps the same URL). Don't create a new deployment, or every device will need the new URL.

### 2. Cloudflare Pages Frontend
1. Push this repository to GitHub (or GitLab).
2. In the **Cloudflare Dashboard -> Workers & Pages -> Create -> Pages -> Connect to Git**:
   - **Framework preset:** `Vite`
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
   - **Node version:** pinned automatically to `20` via `.node-version`.
   - **Environment variables:** none required — API URL and secret key are never stored in `.env` or the bundle.
3. Deploy. Cloudflare Pages automatically applies `public/_headers` (strict security headers, immutable caching for `/assets/*`, `no-cache` for HTML, manifest, and service worker) and serves `index.html` for client-side routes (`/year`, `/settings`).

---

## Install on Android / iPhone

### Android (Chrome)
1. Open your deployed Cloudflare Pages URL in **Chrome**.
2. Tap the **⋮** menu (top right) -> **Install app** (or tap the install banner if shown) -> **Install**.
3. Open **Paisa** from your home screen.
4. On the **Setup** screen, paste your Apps Script Web App URL and 32-character secret key -> **Test & Continue** -> set your 4-digit PIN twice (needs internet: the device registers with Apps Script).

### iPhone (Safari)
1. Open your deployed Cloudflare Pages URL in **Safari** (iOS requires Safari to install PWAs).
2. Tap the **Share** button (square with upward arrow) -> scroll down and tap **Add to Home Screen** -> **Add**.
3. Launch **Paisa** from your home screen (opens standalone in portrait mode).
4. The installed app has its own storage, separate from Safari, so do setup inside the home-screen app.

---

## Export

Open the **Export** dialog from **Home** (download icon in the month header, defaults to the viewed month), **Year** (`Export <year>`, defaults to that year), or **Settings → Export → Export data** (defaults to all years).

- **Periods:** This month (`Paisa_Statement_<Month>_<Year>`), This year (`Paisa_Report_<Year>`), or All years (`Paisa_Report_<StartMonth>_<Year>_to_<EndMonth>_<Year>`, or `Paisa_Report_<Month>_<Year>` for a single month), with live entry count & spend preview.
- **Excel (`.xlsx`, ExcelJS):** Styled report workbook with navy headers, zebra banding, frozen panes, print setup, auto-filter, real UTC Excel dates (`DD-MMM-YYYY`), `"₹"#,##0` currency formatting, and sheets for **Summary** (KPI cards, highlights, top 5 categories), **Entries** (day-grouped for months, flat filtered table for year/all), **By Category** (expense & income subtotals), **Monthly** (year exports), and **Years** (all-years exports).
- **PDF (`.pdf`, jsPDF + AutoTable):** Print-ready A4 portrait statement with embedded Latin + `₹` Noto Sans fonts, navy header band, KPI cards, inline monthly/yearly bar charts, category share bars, grouped transaction tables with repeating headers, and page footers.
- **Offline & Bundle Size:** Export libraries and PDF fonts are dynamically imported only when exporting (never in the initial bundle) and cached via Workbox `CacheFirst` (`paisa-export-libs`) so subsequent exports work offline.

---

## Rotate API Key

If your secret key is ever exposed or you want to rotate it:

0. **On every device, open Paisa while online and wait for Synced (no pending changes) before rotating.**
1. Generate a brand-new 32-character random key.
2. Open your **Paisa DB** Sheet -> **Extensions -> Apps Script**.
3. Temporarily add a runner function at the bottom of `Code.gs`:
   ```js
   function _rotateKeyOnce() {
     setupKey('PASTE_YOUR_NEW_32_CHAR_KEY_HERE');
   }
   ```
4. Select `_rotateKeyOnce` -> click **Run** (this overwrites `Settings!apiKeyHash` with the new SHA-256 hash; the old key stops working immediately).
5. **Delete `_rotateKeyOnce`** and save `Code.gs`. No Apps Script redeployment is required because `doPost` reads `Settings!apiKeyHash` on every request.
6. On each device running Paisa:
   - Open **Settings -> Security -> Reset this device** and confirm (your Google Sheet data is untouched). *Note: the Reset dialog automatically checks local storage and warns you if any unsynced changes remain, with a **Sync now** button.*
   - On the **Setup** screen, enter your Web App URL, the **new** secret key, and your 4-digit PIN. Paisa will verify with `ping` and re-sync all entries automatically.
