import { lazy, Suspense, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router';
import type { Role } from './types';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { DataProvider } from './hooks/useApi';
import { AppLayout } from './components/layout/AppLayout';
import { LogoMark } from './components/brand/Logo';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ConfirmProvider } from './components/ui/ConfirmDialog';
import { CardSkeleton, LoadingRegion, Skeleton } from './components/ui/Skeleton';
import { ToastProvider } from './components/ui/Toast';
import { LoginPage } from './pages/LoginPage';
import { NotFoundPage } from './pages/NotFoundPage';

// Pages load on demand, so the sign-in screen doesn't download the charting library.
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const ApplyLeavePage = lazy(() => import('./pages/ApplyLeavePage').then((m) => ({ default: m.ApplyLeavePage })));
const MyLeavesPage = lazy(() => import('./pages/MyLeavesPage').then((m) => ({ default: m.MyLeavesPage })));
const ApprovalsPage = lazy(() => import('./pages/ApprovalsPage').then((m) => ({ default: m.ApprovalsPage })));
const CalendarPage = lazy(() => import('./pages/CalendarPage').then((m) => ({ default: m.CalendarPage })));
const HolidaysPage = lazy(() => import('./pages/HolidaysPage').then((m) => ({ default: m.HolidaysPage })));
const EmployeesPage = lazy(() => import('./pages/EmployeesPage').then((m) => ({ default: m.EmployeesPage })));
const ReportsPage = lazy(() => import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage })));

function Splash() {
  return (
    <div className="grid min-h-dvh place-items-center" role="status" aria-label="Loading LeaveDesk">
      <div className="flex flex-col items-center gap-4">
        <LogoMark className="size-12 animate-pulse" />
        <span className="text-sm text-ink-muted">Loading LeaveDesk…</span>
      </div>
    </div>
  );
}

function PageFallback() {
  return (
    <LoadingRegion label="Loading page">
      <Skeleton className="mb-2 h-8 w-56" />
      <Skeleton className="mb-8 h-4 w-80 max-w-full" />
      <div className="grid gap-6 lg:grid-cols-2">
        <CardSkeleton lines={5} />
        <CardSkeleton lines={5} />
      </div>
    </LoadingRegion>
  );
}

function Page({ children }: { children: ReactNode }) {
  const location = useLocation();
  return (
    <ErrorBoundary resetKey={location.pathname}>
      <Suspense fallback={<PageFallback />}>{children}</Suspense>
    </ErrorBoundary>
  );
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <Splash />;
  if (status === 'signedOut') return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />;
  return children;
}

function RequireRole({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { role } = useAuth();
  if (!role || !roles.includes(role)) return <NotFoundPage forbidden />;
  return children;
}

function LoginRoute() {
  const { status } = useAuth();
  if (status === 'loading') return <Splash />;
  return <LoginPage />;
}

export function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <DataProvider>
          <AuthProvider>
            <ConfirmProvider>
              {/* Filters live in the URL; synchronous updates keep controlled inputs in step with typing. */}
              <BrowserRouter useTransitions={false}>
                <Routes>
                  <Route path="/login" element={<LoginRoute />} />
                  <Route
                    element={
                      <RequireAuth>
                        <AppLayout />
                      </RequireAuth>
                    }
                  >
                    <Route index element={<Navigate to="/dashboard" replace />} />
                    <Route path="/dashboard" element={<Page><DashboardPage /></Page>} />
                    <Route path="/apply" element={<Page><ApplyLeavePage /></Page>} />
                    <Route path="/my-leaves" element={<Page><MyLeavesPage /></Page>} />
                    <Route
                      path="/approvals"
                      element={
                        <RequireRole roles={['manager', 'hr']}>
                          <Page>
                            <ApprovalsPage />
                          </Page>
                        </RequireRole>
                      }
                    />
                    <Route path="/calendar" element={<Page><CalendarPage /></Page>} />
                    <Route path="/holidays" element={<Page><HolidaysPage /></Page>} />
                    <Route
                      path="/employees"
                      element={
                        <RequireRole roles={['hr']}>
                          <Page>
                            <EmployeesPage />
                          </Page>
                        </RequireRole>
                      }
                    />
                    <Route
                      path="/reports"
                      element={
                        <RequireRole roles={['hr']}>
                          <Page>
                            <ReportsPage />
                          </Page>
                        </RequireRole>
                      }
                    />
                    <Route path="*" element={<NotFoundPage />} />
                  </Route>
                </Routes>
              </BrowserRouter>
            </ConfirmProvider>
          </AuthProvider>
        </DataProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}
