/**
 * Thin API client. Every screen talks to the backend only through `api.*`, which calls the
 * Fastify server at /api/v1 (see apps/api). In development Vite proxies /api to it.
 *
 * Sign-in uses an httpOnly session cookie set by the server; this code never sees the token.
 * The server enforces every role rule (teachers only get their own batches and never get
 * fee amounts or parent phone numbers); the screens only hide what the server already withholds.
 */
import type {
  ApiErrorBody,
  AttendanceMark,
  AttendanceRow,
  AttendanceSaveResult,
  Batch,
  BatchDetail,
  BatchInput,
  DashboardData,
  DueItem,
  Enquiry,
  ExamCandidate,
  ExamDetail,
  ExamInput,
  ExamQuestion,
  ExamQuestionInput,
  ExamResults,
  ExamSummary,
  ExamUpdateInput,
  EnquiryInput,
  EnquiryUpdateInput,
  Expense,
  ExpenseInput,
  ExpensePayInput,
  FeeSummary,
  FinanceMonth,
  InstallmentPlanInput,
  Ledger,
  LoginInput,
  BatchPage,
  EnquiryPage,
  EnquiryTab,
  ExpenseFilter,
  MonthlyAttendancePage,
  Paged,
  ReportExport,
  StudentFilter,
  StudentPage,
  StudentTestResult,
  ParentOverview,
  PaymentInput,
  Receipt,
  ReportKey,
  ReportQuery,
  ReportTable,
  SessionUser,
  StaffInput,
  StaffMember,
  Student,
  StudentForOwner,
  StudentInput,
  StudentUpdateInput,
  Test,
  TestInput,
  WaRecipient,
} from '@kc/shared';
import { indianMobile } from '@kc/shared';
import { session } from '../auth/session';
import { demoApi } from './demo';
import { ApiError } from './errors';

export { ApiError };

export const API_BASE = '/api/v1';

/* ---------------------------------------------------------------- transport */

type Query = Record<string, string | undefined>;

export async function http<T>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  opts: { body?: unknown; query?: Query; headers?: Record<string, string> } = {},
): Promise<T> {
  const qs = opts.query
    ? new URLSearchParams(
        Object.entries(opts.query).filter((e): e is [string, string] => !!e[1]),
      ).toString()
    : '';
  let res: Response;
  try {
    res = await fetch(API_BASE + path + (qs ? `?${qs}` : ''), {
      method,
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        // Required by the server on writes; a plain HTML form cannot send it (CSRF guard).
        'X-Requested-With': 'fetch',
        ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...opts.headers,
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiError(
      0,
      navigator.onLine
        ? 'Cannot reach the server. Try again in a moment.'
        : 'You are offline. Check your connection and try again.',
    );
  }
  if (res.ok) return (await res.json()) as T;
  let body: Partial<ApiErrorBody> = {};
  try {
    body = await res.json();
  } catch {
    // Not our JSON error shape: the API itself is not running or not connected to this site.
    throw new ApiError(
      res.status,
      'Cannot reach the server. Check that the API is running, then try again.',
    );
  }
  throw new ApiError(
    res.status,
    body.error?.message ?? `Request failed (${res.status}).`,
    body.error?.fields,
    body.error?.code,
  );
}

const get = <T>(path: string, query?: Query) => http<T>('GET', path, { query });
const post = <T>(path: string, body?: unknown, headers?: Record<string, string>) =>
  http<T>('POST', path, { body: body ?? {}, headers });
const put = <T>(path: string, body: unknown) => http<T>('PUT', path, { body });
const patch = <T>(path: string, body: unknown) => http<T>('PATCH', path, { body });
const del = <T>(path: string) => http<T>('DELETE', path);
const enc = encodeURIComponent;

/* --------------------------------------------------------------- auth */

async function login(input: LoginInput, as: 'owner' | 'teacher' | 'parent'): Promise<SessionUser> {
  const { user } = await post<{ user: SessionUser }>('/auth/login', { ...input, as });
  session.set(user, input.keepSignedIn);
  return user;
}

async function logout() {
  try {
    await post('/auth/logout');
  } finally {
    session.set(null);
  }
}

/** Confirms the stored session with the server; clears it if the server says it has ended. */
async function me(): Promise<SessionUser | null> {
  try {
    const { user } = await get<{ user: SessionUser }>('/auth/me');
    session.refresh(user);
    return user;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      session.set(null);
      return null;
    }
    return session.get(); // offline or server down: keep what we had
  }
}

/* --------------------------------------------------------------- api */

const realApi = {
  auth: {
    login,
    logout,
    me,
    /** Emails the owner a reset link. The answer is the same whether or not the username exists. */
    forgotPassword: (username: string) =>
      post<{ ok: boolean }>('/auth/forgot-password', { username }),
    resetPassword: (token: string, password: string) =>
      post<{ ok: boolean }>('/auth/reset-password', { token, password }),
  },

  dashboard: () => get<DashboardData>('/dashboard'),

  batches: {
    list: () => get<Batch[]>('/batches'),
    /** Owner only: every batch, closed ones included. */
    all: (page?: string) => get<BatchPage>('/batches/all', { page }),
    create: (input: BatchInput) => post<BatchDetail>('/batches', input),
    update: (id: string, input: BatchInput) => patch<BatchDetail>(`/batches/${enc(id)}`, input),
    setStatus: (id: string, isActive: boolean, finishStudents = false) =>
      post<BatchDetail>(`/batches/${enc(id)}/status`, { isActive, finishStudents }),
    remove: (id: string) => del<{ ok: boolean }>(`/batches/${enc(id)}`),
  },

  students: {
    list: (query: { batchId?: string; q?: string; filter?: StudentFilter; page?: string } = {}) =>
      get<StudentPage>('/students', query),
    get: (id: string) => get<Student>(`/students/${enc(id)}`),
    create: (input: StudentInput) => post<StudentForOwner>('/students', input),
    update: (id: string, input: StudentUpdateInput) =>
      patch<StudentForOwner>(`/students/${enc(id)}`, input),
    setStatus: (id: string, status: 'active' | 'left') =>
      post<StudentForOwner>(`/students/${enc(id)}/status`, { status }),
    remove: (id: string) => del<{ ok: boolean }>(`/students/${enc(id)}`),
    tests: (id: string, page?: string) =>
      get<Paged<StudentTestResult>>(`/students/${enc(id)}/tests`, { page }),
    /** Bulk import: the server validates every row and saves nothing unless all rows are fine. */
    importRows: (rows: StudentInput[]) => post<StudentForOwner[]>('/students/import', { rows }),
    /** Every roll number in use, for the bulk paste duplicate check. Owner only. */
    rollNumbers: () => get<string[]>('/students/roll-numbers'),
  },

  attendance: {
    get: (batchId: string, date: string) => get<AttendanceRow[]>('/attendance', { batchId, date }),
    save: (batchId: string, date: string, marks: Record<string, AttendanceMark>) =>
      put<AttendanceSaveResult>('/attendance', { batchId, date, marks }),
    monthly: (batchId: string, page?: string) =>
      get<MonthlyAttendancePage>('/attendance/monthly', { batchId, page }),
  },

  whatsapp: {
    /** Parents to message, in order. Owner only (contains phone numbers). */
    queue: (kind: 'absent' | 'fees' | 'attendance', studentIds?: string[]) =>
      get<WaRecipient[]>('/whatsapp/queue', { kind, ids: studentIds?.join(',') }),
    logSend: (studentId: string, kind: string) =>
      post<{ studentId: string; kind: string; at: string }>('/whatsapp/log', { studentId, kind }),
  },

  fees: {
    summary: () => get<FeeSummary>('/fees/summary'),
    dues: (
      tab: 'overdue' | 'soon' | 'paid',
      query: { batchId?: string; q?: string; page?: string } = {},
    ) => get<Paged<DueItem>>('/fees/dues', { tab, ...query }),
    ledger: (studentId: string) => get<Ledger>(`/students/${enc(studentId)}/ledger`),
    /** Replaces the whole installment plan; payments are re-applied oldest first. */
    updatePlan: (studentId: string, input: InstallmentPlanInput) =>
      put<Ledger>(`/students/${enc(studentId)}/installments`, input),
    /** `requestKey` stays the same for retries of one payment so a double tap saves it once. */
    recordPayment: (studentId: string, input: PaymentInput, requestKey?: string) =>
      post<Receipt>(
        `/students/${enc(studentId)}/payments`,
        input,
        requestKey ? { 'Idempotency-Key': requestKey } : undefined,
      ),
  },

  receipts: {
    list: (query: { q?: string; studentId?: string; page?: string } = {}) =>
      get<Paged<Receipt>>('/receipts', query),
    get: (no: string) => get<Receipt>(`/receipts/${enc(no)}`),
    void: (no: string, reason: string) => post<Receipt>(`/receipts/${enc(no)}/void`, { reason }),
  },

  tests: {
    list: (page?: string) => get<Paged<Test>>('/tests', { page }),
    get: (id: string) => get<Test>(`/tests/${enc(id)}`),
    create: (input: TestInput) => post<Test>('/tests', input),
    /** `marks`: null = absent. `cleared`: students whose saved mark is removed. */
    saveMarks: (id: string, marks: Record<string, number | null>, cleared: string[] = []) =>
      put<Test>(`/tests/${enc(id)}/scores`, { marks, cleared }),
  },

  exams: {
    list: (page?: string) => get<Paged<ExamSummary>>('/exams', { page }),
    get: (id: string) => get<ExamDetail>(`/exams/${enc(id)}`),
    create: (input: ExamInput) => post<ExamDetail>('/exams', input),
    update: (id: string, input: ExamUpdateInput) => patch<ExamDetail>(`/exams/${enc(id)}`, input),
    remove: (id: string) => del<{ ok: boolean }>(`/exams/${enc(id)}`),
    saveQuestion: (id: string, qid: string, input: ExamQuestionInput) =>
      put<ExamQuestion>(`/exams/${enc(id)}/questions/${enc(qid)}`, input),
    /** `data`: the picture file in base64, or null to remove it. */
    setImage: (id: string, qid: string, data: string | null) =>
      put<ExamQuestion>(`/exams/${enc(id)}/questions/${enc(qid)}/image`, { data }),
    saveKey: (id: string, answers: { no: number; answer: string }[]) =>
      put<ExamDetail>(`/exams/${enc(id)}/answer-key`, { answers }),
    candidates: (id: string) => get<ExamCandidate[]>(`/exams/${enc(id)}/candidates`),
    resetPin: (id: string, candidateId: string) =>
      post<{ pin: string }>(`/exams/${enc(id)}/candidates/${enc(candidateId)}/reset-pin`),
    start: (id: string) => post<ExamDetail>(`/exams/${enc(id)}/start`),
    end: (id: string) => post<ExamDetail>(`/exams/${enc(id)}/end`),
    /** Extra minutes for one student (also reopens their paper), or for everyone writing. */
    addTime: (id: string, minutes: number, candidateId?: string) =>
      post<{ changed: number }>(`/exams/${enc(id)}/time`, { minutes, candidateId }),
    release: (id: string, released: boolean) =>
      post<ExamDetail>(`/exams/${enc(id)}/release`, { released }),
    results: (id: string) => get<ExamResults>(`/exams/${enc(id)}/results`),
  },

  enquiries: {
    list: (query: { tab?: EnquiryTab; source?: string; q?: string; page?: string } = {}) =>
      get<EnquiryPage>('/enquiries', query),
    create: (input: EnquiryInput) => post<Enquiry>('/enquiries', input),
    get: (id: string) => get<Enquiry>(`/enquiries/${enc(id)}`),
    update: (id: string, input: EnquiryUpdateInput) =>
      patch<Enquiry>(`/enquiries/${enc(id)}`, input),
  },

  staff: {
    list: (page?: string) => get<Paged<StaffMember>>('/staff', { page }),
    create: (input: StaffInput) => post<{ staff: StaffMember; pin: string }>('/staff', input),
    setStatus: (id: string, status: 'Active' | 'Revoked') =>
      post<StaffMember>(`/staff/${enc(id)}/status`, { status }),
    resetPin: (id: string) => post<{ pin: string }>(`/staff/${enc(id)}/reset-pin`),
  },

  finance: {
    month: () => get<FinanceMonth>('/finance/month'),
    entries: (query: { filter?: ExpenseFilter; page?: string } = {}) =>
      get<Paged<Expense>>('/finance/entries', query),
    addExpense: (input: ExpenseInput) => post<Expense>('/expenses', input),
    payExpense: (id: string, input: ExpensePayInput) =>
      post<Expense>(`/expenses/${enc(id)}/pay`, input),
  },

  reports: {
    /** Reports exported so far. */
    exports: (page?: string) => get<Paged<ReportExport>>('/reports/exports', { page }),
    /** The report as a table; the screen turns it into the Excel or PDF file (see lib/files). */
    get: (key: ReportKey, query: ReportQuery) =>
      get<ReportTable>(`/reports/${enc(key)}`, query as Record<string, string | undefined>),
  },

  parent: {
    overview: () => get<ParentOverview>('/parent/overview'),
  },
};

/** Set by VITE_DATA_SOURCE ('api' or 'demo', see vite.config.ts): every screen uses `api`, so this one line picks real or sample data. */
export const DEMO_MODE = __DEMO_MODE__;
export const api: typeof realApi = DEMO_MODE ? demoApi : realApi;

/** Client-side check used by the bulk paste preview (the server repeats it on import). */
export const phoneOk = (v: string) => indianMobile.safeParse(v).success;
