import { isDemo } from './demo';

export type ThemePreference = 'system' | 'light' | 'dark';

export const THEME_STORAGE_KEY = 'paisa.theme';
export const LIGHT_THEME_COLOR = '#1F3864';
export const DARK_THEME_COLOR = '#0B1220';

function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'system' || value === 'light' || value === 'dark';
}

let demoPreference: ThemePreference = 'system';

export function getThemePreference(): ThemePreference {
  if (isDemo) return demoPreference;
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    return isThemePreference(raw) ? raw : 'system';
  } catch {
    return 'system';
  }
}

export function resolveEffectiveTheme(pref: ThemePreference): 'light' | 'dark' {
  if (pref === 'light' || pref === 'dark') return pref;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

function updateThemeColorMeta(effective: 'light' | 'dark'): void {
  if (typeof document === 'undefined') return;
  const color = effective === 'dark' ? DARK_THEME_COLOR : LIGHT_THEME_COLOR;
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  if (metas.length === 0) {
    const meta = document.createElement('meta');
    meta.name = 'theme-color';
    meta.content = color;
    document.head.appendChild(meta);
    return;
  }
  for (const meta of metas) {
    meta.content = color;
  }
}

function syncHtmlBackground(effective: 'light' | 'dark'): void {
  if (typeof document === 'undefined') return;
  const bg = effective === 'dark' ? '#0b1220' : '#f7f9fc';
  document.documentElement.style.backgroundColor = bg;
  if (document.body) {
    document.body.style.backgroundColor = bg;
  }
}

/**
 * Applies `data-theme="light|dark"` on `<html>` (or removes it for `system`),
 * updates `<meta name="theme-color">`, and optionally cross-fades colors over 200ms
 * when reduced motion is not preferred.
 */
export function applyTheme(pref: ThemePreference, options?: { animate?: boolean }): void {
  if (typeof document === 'undefined') return;

  const root = document.documentElement;
  const effective = resolveEffectiveTheme(pref);

  const shouldAnimate =
    options?.animate === true &&
    !(
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );

  if (shouldAnimate) {
    root.classList.add('paisa-theme-transition');
  }

  if (pref === 'system') {
    root.removeAttribute('data-theme');
  } else {
    root.setAttribute('data-theme', pref);
  }

  syncHtmlBackground(effective);
  updateThemeColorMeta(effective);

  if (shouldAnimate) {
    window.setTimeout(() => {
      root.classList.remove('paisa-theme-transition');
    }, 220);
  }
}

export function setThemePreference(pref: ThemePreference): void {
  if (isDemo) {
    demoPreference = pref;
    applyTheme(pref, { animate: true });
    return;
  }
  try {
    if (pref === 'system') {
      localStorage.removeItem(THEME_STORAGE_KEY);
    } else {
      localStorage.setItem(THEME_STORAGE_KEY, pref);
    }
  } catch {
    // Ignore storage errors
  }
  applyTheme(pref, { animate: true });
}

export function clearThemePreference(): void {
  try {
    localStorage.removeItem(THEME_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  applyTheme('system', { animate: false });
}

/**
 * Subscribes to OS `prefers-color-scheme` changes so `system` mode keeps
 * `<meta name="theme-color">` and root background synced live.
 */
export function initThemeListener(): () => void {
  applyTheme(getThemePreference(), { animate: false });
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const mql = window.matchMedia('(prefers-color-scheme: dark)');
  const onChange = () => {
    if (getThemePreference() === 'system') {
      applyTheme('system', { animate: true });
    }
  };
  mql.addEventListener('change', onChange);
  return () => mql.removeEventListener('change', onChange);
}
