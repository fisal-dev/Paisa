import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from '@/app/App';
import { purgeSharedSlipsCache } from '@/features/slips/shareTarget';
import { initThemeListener } from '@/lib/theme';
import './index.css';

initThemeListener();

// Clean up any stale or leftover Share Target temp cache on startup.
// Keep fresh (< 10 min) entries only when landing directly on /slips?shared=1.
const isFreshShareLanding =
  window.location.pathname === '/slips' &&
  new URLSearchParams(window.location.search).get('shared') === '1';
void purgeSharedSlipsCache({ onlyExpired: isFreshShareLanding });

registerSW({ immediate: true });

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>
);
