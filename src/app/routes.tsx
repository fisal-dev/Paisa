import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { PageLoader } from '@/components/ui';
import { HomePage } from '@/features/entries';
import { AppLayout } from './AppLayout';

const YearPage = lazy(() => import('@/features/year/YearPage'));
const SettingsPage = lazy(() => import('@/features/settings/SettingsPage'));

export function AppRoutes() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<AppLayout />}>
          <Route index element={<HomePage />} />
          <Route
            path="year"
            element={
              <Suspense fallback={<PageLoader />}>
                <YearPage />
              </Suspense>
            }
          />
          <Route
            path="settings"
            element={
              <Suspense fallback={<PageLoader />}>
                <SettingsPage />
              </Suspense>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
