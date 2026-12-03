import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { PageLoader } from '@/components/ui';
import { HomePage } from '@/features/entries';
import { AppLayout } from './AppLayout';

const YearPage = lazy(() => import('@/features/year/YearPage'));
const SlipsPage = lazy(() => import('@/features/slips/SlipsPage'));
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
            path="slips"
            element={
              <Suspense fallback={<PageLoader />}>
                <SlipsPage />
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
