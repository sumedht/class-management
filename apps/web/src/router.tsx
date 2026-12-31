import {
  Outlet,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  redirect,
} from '@tanstack/react-router';
import type { QueryClient } from '@tanstack/react-query';
import type { ComponentType } from 'react';
import { session } from './auth/session';
import { AppShell } from './components/AppShell';
import { NoAccessPage, NotFoundPage, RouteErrorPage } from './pages/ErrorPages';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { StudentsPage } from './pages/students/StudentsPage';
import { StudentFormPage } from './pages/students/StudentFormPage';
import { BulkPastePage } from './pages/students/BulkPastePage';
import { StudentProfilePage } from './pages/students/StudentProfilePage';
import { BatchesPage } from './pages/students/BatchesPage';
import { EditStudentPage } from './pages/students/EditStudentPage';
import { ForgotPasswordPage, ResetPasswordPage } from './pages/PasswordResetPages';
import { BatchDirectoryPage } from './pages/students/BatchDirectoryPage';
import { AttendancePage } from './pages/AttendancePage';
import { WhatsAppQueuePage } from './pages/WhatsAppQueuePage';
import { FeesPage } from './pages/fees/FeesPage';
import { LedgerPage } from './pages/fees/LedgerPage';
import { ReceiptsPage } from './pages/fees/ReceiptsPage';
import { TestsPage } from './pages/tests/TestsPage';
import { MarksEntryPage } from './pages/tests/MarksEntryPage';
import { ExamsPage } from './pages/exams/ExamsPage';
import { ExamPage } from './pages/exams/ExamPage';
import { ExamRoomPage } from './pages/exam-room/ExamRoomPage';
import { EnquiriesPage } from './pages/EnquiriesPage';
import { StaffPage } from './pages/StaffPage';
import { FinancePage } from './pages/FinancePage';
import { ReportsPage } from './pages/ReportsPage';
import { ParentPortalPage } from './pages/ParentPortalPage';

const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: Outlet,
  notFoundComponent: NotFoundPage,
  errorComponent: RouteErrorPage,
});

const homeFor = () => {
  const u = session.get();
  if (!u) return '/login';
  return u.role === 'owner' ? '/' : u.role === 'teacher' ? '/batches' : '/parent';
};

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  validateSearch: (s: Record<string, unknown>): { redirect?: string } => ({
    redirect: typeof s.redirect === 'string' ? s.redirect : undefined,
  }),
  beforeLoad: () => {
    if (session.get()) throw redirect({ to: homeFor() });
  },
  component: LoginPage,
});

const forgotRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/forgot-password',
  component: ForgotPasswordPage,
});
/** Opened from the emailed link, also when someone is still signed in. */
const resetRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/reset-password',
  component: ResetPasswordPage,
});

/** Students in the lab. Has its own sign-in (roll number + PIN), apart from staff sessions. */
const examRoomRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/exam',
  component: ExamRoomPage,
});

const parentRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/parent',
  beforeLoad: ({ location }) => {
    const u = session.get();
    if (!u) throw redirect({ to: '/login', search: { redirect: location.href } });
    if (u.role !== 'parent') throw redirect({ to: homeFor() });
  },
  component: ParentPortalPage,
});

/** Layout for staff (owner + teacher). Logged-out users go to login; parents go to their portal. */
const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'app',
  beforeLoad: ({ location }) => {
    const u = session.get();
    if (!u) throw redirect({ to: '/login', search: { redirect: location.href } });
    if (u.role === 'parent') throw redirect({ to: '/parent' });
  },
  component: AppShell,
});

/** Teachers who open an owner-only URL see a "no access" page instead of the screen. */
const ownerOnly = (C: ComponentType) =>
  function OwnerOnly() {
    return session.get()?.role === 'owner' ? <C /> : <NoAccessPage />;
  };

const searchQ = (s: Record<string, unknown>): { q?: string } => ({
  q: typeof s.q === 'string' && s.q ? s.q : undefined,
});

const dashboardRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/',
  beforeLoad: () => {
    if (session.get()?.role === 'teacher') throw redirect({ to: '/batches' });
  },
  component: DashboardPage,
});

const studentsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/students',
  validateSearch: (s: Record<string, unknown>): { q?: string; batch?: string } => ({
    ...searchQ(s),
    batch: typeof s.batch === 'string' ? s.batch : undefined,
  }),
  component: ownerOnly(StudentsPage),
});
const studentNewRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/students/new',
  validateSearch: (
    s: Record<string, unknown>,
  ): { name?: string; phone?: string; parent?: string } => ({
    name: typeof s.name === 'string' ? s.name : undefined,
    phone: typeof s.phone === 'string' ? s.phone : undefined,
    parent: typeof s.parent === 'string' ? s.parent : undefined,
  }),
  component: ownerOnly(StudentFormPage),
});
const studentProfileRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/students/$studentId',
  component: StudentProfilePage,
});
const studentEditRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/students/$studentId/edit',
  component: ownerOnly(EditStudentPage),
});
const batchesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/batches',
  validateSearch: (s: Record<string, unknown>): { q?: string; batch?: string } => ({
    ...searchQ(s),
    batch: typeof s.batch === 'string' ? s.batch : undefined,
  }),
  component: () => (session.get()?.role === 'owner' ? <BatchesPage /> : <BatchDirectoryPage />),
});
const attendanceRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/attendance',
  validateSearch: (s: Record<string, unknown>): { tab?: 'monthly' } => ({
    tab: s.tab === 'monthly' ? 'monthly' : undefined,
  }),
  component: AttendancePage,
});
const whatsappRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/whatsapp',
  validateSearch: (
    s: Record<string, unknown>,
  ): { kind?: 'absent' | 'fees' | 'attendance'; ids?: string } => ({
    kind: s.kind === 'fees' || s.kind === 'attendance' ? s.kind : undefined,
    ids: typeof s.ids === 'string' ? s.ids : undefined,
  }),
  component: ownerOnly(WhatsAppQueuePage),
});
const ledgerRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/fees/$studentId',
  component: ownerOnly(LedgerPage),
});
const receiptRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/receipts/$receiptNo',
  component: ownerOnly(ReceiptsPage),
});
const testRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/tests/$testId',
  component: MarksEntryPage,
});
const importRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/students/import',
  component: ownerOnly(BulkPastePage),
});
const feesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/fees',
  component: ownerOnly(FeesPage),
});
const receiptsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/receipts',
  component: ownerOnly(ReceiptsPage),
});
const testsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/tests',
  component: TestsPage,
});
const examsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/exams',
  component: ExamsPage,
});
const examRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/exams/$examId',
  validateSearch: (s: Record<string, unknown>): { tab?: 'students' | 'results' } => ({
    tab: s.tab === 'students' || s.tab === 'results' ? s.tab : undefined,
  }),
  component: ExamPage,
});
const enquiriesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/enquiries',
  component: ownerOnly(EnquiriesPage),
});
const staffRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/staff',
  component: ownerOnly(StaffPage),
});
const financeRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/finance',
  component: ownerOnly(FinancePage),
});
const reportsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/reports',
  component: ownerOnly(ReportsPage),
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  forgotRoute,
  resetRoute,
  examRoomRoute,
  parentRoute,
  appRoute.addChildren([
    dashboardRoute,
    studentsRoute,
    studentNewRoute,
    importRoute,
    studentProfileRoute,
    studentEditRoute,
    batchesRoute,
    attendanceRoute,
    whatsappRoute,
    feesRoute,
    ledgerRoute,
    receiptsRoute,
    receiptRoute,
    testsRoute,
    testRoute,
    examsRoute,
    examRoute,
    enquiriesRoute,
    staffRoute,
    financeRoute,
    reportsRoute,
  ]),
]);

export const createAppRouter = (queryClient: QueryClient) =>
  createRouter({
    routeTree,
    context: { queryClient },
    defaultPreload: 'intent',
    scrollRestoration: true,
  });

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
