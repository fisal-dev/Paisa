import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from '@/app/App';
import { markResumeIfUnlocked } from '@/features/lock/resumeAfterUpdate';
import { cleanupLegacyDatabasesIfMigrated } from '@/lib/db';
import { initThemeListener } from '@/lib/theme';
import './index.css';

initThemeListener();
void cleanupLegacyDatabasesIfMigrated();

// A controller already in place means the next controller change is an update,
// which reloads the page; stay unlocked through that reload if we were unlocked.
if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
  navigator.serviceWorker.addEventListener('controllerchange', markResumeIfUnlocked);
}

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
