/**
 * Demo mode: anyone can look around Paisa with made-up numbers.
 *
 * It is chosen once per page load and kept per tab (sessionStorage), so a phone that is
 * already set up with real data can open the demo and lose nothing:
 * - its own IndexedDB name (`paisa_demo`), wiped on every start
 * - device record and preferences stay in memory, never in localStorage
 * - `post()` is answered by `demoServer.ts` in the page, so no request leaves the browser
 */

const DEMO_FLAG = 'paisa.demo';

export const DEMO_PIN = '1234';
export const DEMO_DB_NAME = 'paisa_demo';

function detectDemo(): boolean {
  try {
    const url = new URL(window.location.href);
    // A payslip shared from another app always belongs to the real app.
    if (url.searchParams.get('shared') === '1') {
      sessionStorage.removeItem(DEMO_FLAG);
      return false;
    }
    if (url.searchParams.has('demo')) {
      sessionStorage.setItem(DEMO_FLAG, '1');
      url.searchParams.delete('demo');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    }
    return sessionStorage.getItem(DEMO_FLAG) === '1';
  } catch {
    return false;
  }
}

export const isDemo: boolean = detectDemo();

export function enterDemo(): void {
  window.location.assign('/?demo');
}

export function exitDemo(): void {
  try {
    sessionStorage.removeItem(DEMO_FLAG);
  } catch {
    // Ignore storage errors
  }
  window.location.replace('/');
}
