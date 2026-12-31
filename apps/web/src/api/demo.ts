/**
 * DEMO MODE ONLY (VITE_DATA_SOURCE=demo): answers every call from in-memory sample data, so the
 * web app can be shown without a server (for example on a Vercel preview). Nothing is saved;
 * a reload resets it. The real app uses ./client.ts against the API.
 *
 * Original notes: Thin API client. Every screen talks to the backend only through `api.*`.
 *
 * Today each call is answered from in-memory mock data (./mockData) after a short delay.
 * When the server exists, replace each body with `http('GET', '/students', ...)` against
 * API_BASE; the function names and return types are meant to stay the same.
 *
 * The mock also enforces the role rules the server will enforce, so the screens can be
 * built against them now: teachers only get their own batches and never get fee amounts
 * or parent phone numbers.
 */
import {
  type AttendanceMark,
  type Batch,
  type ExamCandidate,
  type ExamDetail,
  type ExamInput,
  type ExamQuestion,
  type ExamQuestionInput,
  type ExamResults,
  type ExamSummary,
  type ExamUpdateInput,
  type BatchDetail,
  type BatchInput,
  type BatchPage,
  type Enquiry,
  type EnquiryPage,
  type EnquiryTab,
  type ExpenseFilter,
  type MonthlyAttendancePage,
  type Paged,
  type ReportExport,
  ENQUIRY_TABS,
  PAGE_SIZE,
  type DueItem,
  type EnquiryInput,
  type EnquiryUpdateInput,
  type ExpenseInput,
  type ExpensePayInput,
  type Installment,
  type InstallmentPlanInput,
  type LoginInput,
  type PaymentInput,
  type Receipt,
  type ReportKey,
  type ReportQuery,
  type ReportTable,
  type SessionUser,
  type StaffInput,
  type Student,
  type StudentFilter,
  type StudentPage,
  type StudentTestResult,
  type StudentForOwner,
  type StudentInput,
  type StudentPublic,
  type StudentUpdateInput,
  type TestInput,
  batchSchema,
  batchUpdateSchema,
  fullName,
  enquirySchema,
  enquiryUpdateSchema,
  expensePaySchema,
  expenseSchema,
  installmentPlanSchema,
  paymentSchema,
  planLimitError,
  type StudentUpdate,
  reportQuerySchema,
  staffSchema,
  studentSchema,
  studentUpdateSchema,
  testSchema,
} from '@kc/shared';
import { session } from '../auth/session';
import * as db from './mockData';
import { buildDemoReport } from './demoReports';

import { ApiError } from './errors';

/* ---------------------------------------------------------------- helpers */

const LATENCY = 350;
async function mock<T>(fn: () => T): Promise<T> {
  await new Promise((r) => setTimeout(r, LATENCY));
  if (!navigator.onLine)
    throw new ApiError(0, 'You are offline. Check your connection and try again.');
  return fn();
}

/** One page of a list that is already filtered and newest first, as the server answers it. */
function paged<T>(rows: T[], asked?: string): Paged<T> {
  const last = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const page = Math.min(Math.max(1, Number(asked) || 1), last);
  const items = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  return { items, total: rows.length, page, pageSize: PAGE_SIZE };
}
const latest = <T extends { date: string }>(rows: T[]) =>
  [...rows].sort((a, b) => b.date.localeCompare(a.date));

function me(): SessionUser {
  const u = session.get();
  if (!u) throw new ApiError(401, 'Your session has ended. Please sign in again.');
  return u;
}
function requireOwner() {
  const u = me();
  if (u.role !== 'owner') throw new ApiError(403, 'You do not have access to this.');
  return u;
}
function requireStaff() {
  const u = me();
  if (u.role === 'parent') throw new ApiError(403, 'You do not have access to this.');
  return u;
}
function canSeeBatch(u: SessionUser, batchId: string) {
  return u.role === 'owner' || u.batchIds.includes(batchId);
}
function notFound(what: string): never {
  throw new ApiError(404, `${what} not found.`);
}

/** What a teacher is allowed to see of a student. */
function toPublic(s: StudentForOwner): StudentPublic {
  const { id, name, rollNo, batchId, batchName, attendancePct, status } = s;
  return { id, name, rollNo, batchId, batchName, attendancePct, status };
}

/** Reports exported in this session, newest first. */
const exported: ReportExport[] = [];

/** Plans edited in this session; everyone else has the standard 3-installment plan. */
const plans: Record<string, { no: number; amount: number; dueDate: string }[]> = {};

function planFor(s: StudentForOwner) {
  return (
    plans[s.id] ??
    db.INSTALLMENT_PLAN.map((p) => ({
      ...p,
      dueDate: db.DUE_SOON_IDS.includes(s.id) && p.no === 2 ? db.daysFromToday(4) : p.dueDate,
    }))
  );
}

/** Payments fill installments oldest first, as on the server. */
export function installmentsFor(s: StudentForOwner): Installment[] {
  let left = s.paid;
  return planFor(s).map((p) => {
    const paid = Math.min(left, p.amount);
    left -= paid;
    return { ...p, paid };
  });
}

const daysBetween = (a: string, b: Date) =>
  Math.round((b.getTime() - new Date(a + 'T00:00:00').getTime()) / 86_400_000);

function duesFor(s: StudentForOwner): DueItem[] {
  const all = installmentsFor(s);
  return all
    .filter((i) => i.paid < i.amount)
    .map((i) => ({
      studentId: s.id,
      studentName: s.name,
      batchName: s.batchName,
      installment: `Inst ${i.no} of ${all.length}`,
      dueDate: i.dueDate,
      amount: i.amount - i.paid,
      daysOverdue: daysBetween(i.dueDate, db.TODAY),
    }));
}

function refreshFeeStatus(s: StudentForOwner) {
  const dues = duesFor(s);
  s.feeStatus =
    s.paid >= s.totalFee
      ? 'paid'
      : dues.some((d) => d.daysOverdue > 0)
        ? 'overdue'
        : dues.some((d) => d.daysOverdue >= -7)
          ? 'due-soon'
          : 'on-track';
}
db.students.forEach(refreshFeeStatus);
function countStudents() {
  for (const b of db.batches)
    b.studentCount = db.students.filter((s) => s.batchId === b.id && s.status === 'active').length;
}
countStudents();

/** The form sends name and surname apart; records keep the full name, as the server does. */
const namesOf = <T extends StudentUpdate>({ firstName, guardianFirstName, ...rest }: T) => ({
  ...rest,
  name: fullName(firstName, rest.surname),
  guardianName: fullName(guardianFirstName, rest.guardianSurname),
});

const batchDetail = (b: BatchDetail): BatchDetail => ({
  ...b,
  canDelete:
    !db.students.some((s) => s.batchId === b.id) && !db.tests.some((t) => t.batchId === b.id),
});
function validBatch(input: BatchInput, old?: Batch) {
  const exceptId = old?.id;
  const data = validate<ReturnType<typeof batchSchema.parse>>(
    old ? batchUpdateSchema(old) : batchSchema,
    input,
  );
  const clash = db.batches.find((b) => b.id !== exceptId && b.rollPrefix === data.rollPrefix);
  if (clash)
    throw new ApiError(422, 'Please fix the highlighted fields.', {
      rollPrefix: `Already used by "${clash.name}"`,
    });
  return data;
}

function validate<T>(
  schema: {
    safeParse: (v: unknown) => {
      success: boolean;
      data?: T;
      error?: { issues: { path: PropertyKey[]; message: string }[] };
    };
  },
  input: unknown,
): T {
  const r = schema.safeParse(input);
  if (!r.success) {
    const fieldErrors: Record<string, string> = {};
    r.error!.issues.forEach((i) => (fieldErrors[String(i.path[0] ?? '')] ??= i.message));
    throw new ApiError(422, 'Please fix the highlighted fields.', fieldErrors);
  }
  return r.data as T;
}

/* --------------------------------------------------------------- auth */

const failedLogins = { count: 0, lockedUntil: 0 };

async function login(input: LoginInput, as: 'owner' | 'teacher' | 'parent'): Promise<SessionUser> {
  return mock(() => {
    if (Date.now() < failedLogins.lockedUntil)
      throw new ApiError(429, 'Too many attempts. Try again in 15 minutes or ask the office.');
    const demo = db.DEMO_LOGINS[as];
    const username = input.username.trim().replace(/^owner@kshirsagar$/i, 'owner');
    if (
      username.toUpperCase() !== demo.username.toUpperCase() ||
      input.password !== demo.password
    ) {
      failedLogins.count++;
      if (failedLogins.count >= 5) {
        failedLogins.lockedUntil = Date.now() + 15 * 60_000;
        failedLogins.count = 0;
      }
      // Same message whether or not the username exists.
      throw new ApiError(401, 'Username or password is incorrect.');
    }
    failedLogins.count = 0;
    let user: SessionUser;
    if (as === 'owner')
      user = { id: 'u-owner', name: 'Owner account', initials: 'OW', role: 'owner', batchIds: [] };
    else if (as === 'teacher') {
      const t = db.staff.find((x) => x.mobile === demo.username)!;
      user = {
        id: t.id,
        name: t.name,
        initials: 'SJ',
        role: 'teacher',
        subject: t.subject,
        batchIds: t.batchIds,
      };
    } else {
      const s = db.students.find((x) => x.id === demo.username)!;
      user = {
        id: 'p-' + s.id,
        name: s.guardianName,
        initials: 'SJ',
        role: 'parent',
        batchIds: [],
        studentId: s.id,
      };
    }
    session.set(user, input.keepSignedIn);
    return user;
  });
}

/* --------------------------------------------------------------- api */

const noExams = (): Promise<never> =>
  mock(() => {
    throw new ApiError(503, 'This is the demo. Online exams work on the real site.');
  });

export const demoApi = {
  auth: {
    login,
    logout: async () => session.set(null),
    me: async () => session.get(),
    forgotPassword: (_username: string): Promise<{ ok: boolean }> =>
      mock(() => {
        throw new ApiError(503, 'This is the demo. No email is sent.');
      }),
    resetPassword: (_token: string, _password: string): Promise<{ ok: boolean }> =>
      mock(() => {
        throw new ApiError(422, 'This is the demo. Passwords cannot be changed.');
      }),
  },

  dashboard: () =>
    mock(() => {
      requireOwner();
      const all = db.students.filter((s) => s.status === 'active');
      const overdue = all.flatMap(duesFor).filter((d) => d.daysOverdue > 0);
      return {
        attendancePct: 86.4,
        activeStudents: all.length,
        collectedMonth: db.receipts.filter((r) => !r.voided).reduce((a, r) => a + r.amount, 0),
        overdueTotal: overdue.reduce((a, d) => a + d.amount, 0),
        feeChart: [
          { month: 'J', lakh: 14.2, current: false },
          { month: 'A', lakh: 21.8, current: false },
          { month: 'S', lakh: 16.4, current: false },
          { month: 'O', lakh: 12.9, current: false },
          { month: 'N', lakh: 16.1, current: false },
          { month: 'D', lakh: 18.45, current: true },
        ],
        overdueCount: overdue.length,
        lowAttendanceCount: all.filter((s) => s.attendancePct < 75).length,
      };
    }),

  batches: {
    list: () =>
      mock((): Batch[] => {
        const u = requireStaff();
        return db.batches.filter((b) => b.isActive && canSeeBatch(u, b.id));
      }),
    all: (page?: string) =>
      mock((): BatchPage => {
        requireOwner();
        return {
          ...paged(db.batches.map(batchDetail).reverse(), page),
          open: db.batches.filter((b) => b.isActive).length,
        };
      }),
    create: (input: BatchInput) =>
      mock((): BatchDetail => {
        requireOwner();
        const data = validBatch(input);
        const b = { ...data, id: 'b' + Date.now(), studentCount: 0, isActive: true };
        db.batches.push({ ...b, canDelete: true });
        return batchDetail(db.batches.at(-1)!);
      }),
    update: (id: string, input: BatchInput) =>
      mock((): BatchDetail => {
        requireOwner();
        const b = db.batches.find((x) => x.id === id) ?? notFound('Batch');
        Object.assign(b, validBatch(input, b));
        db.students.filter((s) => s.batchId === id).forEach((s) => (s.batchName = b.name));
        return batchDetail(b);
      }),
    setStatus: (id: string, isActive: boolean, finishStudents = false) =>
      mock((): BatchDetail => {
        requireOwner();
        const b = db.batches.find((x) => x.id === id) ?? notFound('Batch');
        const active = db.students.filter((s) => s.batchId === id && s.status === 'active');
        if (!isActive && active.length && !finishStudents)
          throw new ApiError(409, `${active.length} active students are still in this batch.`);
        if (!isActive) active.forEach((s) => (s.status = 'left'));
        b.isActive = isActive;
        countStudents();
        return batchDetail(b);
      }),
    remove: (id: string) =>
      mock(() => {
        requireOwner();
        const b = db.batches.find((x) => x.id === id) ?? notFound('Batch');
        if (!batchDetail(b).canDelete)
          throw new ApiError(409, 'This batch has students or records. Close it instead.');
        db.batches.splice(db.batches.indexOf(b), 1);
        return { ok: true };
      }),
  },

  students: {
    list: (filter: { batchId?: string; q?: string; filter?: StudentFilter; page?: string } = {}) =>
      mock((): StudentPage => {
        const u = requireStaff();
        const q = filter.q?.trim().toLowerCase();
        const found = db.students.filter(
          (s) =>
            canSeeBatch(u, s.batchId) &&
            (!filter.batchId || s.batchId === filter.batchId) &&
            (!q ||
              s.name.toLowerCase().includes(q) ||
              s.rollNo.toLowerCase().includes(q) ||
              (u.role === 'owner' && s.parentPhone.includes(q))),
        );
        const is: Record<'all' | StudentFilter, (s: StudentForOwner) => boolean> = {
          all: (s) => s.status === 'active',
          overdue: (s) => is.all(s) && s.feeStatus === 'overdue',
          soon: (s) => is.all(s) && s.feeStatus === 'due-soon',
          low: (s) => is.all(s) && s.attendancePct < 75,
          left: (s) => s.status !== 'active',
        };
        if (u.role !== 'owner')
          return paged(found.filter(is.all).reverse().map(toPublic), filter.page);
        const count = (f: keyof typeof is) => found.filter(is[f]).length;
        return {
          ...paged(found.filter(is[filter.filter ?? 'all']).reverse(), filter.page),
          counts: {
            all: count('all'),
            overdue: count('overdue'),
            soon: count('soon'),
            low: count('low'),
            left: count('left'),
          },
        };
      }),
    tests: (id: string, page?: string) =>
      mock((): Paged<StudentTestResult> => {
        const u = requireStaff();
        const s = db.students.find((x) => x.id === id) ?? notFound('Student');
        if (!canSeeBatch(u, s.batchId))
          throw new ApiError(403, 'This student is not in your batches.');
        const results = latest(db.tests).flatMap((t) => {
          const row = canSeeBatch(u, t.batchId) && t.rows.find((r) => r.studentId === s.id);
          if (!row) return [];
          const { rows: _rows, batchId: _batch, ...test } = t;
          return [{ ...test, marks: row.marks, absent: row.absent }];
        });
        return paged(results, page);
      }),
    get: (id: string) =>
      mock((): Student => {
        const u = requireStaff();
        const s =
          db.students.find((x) => x.id.toLowerCase() === id.toLowerCase()) ?? notFound('Student');
        if (!canSeeBatch(u, s.batchId))
          throw new ApiError(403, 'This student is not in your batches.');
        return u.role === 'owner' ? s : toPublic(s);
      }),
    create: (input: StudentInput) =>
      mock(() => {
        requireOwner();
        const data = validate<ReturnType<typeof studentSchema.parse>>(studentSchema, input);
        if (db.students.some((s) => s.rollNo.toLowerCase() === data.rollNo.toLowerCase()))
          throw new ApiError(422, 'Please fix the highlighted fields.', {
            rollNo: 'This roll number is already used',
          });
        const batch = db.batches.find((b) => b.id === data.batchId) ?? notFound('Batch');
        const s: StudentForOwner = {
          ...namesOf(data),
          id: data.rollNo,
          batchName: batch.name,
          attendancePct: 100,
          status: 'active',
          paid: 0,
          feeStatus: 'on-track',
        };
        refreshFeeStatus(s);
        db.students.push(s);
        db.attendanceHistory[s.id] = [];
        batch.studentCount++;
        return s;
      }),
    update: (id: string, input: StudentUpdateInput) =>
      mock(() => {
        requireOwner();
        const s = db.students.find((x) => x.id === id) ?? notFound('Student');
        const data = validate<StudentUpdate>(studentUpdateSchema(s), input);
        if (
          db.students.some((x) => x !== s && x.rollNo.toLowerCase() === data.rollNo.toLowerCase())
        )
          throw new ApiError(422, 'Please fix the highlighted fields.', {
            rollNo: 'This roll number is already used',
          });
        const batch = db.batches.find((b) => b.id === data.batchId) ?? notFound('Batch');
        Object.assign(s, namesOf(data), { batchName: batch.name });
        countStudents();
        return s;
      }),
    setStatus: (id: string, status: 'active' | 'left') =>
      mock(() => {
        requireOwner();
        const s = db.students.find((x) => x.id === id) ?? notFound('Student');
        s.status = status;
        countStudents();
        return s;
      }),
    remove: (id: string) =>
      mock(() => {
        requireOwner();
        const s = db.students.find((x) => x.id === id) ?? notFound('Student');
        if (s.paid > 0 || db.receipts.some((r) => r.studentId === id))
          throw new ApiError(
            409,
            `${s.name} has fee receipts, which must be kept. Mark the student as left instead.`,
          );
        db.students.splice(db.students.indexOf(s), 1);
        countStudents();
        return { ok: true };
      }),
    /** Bulk import: validates every row, saves nothing unless all rows are fine. */
    importRows: (rows: StudentInput[]) =>
      mock(() => {
        requireOwner();
        if (rows.length > 500) throw new ApiError(422, 'You can import up to 500 rows at a time.');
        return rows.map((r) => demoApi.students._createSync(r));
      }),
    _createSync: (input: StudentInput) => {
      const data = studentSchema.parse(input);
      const batch = db.batches.find((b) => b.id === data.batchId)!;
      const s: StudentForOwner = {
        ...namesOf(data),
        id: data.rollNo,
        batchName: batch.name,
        attendancePct: 100,
        status: 'active',
        paid: 0,
        feeStatus: 'on-track',
      };
      db.students.push(s);
      batch.studentCount++;
      return s;
    },
    rollNumbers: () => mock(() => (requireOwner(), db.students.map((s) => s.rollNo))),
  },

  attendance: {
    get: (batchId: string, date: string) =>
      mock(() => {
        const u = requireStaff();
        if (!canSeeBatch(u, batchId)) throw new ApiError(403, 'This batch is not assigned to you.');
        void date;
        return db.students
          .filter((s) => s.batchId === batchId && s.status === 'active')
          .map((s) => ({
            student: toPublic(s),
            last7: (db.attendanceHistory[s.id] ?? []).slice(-7),
            mark: 'P' as AttendanceMark,
            saved: false,
          }));
      }),
    save: (batchId: string, date: string, marks: Record<string, AttendanceMark>) =>
      mock(() => {
        const u = requireStaff();
        if (!canSeeBatch(u, batchId)) throw new ApiError(403, 'This batch is not assigned to you.');
        const back = daysBetween(date, db.TODAY);
        if (back < 0) throw new ApiError(422, 'Attendance cannot be marked for a future date.');
        if (u.role === 'teacher' && back > 2)
          throw new ApiError(
            403,
            'Teachers can edit attendance only up to 2 days back. Ask the owner.',
          );
        const values = Object.values(marks);
        return {
          present: values.filter((m) => m === 'P').length,
          absent: values.filter((m) => m === 'A').length,
          late: values.filter((m) => m === 'L').length,
          absentIds: Object.keys(marks).filter((k) => marks[k] === 'A'),
        };
      }),
    monthly: (batchId: string, page?: string) =>
      mock((): MonthlyAttendancePage => {
        const u = requireStaff();
        if (!canSeeBatch(u, batchId)) throw new ApiError(403, 'This batch is not assigned to you.');
        const rows = db.students
          .filter((s) => s.batchId === batchId && s.status === 'active')
          .map((s) => {
            const h = db.attendanceHistory[s.id] ?? [];
            const present = h.filter((m) => m !== 'A').length;
            return {
              student: toPublic(s),
              present,
              held: 14,
              pct: Math.round((present / 14) * 100),
            };
          })
          .sort((a, b) => a.pct - b.pct);
        return {
          ...paged(rows, page),
          summary: {
            average: rows.length ? rows.reduce((a, r) => a + r.pct, 0) / rows.length : 0,
            perfect: rows.filter((r) => r.pct === 100).length,
            belowIds: rows.filter((r) => r.pct < 75).map((r) => r.student.id),
          },
        };
      }),
  },

  whatsapp: {
    /** Parents to message, in order. Owner only (contains phone numbers). */
    queue: (kind: 'absent' | 'fees' | 'attendance', studentIds?: string[]) =>
      mock(() => {
        requireOwner();
        let list = db.students.filter((s) => s.status === 'active');
        if (studentIds?.length) list = list.filter((s) => studentIds.includes(s.id));
        else if (kind === 'fees') list = list.filter((s) => s.feeStatus === 'overdue');
        else if (kind === 'attendance') list = list.filter((s) => s.attendancePct < 75);
        else list = list.filter((s) => db.attendanceHistory[s.id]?.at(-1) === 'A');
        return list.map((s) => ({
          studentId: s.id,
          studentName: s.name,
          rollNo: s.rollNo,
          batchName: s.batchName,
          guardianName: s.guardianName,
          phone: s.parentPhone,
          consent: s.whatsappConsent,
          dueAmount: duesFor(s)
            .filter((d) => d.daysOverdue > 0)
            .reduce((a, d) => a + d.amount, 0),
          attendancePct: s.attendancePct,
        }));
      }),
    logSend: (studentId: string, kind: string) =>
      mock(() => ({ studentId, kind, at: new Date().toISOString() })),
  },

  fees: {
    summary: () =>
      mock(() => {
        requireOwner();
        const dues = db.students.filter((s) => s.status === 'active').flatMap(duesFor);
        const left = db.students.filter((s) => s.status === 'left' && s.paid < s.totalFee);
        const overdue = dues.filter((d) => d.daysOverdue > 0);
        const soon = dues.filter((d) => d.daysOverdue <= 0 && d.daysOverdue >= -7);
        return {
          overdueTotal: overdue.reduce((a, d) => a + d.amount, 0),
          overdueCount: overdue.length,
          overdueStudents: new Set(overdue.map((d) => d.studentId)).size,
          dueSoonTotal: soon.reduce((a, d) => a + d.amount, 0),
          dueSoonCount: soon.length,
          collectedMonth: db.receipts.filter((r) => !r.voided).reduce((a, r) => a + r.amount, 0),
          paymentsMonth: db.receipts.filter((r) => !r.voided).length,
          outstanding: dues.reduce((a, d) => a + d.amount, 0),
          leftOwing: left.reduce((a, s) => a + s.totalFee - s.paid, 0),
          leftOwingStudents: left.length,
        };
      }),
    dues: (
      tab: 'overdue' | 'soon' | 'paid',
      filter: { batchId?: string; q?: string; page?: string } = {},
    ) =>
      mock((): Paged<DueItem> => {
        requireOwner();
        const q = filter.q?.trim().toLowerCase();
        const studs = db.students.filter(
          (s) =>
            (!filter.batchId || s.batchId === filter.batchId) &&
            (!q ||
              s.name.toLowerCase().includes(q) ||
              s.rollNo.toLowerCase().includes(q) ||
              s.parentPhone.includes(q)),
        );
        if (tab === 'paid')
          return paged(
            latest(db.receipts)
              .filter((r) => !r.voided && studs.some((s) => s.id === r.studentId))
              .map((r) => ({
                studentId: r.studentId,
                studentName: r.studentName,
                batchName: r.batchName,
                installment: r.installmentLabel,
                dueDate: r.date,
                amount: r.amount,
                daysOverdue: 0,
              })),
            filter.page,
          );
        const dues = studs.filter((s) => s.status === 'active').flatMap(duesFor);
        return paged(
          tab === 'overdue'
            ? dues.filter((d) => d.daysOverdue > 0).sort((a, b) => a.daysOverdue - b.daysOverdue)
            : dues
                .filter((d) => d.daysOverdue <= 0 && d.daysOverdue >= -7)
                .sort((a, b) => b.daysOverdue - a.daysOverdue),
          filter.page,
        );
      }),
    ledger: (studentId: string) =>
      mock(() => {
        requireOwner();
        const s =
          db.students.find((x) => x.id.toLowerCase() === studentId.toLowerCase()) ??
          notFound('Student');
        return {
          student: s,
          installments: installmentsFor(s),
        };
      }),
    updatePlan: (studentId: string, input: InstallmentPlanInput) =>
      mock(() => {
        requireOwner();
        const s =
          db.students.find((x) => x.id.toLowerCase() === studentId.toLowerCase()) ??
          notFound('Student');
        const data = validate<ReturnType<typeof installmentPlanSchema.parse>>(
          installmentPlanSchema,
          input,
        );
        const tooBig = planLimitError(
          data.installments.map((i) => i.amount),
          installmentsFor(s).map((i) => i.amount),
        );
        if (tooBig)
          throw new ApiError(422, 'Please fix the highlighted fields.', { installments: tooBig });
        const total = data.installments.reduce((a, i) => a + i.amount, 0);
        if (total < s.paid)
          throw new ApiError(422, 'Please fix the highlighted fields.', {
            installments: `The plan totals less than the ₹${s.paid.toLocaleString('en-IN')} already paid`,
          });
        plans[s.id] = [...data.installments]
          .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
          .map((i, n) => ({ no: n + 1, amount: i.amount, dueDate: i.dueDate }));
        s.totalFee = total;
        refreshFeeStatus(s);
        return {
          student: s,
          installments: installmentsFor(s),
        };
      }),
    recordPayment: (studentId: string, input: PaymentInput, _requestKey?: string) =>
      mock((): Receipt => {
        requireOwner();
        const s = db.students.find((x) => x.id === studentId) ?? notFound('Student');
        const data = validate<ReturnType<typeof paymentSchema.parse>>(paymentSchema, input);
        const balance = s.totalFee - s.paid;
        if (data.amount > balance)
          throw new ApiError(422, 'Please fix the highlighted fields.', {
            amount: `Amount is more than the balance of ₹${balance.toLocaleString('en-IN')}`,
          });
        if (daysBetween(data.date, db.TODAY) < 0)
          throw new ApiError(422, 'Please fix the highlighted fields.', {
            date: 'Payment date cannot be in the future',
          });
        s.paid += data.amount;
        refreshFeeStatus(s);
        const next = installmentsFor(s).find((i) => i.paid < i.amount);
        const r: Receipt = {
          no: db.nextReceiptNo(),
          studentId: s.id,
          studentName: s.name,
          rollNo: s.rollNo,
          batchName: s.batchName,
          amount: data.amount,
          mode: data.mode,
          reference: data.reference,
          date: data.date,
          installmentLabel: next ? `Inst ${next.no} of ${installmentsFor(s).length}` : 'Fully paid',
          totalFee: s.totalFee,
          paidToDate: s.paid,
        };
        db.receipts.unshift(r);
        return r;
      }),
  },

  receipts: {
    list: ({ q = '', studentId, page }: { q?: string; studentId?: string; page?: string } = {}) =>
      mock(() => {
        requireOwner();
        const t = q.trim().toLowerCase();
        return paged(
          latest(db.receipts).filter(
            (r) =>
              (!studentId || r.studentId === studentId) &&
              (!t ||
                r.no.toLowerCase().includes(t) ||
                r.studentName.toLowerCase().includes(t) ||
                r.rollNo.toLowerCase().includes(t)),
          ),
          page,
        );
      }),
    get: (no: string) =>
      mock(() => {
        requireOwner();
        return (
          db.receipts.find((r) => r.no.toLowerCase() === no.toLowerCase()) ?? notFound('Receipt')
        );
      }),
    void: (no: string, reason: string) =>
      mock(() => {
        requireOwner();
        if (reason.trim().length < 3)
          throw new ApiError(422, 'Please fix the highlighted fields.', {
            reason: 'Give a reason',
          });
        const r = db.receipts.find((x) => x.no === no) ?? notFound('Receipt');
        if (r.voided) throw new ApiError(409, 'This receipt is already void.');
        r.voided = true;
        r.voidReason = reason.trim();
        const s = db.students.find((x) => x.id === r.studentId);
        if (s) {
          s.paid -= r.amount;
          refreshFeeStatus(s);
        }
        return r;
      }),
  },

  tests: {
    list: (page?: string) =>
      mock(() => {
        const u = requireStaff();
        return paged(
          latest(db.tests).filter((t) => canSeeBatch(u, t.batchId)),
          page,
        );
      }),
    get: (id: string) =>
      mock(() => {
        const u = requireStaff();
        const t = db.tests.find((x) => x.id === id) ?? notFound('Test');
        if (!canSeeBatch(u, t.batchId))
          throw new ApiError(403, 'This test is not in your batches.');
        return structuredClone(t);
      }),
    create: (input: TestInput) =>
      mock(() => {
        const u = requireStaff();
        const data = validate<ReturnType<typeof testSchema.parse>>(testSchema, input);
        if (!canSeeBatch(u, data.batchId))
          throw new ApiError(403, 'This batch is not assigned to you.');
        const t = {
          ...data,
          id: 't' + (db.tests.length + 1),
          rows: db.students
            .filter((s) => s.batchId === data.batchId && s.status === 'active')
            .map((s) => ({
              studentId: s.id,
              name: s.name,
              rollNo: s.rollNo,
              marks: null,
              absent: false,
            })),
        };
        db.tests.unshift(t);
        return t;
      }),
    saveMarks: (id: string, marks: Record<string, number | null>, cleared: string[] = []) =>
      mock(() => {
        const u = requireStaff();
        const t = db.tests.find((x) => x.id === id) ?? notFound('Test');
        if (!canSeeBatch(u, t.batchId))
          throw new ApiError(403, 'This test is not in your batches.');
        for (const [sid, m] of Object.entries(marks)) {
          if (m !== null && (m < 0 || m > t.maxMarks))
            throw new ApiError(422, `Marks must be between 0 and ${t.maxMarks}.`);
          const row = t.rows.find((r) => r.studentId === sid);
          if (row) Object.assign(row, { marks: m, absent: m === null });
        }
        for (const row of t.rows)
          if (cleared.includes(row.studentId)) Object.assign(row, { marks: null, absent: false });
        return structuredClone(t);
      }),
  },

  /** Exams need the real server (PINs, the clock, pictures), so the demo only shows the empty list. */
  exams: {
    list: (page?: string) => mock(() => paged<ExamSummary>([], page)),
    get: (_id: string): Promise<ExamDetail> => noExams(),
    create: (_input: ExamInput): Promise<ExamDetail> => noExams(),
    update: (_id: string, _input: ExamUpdateInput): Promise<ExamDetail> => noExams(),
    remove: (_id: string): Promise<{ ok: boolean }> => noExams(),
    saveQuestion: (_id: string, _qid: string, _input: ExamQuestionInput): Promise<ExamQuestion> =>
      noExams(),
    setImage: (_id: string, _qid: string, _data: string | null): Promise<ExamQuestion> => noExams(),
    saveKey: (_id: string, _answers: { no: number; answer: string }[]): Promise<ExamDetail> =>
      noExams(),
    candidates: (_id: string): Promise<ExamCandidate[]> => noExams(),
    resetPin: (_id: string, _candidateId: string): Promise<{ pin: string }> => noExams(),
    start: (_id: string): Promise<ExamDetail> => noExams(),
    end: (_id: string): Promise<ExamDetail> => noExams(),
    addTime: (_id: string, _minutes: number, _candidateId?: string): Promise<{ changed: number }> =>
      noExams(),
    release: (_id: string, _released: boolean): Promise<ExamDetail> => noExams(),
    results: (_id: string): Promise<ExamResults> => noExams(),
  },

  enquiries: {
    list: (query: { tab?: EnquiryTab; source?: string; q?: string; page?: string } = {}) =>
      mock((): EnquiryPage => {
        requireOwner();
        const inTab = (e: Enquiry, tab: EnquiryTab) =>
          tab === 'today'
            ? e.nextFollowUp <= db.daysFromToday(0) &&
              e.stage !== 'Admitted' &&
              e.stage !== 'Not interested'
            : e.stage === tab;
        const { tab, source } = query;
        const q = query.q?.trim().toLowerCase();
        const rows = db.enquiries.filter(
          (e) =>
            (!tab || inTab(e, tab)) &&
            (!source || e.source === source) &&
            (!q || e.name.toLowerCase().includes(q) || e.phone.includes(q)),
        );
        const counts = { all: db.enquiries.length } as EnquiryPage['counts'];
        for (const t of ENQUIRY_TABS) counts[t] = db.enquiries.filter((e) => inTab(e, t)).length;
        return { ...paged(rows, query.page), counts };
      }),
    create: (input: EnquiryInput) =>
      mock(() => {
        requireOwner();
        const data = validate<ReturnType<typeof enquirySchema.parse>>(enquirySchema, input);
        if (db.enquiries.some((e) => e.phone === data.phone && e.stage !== 'Not interested'))
          throw new ApiError(422, 'Please fix the highlighted fields.', {
            phone: 'An open enquiry with this number already exists',
          });
        const { firstName, surname, parentFirstName, parentSurname, ...rest } = data;
        const e = {
          ...rest,
          name: fullName(firstName, surname),
          parentName: fullName(parentFirstName, parentSurname),
          id: 'e' + (db.enquiries.length + 1),
          stage: 'New' as const,
        };
        db.enquiries.unshift(e);
        return e;
      }),
    get: (id: string) =>
      mock(() => (requireOwner(), db.enquiries.find((e) => e.id === id) ?? notFound('Enquiry'))),
    update: (id: string, input: EnquiryUpdateInput) =>
      mock(() => {
        requireOwner();
        const e = db.enquiries.find((x) => x.id === id) ?? notFound('Enquiry');
        const data = validate<ReturnType<typeof enquiryUpdateSchema.parse>>(
          enquiryUpdateSchema,
          input,
        );
        Object.assign(e, data);
        return { ...e };
      }),
  },

  staff: {
    list: (page?: string) => mock(() => (requireOwner(), paged([...db.staff].reverse(), page))),
    create: (input: StaffInput) =>
      mock(() => {
        requireOwner();
        const data = validate<ReturnType<typeof staffSchema.parse>>(staffSchema, input);
        if (db.staff.some((s) => s.mobile === data.mobile))
          throw new ApiError(422, 'Please fix the highlighted fields.', {
            mobile: 'A staff member with this mobile already exists',
          });
        const { firstName, surname, ...rest } = data;
        const s = {
          ...rest,
          name: fullName(firstName, surname),
          id: 'u' + Date.now(),
          lastSignIn: 'Never',
          status: 'Invite pending' as const,
        };
        db.staff.push(s);
        return { staff: s, pin: String(1000 + Math.floor(Math.random() * 9000)) };
      }),
    setStatus: (id: string, status: 'Active' | 'Revoked') =>
      mock(() => {
        requireOwner();
        const s = db.staff.find((x) => x.id === id) ?? notFound('Staff member');
        s.status = status;
        return s;
      }),
    resetPin: (id: string) =>
      mock(() => {
        requireOwner();
        db.staff.find((x) => x.id === id) ?? notFound('Staff member');
        return { pin: String(1000 + Math.floor(Math.random() * 9000)) };
      }),
  },

  finance: {
    month: () =>
      mock(() => {
        requireOwner();
        const collected = 1_845_000;
        const sum = (xs: typeof db.expenses) => xs.reduce((a, e) => a + e.amount, 0);
        const salaries = sum(db.expenses.filter((e) => e.category === 'Salary'));
        const other = sum(db.expenses.filter((e) => e.category !== 'Salary'));
        const byCategory = new Map<string, number>();
        db.expenses.forEach((e) =>
          byCategory.set(e.category, (byCategory.get(e.category) ?? 0) + e.amount),
        );
        return {
          collected,
          salaries,
          other,
          unpaid: sum(db.expenses.filter((e) => !e.paid)),
          profit: collected - salaries - other,
          byCategory: [...byCategory.entries()]
            .map(([category, amount]) => ({ category, amount }))
            .sort((a, b) => b.amount - a.amount),
        };
      }),
    entries: ({ filter, page }: { filter?: ExpenseFilter; page?: string } = {}) =>
      mock(() => {
        requireOwner();
        const rows = latest(db.expenses).filter(
          (e) => !filter || (filter === 'salary') === (e.category === 'Salary'),
        );
        return paged(rows, page);
      }),
    addExpense: (input: ExpenseInput) =>
      mock(() => {
        requireOwner();
        const data = validate<ReturnType<typeof expenseSchema.parse>>(expenseSchema, input);
        if (daysBetween(data.date, db.TODAY) < 0)
          throw new ApiError(422, 'Please fix the highlighted fields.', {
            date: 'Date cannot be in the future',
          });
        const e = { ...data, id: 'x' + Date.now() };
        db.expenses.unshift(e);
        return e;
      }),
    payExpense: (id: string, input: ExpensePayInput) =>
      mock(() => {
        requireOwner();
        const data = validate<ReturnType<typeof expensePaySchema.parse>>(expensePaySchema, input);
        if (daysBetween(data.date, db.TODAY) < 0)
          throw new ApiError(422, 'Please fix the highlighted fields.', {
            date: 'Date cannot be in the future',
          });
        const e = db.expenses.find((x) => x.id === id) ?? notFound('Entry');
        if (e.paid) throw new ApiError(409, 'This entry is already paid.');
        Object.assign(e, { paid: true, date: data.date, mode: data.mode });
        return { ...e };
      }),
  },

  reports: {
    get: (key: ReportKey, query: ReportQuery) =>
      mock((): ReportTable => {
        requireOwner();
        const q = validate<ReturnType<typeof reportQuerySchema.parse>>(reportQuerySchema, query);
        const table = buildDemoReport(key, q, installmentsFor);
        exported.unshift({
          ...q,
          id: exported.length + 1,
          key,
          subtitle: table.subtitle,
          at: table.generatedAt,
        });
        return table;
      }),
    exports: (page?: string) => mock(() => (requireOwner(), paged(exported, page))),
  },

  parent: {
    overview: () =>
      mock(() => {
        const u = me();
        if (u.role !== 'parent' || !u.studentId)
          throw new ApiError(403, 'You do not have access to this.');
        const s = db.students.find((x) => x.id === u.studentId) ?? notFound('Student');
        const tests = db.tests
          .filter((t) => t.batchId === s.batchId)
          .map((t) => {
            const own = t.rows.find((r) => r.studentId === s.id);
            const marks = own?.marks ?? null;
            const absent = own?.absent ?? false;
            const scored = t.rows.filter((r) => r.marks !== null).map((r) => r.marks as number);
            const rank = marks === null ? null : scored.filter((m) => m > marks).length + 1;
            const avg = scored.length ? scored.reduce((a, b) => a + b, 0) / scored.length : 0;
            return {
              id: t.id,
              name: t.name,
              subject: t.subject,
              date: t.date,
              maxMarks: t.maxMarks,
              marks,
              absent,
              rank,
              of: scored.length,
              avg,
            };
          });
        return {
          student: s,
          history: db.attendanceHistory[s.id] ?? [],
          installments: installmentsFor(s),
          receipts: db.receipts.filter((r) => r.studentId === s.id && !r.voided),
          tests,
        };
      }),
  },
};
