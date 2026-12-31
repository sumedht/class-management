import { z } from 'zod';

/* ------------------------------------------------------------------ */
/* Roles                                                               */
/* ------------------------------------------------------------------ */

export const ROLES = ['owner', 'teacher'] as const;
export type Role = (typeof ROLES)[number];

/* ------------------------------------------------------------------ */
/* Shared field rules                                                  */
/* ------------------------------------------------------------------ */

/** Indian mobile: exactly 10 digits. Accepts optional +91 / spaces in input. */
/** Longest name, and longest surname, of a person (student, parent, staff). */
export const NAME_MAX = 20;
/** Fees, installments and payments: at most 6 digits, ₹9,99,999. */
export const FEE_DIGITS = 6;
export const FEE_MAX = 10 ** FEE_DIGITS - 1;
/** Rent or a salary bill can be larger than one student's fee. */
export const EXPENSE_DIGITS = 7;
/** Longest text in each of the other fields. The forms stop typing at the same length. */
export const TEXT_MAX = {
  rollNo: 20,
  batch: 30,
  course: 30,
  subject: 30,
  test: 50,
  reference: 30,
  description: 60,
  reason: 100,
  username: 40,
  password: 100,
} as const;

export const indianMobile = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s-]/g, '').replace(/^\+?91(?=\d{10}$)/, ''))
  .pipe(z.string().regex(/^\d{10}$/, 'Mobile number must be exactly 10 digits'));

/**
 * Whole rupees. Accepts a number, or text the way people type or copy it from Excel:
 * "90000", "90,000", "₹90,000", "90000.00". Anything else ("1e5", "90k") is refused, never guessed.
 */
export const rupees = z
  .union([
    z.number(),
    z
      .string()
      .transform((v) => v.replace(/^\s*(₹|rs\.?)/i, '').replace(/[\s,]/g, ''))
      .transform((v) => (/^-?\d+(\.\d+)?$/.test(v) ? Number(v) : NaN)),
  ])
  .pipe(
    z
      .number({ error: 'Enter an amount' })
      .int('Use whole rupees')
      .positive('Amount must be more than ₹0')
      .max(10_000_000, 'Amount looks too large'),
  );

const tooManyDigits = (n: number) => `Use at most ${n} digits`;
/** An amount in a student's fees. */
export const feeRupees = rupees.refine((v) => v <= FEE_MAX, tooManyDigits(FEE_DIGITS));
const expenseRupees = rupees.refine((v) => v < 10 ** EXPENSE_DIGITS, tooManyDigits(EXPENSE_DIGITS));

const requiredText = (label: string, max: number) =>
  z
    .string()
    .trim()
    .min(1, `${label} is required`)
    .max(max, `${label} can be at most ${max} characters`);

/** Letters in any script (Marathi too), with spaces, dots, apostrophes and dashes. */
const personName = (label: string) =>
  z
    .string()
    .transform((v) => v.trim().replace(/\s+/g, ' '))
    .pipe(
      requiredText(label, NAME_MAX).refine(
        (v) => !v || /^\p{L}[\p{L}\p{M}\u200c\u200d .'’-]*$/u.test(v),
        `${label} can have letters only`,
      ),
    );

export const fullName = (first: string, surname: string) => `${first} ${surname}`.trim();

/**
 * Splits a full name for editing. `surname` is what was saved with it; names saved before there
 * was a surname field have none, and their last word is taken as the surname.
 */
export function splitName(full: string, surname?: string) {
  const name = full.trim();
  const at =
    surname && name.endsWith(` ${surname}`)
      ? name.length - surname.length - 1
      : name.lastIndexOf(' ');
  return at < 0
    ? { first: name, surname: '' }
    : { first: name.slice(0, at).trim(), surname: name.slice(at + 1) };
}

/**
 * For editing: a value saved before a limit existed is accepted while it stays unchanged, so the
 * other fields can still be corrected. A changed value must follow the rule.
 */
const orUnchanged = (old: string, rule: z.ZodType<string, string>) =>
  z.string().transform((v, ctx) => {
    if (v.trim() === old) return old;
    const r = rule.safeParse(v);
    if (r.success) return r.data;
    ctx.addIssue({ code: 'custom', message: r.error.issues[0]!.message });
    return z.NEVER;
  });

/** A real calendar day. Years outside 2010-2100 are typing slips such as 0026. */
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date')
  .refine((v) => {
    const d = new Date(v + 'T00:00:00Z');
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, 'This date does not exist')
  .refine((v) => v >= '2010-01-01' && v <= '2100-12-31', 'Check the year');

/* ------------------------------------------------------------------ */
/* Switches                                                            */
/* ------------------------------------------------------------------ */

/**
 * WhatsApp reminders to parents (absence, fees, low attendance). OFF: the screens show no
 * reminder buttons and the server refuses to build a reminder list, so nobody can be messaged.
 * Turn on only when the owner asks for it.
 */
export const REMINDERS_ENABLED: boolean = false;

/* ------------------------------------------------------------------ */
/* Forms (shared with the future API so both sides validate the same) */
/* ------------------------------------------------------------------ */

export const loginSchema = z.object({
  username: requiredText('Username or mobile number', TEXT_MAX.username),
  password: z
    .string()
    .min(1, 'Password is required')
    .max(TEXT_MAX.password, 'Password is too long'),
  keepSignedIn: z.boolean(),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const studentSchema = z.object({
  firstName: personName('Name'),
  surname: personName('Surname'),
  batchId: z.string().min(1, 'Pick a batch'),
  // The form shows it in capitals, so it is saved in capitals.
  rollNo: requiredText('Roll number', TEXT_MAX.rollNo)
    .refine(
      (v) => !v || /^[A-Za-z0-9][A-Za-z0-9/-]*$/.test(v),
      'Use letters, digits and dashes only',
    )
    .transform((v) => v.toUpperCase()),
  guardianFirstName: personName('Parent name'),
  guardianSurname: personName('Parent surname'),
  parentPhone: indianMobile,
  totalFee: feeRupees,
  whatsappConsent: z.boolean(),
});
export type StudentInput = z.input<typeof studentSchema>;

/** Correcting a student. Fees change only through the installment plan and payments. */
export const studentUpdateSchema = (
  old: Pick<StudentForOwner, 'name' | 'surname' | 'rollNo' | 'guardianName' | 'guardianSurname'>,
) => {
  const own = splitName(old.name, old.surname);
  const parent = splitName(old.guardianName, old.guardianSurname);
  return z.object({
    firstName: orUnchanged(own.first, studentSchema.shape.firstName),
    surname: orUnchanged(own.surname, studentSchema.shape.surname),
    batchId: studentSchema.shape.batchId,
    rollNo: orUnchanged(old.rollNo, studentSchema.shape.rollNo),
    guardianFirstName: orUnchanged(parent.first, studentSchema.shape.guardianFirstName),
    guardianSurname: orUnchanged(parent.surname, studentSchema.shape.guardianSurname),
    parentPhone: indianMobile,
  });
};
export type StudentUpdate = z.output<ReturnType<typeof studentUpdateSchema>>;
export type StudentUpdateInput = z.input<ReturnType<typeof studentUpdateSchema>>;

export const batchSchema = z.object({
  name: requiredText('Batch name', TEXT_MAX.batch),
  course: requiredText('Course', TEXT_MAX.course),
  academicYear: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}$/, 'Write the year like 2026-27')
    .refine((v) => (Number(v.slice(0, 4)) + 1) % 100 === Number(v.slice(5)), {
      message: 'Write the year like 2026-27',
    }),
  rollPrefix: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .pipe(z.string().regex(/^[A-Z0-9]{2,12}$/, 'Use 2-12 letters and digits, e.g. KC11A')),
});
export type BatchInput = z.input<typeof batchSchema>;
export const batchUpdateSchema = (old: { name: string; course: string }) =>
  batchSchema.extend({
    name: orUnchanged(old.name, batchSchema.shape.name),
    course: orUnchanged(old.course, batchSchema.shape.course),
  });

export const newPasswordSchema = z
  .string()
  .min(8, 'Use at least 8 characters')
  .max(TEXT_MAX.password, 'Password is too long');
export const resetPasswordSchema = z.object({
  token: z.string().min(20, 'This link is not valid').max(200, 'This link is not valid'),
  password: newPasswordSchema,
});

export const PAYMENT_MODES = ['Cash', 'UPI', 'Bank Transfer', 'Cheque'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

export const paymentSchema = z
  .object({
    amount: feeRupees,
    mode: z.enum(PAYMENT_MODES),
    date: isoDate,
    reference: z
      .string()
      .trim()
      .max(TEXT_MAX.reference, `Use at most ${TEXT_MAX.reference} characters`),
  })
  .refine((p) => p.mode === 'Cash' || p.mode === 'UPI' || p.reference.length > 0, {
    path: ['reference'],
    message: 'Reference number is required for bank transfer and cheque',
  })
  .refine((p) => p.mode !== 'Cheque' || !p.reference || /^\d{6}$/.test(p.reference), {
    path: ['reference'],
    message: 'Cheque number is 6 digits',
  });
export const voidReason = z
  .string()
  .trim()
  .min(3, 'Give a reason (at least 3 characters)')
  .max(TEXT_MAX.reason, `Use at most ${TEXT_MAX.reason} characters`);
export type PaymentInput = z.input<typeof paymentSchema>;

export const ENQUIRY_SOURCES = ['Walk-in', 'Website', 'Referral', 'Instagram', 'Pamphlet'] as const;
export const ENQUIRY_STAGES = [
  'New',
  'Follow-up',
  'Demo class',
  'Admitted',
  'Not interested',
] as const;
export type EnquirySource = (typeof ENQUIRY_SOURCES)[number];
export type EnquiryStage = (typeof ENQUIRY_STAGES)[number];

export const enquirySchema = z.object({
  firstName: personName('Name'),
  surname: personName('Surname'),
  parentFirstName: personName('Parent name'),
  parentSurname: personName('Parent surname'),
  phone: indianMobile,
  courseInterest: requiredText('Course interest', TEXT_MAX.course),
  source: z.enum(ENQUIRY_SOURCES),
  nextFollowUp: isoDate,
});
export type EnquiryInput = z.input<typeof enquirySchema>;

export const STAFF_ROLES = ['Teacher', 'Front desk'] as const;
export const staffSchema = z.object({
  firstName: personName('Name'),
  surname: personName('Surname'),
  mobile: indianMobile,
  role: z.enum(STAFF_ROLES),
  subject: z.string().trim().max(TEXT_MAX.subject, `Use at most ${TEXT_MAX.subject} characters`),
  batchIds: z.array(z.string()).min(1, 'Assign at least one batch'),
});
export type StaffInput = z.input<typeof staffSchema>;

export const EXPENSE_CATEGORIES = [
  'Salary',
  'Rent',
  'Electricity',
  'Marketing',
  'Printing',
  'Internet',
  'Misc',
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const expenseSchema = z.object({
  description: requiredText('Description', TEXT_MAX.description),
  category: z.enum(EXPENSE_CATEGORIES),
  amount: expenseRupees,
  date: isoDate,
  mode: z.enum(PAYMENT_MODES),
  /** false = owed but not paid yet (for example a pending salary). */
  paid: z.boolean().default(true),
});
export type ExpenseInput = z.input<typeof expenseSchema>;

/** Marking an unpaid entry as paid. */
export const expensePaySchema = z.object({
  date: isoDate,
  mode: z.enum(PAYMENT_MODES),
});
export type ExpensePayInput = z.input<typeof expensePaySchema>;

/** Changing an enquiry's stage and next follow-up. */
export const enquiryUpdateSchema = z.object({
  stage: z.enum(ENQUIRY_STAGES),
  nextFollowUp: isoDate,
});
export type EnquiryUpdateInput = z.input<typeof enquiryUpdateSchema>;

/** A student's whole installment plan, replaced in one go. Payments are re-applied oldest first. */
export const installmentPlanSchema = z.object({
  installments: z
    .array(z.object({ dueDate: isoDate, amount: rupees }))
    .min(1, 'Keep at least one installment')
    .max(24, 'Use at most 24 installments'),
});
export type InstallmentPlanInput = z.input<typeof installmentPlanSchema>;

/**
 * The 6-digit limit for a plan. Amounts and a total that were already saved above it may stay,
 * so an old plan can still be changed. Returns the problem, or null.
 */
export function planLimitError(next: number[], old: number[]) {
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  if (next.some((a) => a > FEE_MAX && !old.includes(a)))
    return `Each installment can be at most ${formatINR(FEE_MAX)}`;
  if (sum(next) > Math.max(FEE_MAX, sum(old)))
    return `The total fee can be at most ${formatINR(FEE_MAX)}`;
  return null;
}

export const testSchema = z.object({
  name: requiredText('Test name', TEXT_MAX.test),
  subject: requiredText('Subject', TEXT_MAX.subject),
  batchId: z.string().min(1, 'Pick a batch'),
  date: isoDate,
  maxMarks: z.coerce
    .number({ error: 'Enter a number' })
    .int('Use a whole number')
    .min(1, 'Max marks must be at least 1')
    .max(1000, 'Max marks can be at most 1000'),
});
export type TestInput = z.input<typeof testSchema>;

/* ------------------------------------------------------------------ */
/* API data types (the mock layer returns these; the real API will)   */
/* ------------------------------------------------------------------ */

export type AttendanceMark = 'P' | 'A' | 'L';

/** Parents get a read-only portal; they are not staff. */
export type AppRole = Role | 'parent';

export interface SessionUser {
  id: string;
  name: string;
  initials: string;
  role: AppRole;
  /** Set for parents: the child whose data they can see. */
  studentId?: string;
  subject?: string;
  batchIds: string[];
}

/** Every list is loaded this many records at a time, newest first. */
export const PAGE_SIZE = 10;

/** One page of a list. `total` counts every record that matches the search and filters. */
export interface Paged<T> {
  items: T[];
  total: number;
  /** Starts at 1. */
  page: number;
  pageSize: number;
}

export interface Batch {
  id: string;
  name: string;
  course: string;
  /** Active students. */
  studentCount: number;
  /** Roll numbers of new students start with this. */
  rollPrefix: string;
}

/** What the owner's Batches screen shows, closed batches included. */
export interface BatchDetail extends Batch {
  academicYear: string;
  isActive: boolean;
  /** Nothing was ever recorded for it, so it can be deleted. */
  canDelete: boolean;
}

/** The owner's Batches screen: one page, plus how many batches are open in all. */
export interface BatchPage extends Paged<BatchDetail> {
  open: number;
}

/** Fields a teacher may see. */
export interface StudentPublic {
  id: string;
  name: string;
  rollNo: string;
  batchId: string;
  batchName: string;
  attendancePct: number;
  status: 'active' | 'left';
}

/** Owner-only fields (fees and parent contact). Never sent to teachers. */
export interface StudentPrivate {
  /** Set when the name was saved with a separate surname; `name` is always the full name. */
  surname?: string;
  guardianSurname?: string;
  guardianName: string;
  parentPhone: string;
  totalFee: number;
  paid: number;
  feeStatus: 'on-track' | 'paid' | 'overdue' | 'due-soon';
  whatsappConsent: boolean;
}

export type StudentForOwner = StudentPublic & StudentPrivate;
export type Student = StudentPublic | StudentForOwner;

export function hasFeeFields(s: Student): s is StudentForOwner {
  return 'totalFee' in s;
}

export const STUDENT_FILTERS = ['overdue', 'soon', 'low', 'left'] as const;
export type StudentFilter = (typeof STUDENT_FILTERS)[number];

export interface StudentPage extends Paged<Student> {
  /** Owner only: how many students match the batch and search, for each filter chip. */
  counts?: Record<'all' | StudentFilter, number>;
}

export interface Installment {
  no: number;
  amount: number;
  dueDate: string;
  paid: number;
}

export interface DueItem {
  studentId: string;
  studentName: string;
  batchName: string;
  installment: string;
  dueDate: string;
  amount: number;
  daysOverdue: number;
}

export interface Receipt {
  no: string;
  studentId: string;
  studentName: string;
  rollNo: string;
  batchName: string;
  amount: number;
  mode: PaymentMode;
  reference: string;
  date: string;
  installmentLabel: string;
  totalFee: number;
  paidToDate: number;
  voided?: boolean;
  voidReason?: string;
}

export interface TestResultRow {
  studentId: string;
  name: string;
  rollNo: string;
  /** null when absent or not entered yet; `absent` tells which. */
  marks: number | null;
  absent: boolean;
}

export interface Test {
  id: string;
  name: string;
  subject: string;
  batchId: string;
  date: string;
  maxMarks: number;
  rows: TestResultRow[];
}

/** One student's line in a test, for the student profile. */
export interface StudentTestResult {
  id: string;
  name: string;
  subject: string;
  date: string;
  maxMarks: number;
  marks: number | null;
  absent: boolean;
}

export const ENQUIRY_TABS = ['today', ...ENQUIRY_STAGES] as const;
export type EnquiryTab = (typeof ENQUIRY_TABS)[number];

export interface EnquiryPage extends Paged<Enquiry> {
  /** Every enquiry, whatever the search and filters. `today`: open follow-ups due by today. */
  counts: Record<'all' | EnquiryTab, number>;
}

export interface Enquiry {
  id: string;
  name: string;
  parentName: string;
  phone: string;
  courseInterest: string;
  source: EnquirySource;
  stage: EnquiryStage;
  nextFollowUp: string;
}

export interface StaffMember {
  id: string;
  name: string;
  mobile: string;
  role: (typeof STAFF_ROLES)[number];
  subject: string;
  batchIds: string[];
  lastSignIn: string;
  status: 'Active' | 'Invite pending' | 'Revoked';
}

export interface Expense {
  id: string;
  date: string;
  description: string;
  category: ExpenseCategory;
  mode: PaymentMode;
  amount: number;
  paid: boolean;
}

/* ------------------------------------------------------------------ */
/* Screen responses (what each /api/v1 endpoint returns)              */
/* ------------------------------------------------------------------ */

/** Money in API responses is whole rupees; the database stores paise. */
export interface DashboardData {
  attendancePct: number;
  activeStudents: number;
  collectedMonth: number;
  overdueTotal: number;
  feeChart: { month: string; lakh: number; current: boolean }[];
  overdueCount: number;
  lowAttendanceCount: number;
}

export interface AttendanceRow {
  student: StudentPublic;
  /** Marks before the chosen date, oldest first. */
  last7: AttendanceMark[];
  /** Saved mark for the chosen date, or 'P' when not marked yet. */
  mark: AttendanceMark;
  saved: boolean;
}

export interface AttendanceSaveResult {
  present: number;
  absent: number;
  late: number;
  absentIds: string[];
}

export interface MonthlyAttendanceRow {
  student: StudentPublic;
  present: number;
  held: number;
  pct: number;
}

export interface MonthlyAttendancePage extends Paged<MonthlyAttendanceRow> {
  /** Over every active student of the batch. */
  summary: { average: number; perfect: number; belowIds: string[] };
}

export interface WaRecipient {
  studentId: string;
  studentName: string;
  rollNo: string;
  batchName: string;
  guardianName: string;
  phone: string;
  consent: boolean;
  dueAmount: number;
  attendancePct: number;
}

export interface FeeSummary {
  overdueTotal: number;
  overdueCount: number;
  overdueStudents: number;
  dueSoonTotal: number;
  dueSoonCount: number;
  collectedMonth: number;
  paymentsMonth: number;
  /** Everything active students still owe, whatever the due date. */
  outstanding: number;
  /** Still owed by students marked as left. Not part of the other totals. */
  leftOwing: number;
  leftOwingStudents: number;
}

export interface Ledger {
  student: StudentForOwner;
  installments: Installment[];
}

export interface FinanceMonth {
  collected: number;
  salaries: number;
  other: number;
  /** Owed but not paid yet (pending salaries), including earlier months. */
  unpaid: number;
  profit: number;
  byCategory: { category: string; amount: number }[];
}

export const EXPENSE_FILTERS = ['salary', 'expense'] as const;
export type ExpenseFilter = (typeof EXPENSE_FILTERS)[number];

/* ------------------------------------------------------------------ reports */

export const REPORT_KEYS = [
  'fees',
  'dues',
  'attendance',
  'tests',
  'enquiries',
  'pnl',
  'students',
  'receipts',
] as const;
export type ReportKey = (typeof REPORT_KEYS)[number];
export type ReportFormat = 'Excel' | 'PDF';

export const REPORTS: Record<
  ReportKey,
  { name: string; desc: string; pdf: boolean; byBatch: boolean; byDate: boolean }
> = {
  fees: {
    name: 'Fee collection',
    desc: 'Every payment with receipt no, mode and batch',
    pdf: true,
    byBatch: true,
    byDate: true,
  },
  dues: {
    name: 'Outstanding dues',
    desc: 'Unpaid installments due by the end date, per student',
    pdf: true,
    byBatch: true,
    byDate: true,
  },
  attendance: {
    name: 'Attendance register',
    desc: 'Classes held, present, late, absent and % per student',
    pdf: true,
    byBatch: true,
    byDate: true,
  },
  tests: {
    name: 'Test results',
    desc: 'Marks and rank for each test',
    pdf: true,
    byBatch: true,
    byDate: true,
  },
  enquiries: {
    name: 'Enquiry conversion',
    desc: 'Leads by source, stage and admission rate',
    pdf: true,
    byBatch: false,
    byDate: true,
  },
  pnl: {
    name: 'Profit & loss',
    desc: 'Fees minus salaries and expenses, by month',
    pdf: true,
    byBatch: false,
    byDate: true,
  },
  students: {
    name: 'Student master list',
    desc: 'Roll no, batch, parent contact, fee plan',
    pdf: false,
    byBatch: true,
    byDate: false,
  },
  receipts: {
    name: 'Receipt register',
    desc: 'Numbered receipt log for your CA',
    pdf: true,
    byBatch: true,
    byDate: true,
  },
};

export const reportQuerySchema = z
  .object({
    from: isoDate,
    to: isoDate,
    batchId: z.string().optional(),
    format: z.enum(['Excel', 'PDF']),
  })
  .refine((q) => q.from <= q.to, { path: ['from'], message: 'Start date must be before end date' });
export type ReportQuery = z.input<typeof reportQuerySchema>;

export type ReportCell = string | number | null;
export interface ReportColumn {
  key: string;
  label: string;
  type: 'text' | 'money' | 'date' | 'number' | 'pct';
}
/** A report as a plain table. The web app turns it into the Excel or PDF file. */
export interface ReportTable {
  key: ReportKey;
  title: string;
  /** e.g. "1 Dec 2026 – 31 Dec 2026 · All batches" */
  subtitle: string;
  columns: ReportColumn[];
  rows: Record<string, ReportCell>[];
  /** Sums shown in a bold last row, keyed like the columns. */
  totals?: Record<string, ReportCell>;
  generatedAt: string;
}

/** One line of the "Recent exports" list. */
export interface ReportExport {
  id: number;
  key: ReportKey;
  format: ReportFormat;
  from: string;
  to: string;
  batchId?: string;
  subtitle: string;
  at: string;
}

export interface ParentTestResult {
  id: string;
  name: string;
  subject: string;
  date: string;
  maxMarks: number;
  marks: number | null;
  absent: boolean;
  rank: number | null;
  of: number;
  avg: number;
}

export interface ParentOverview {
  student: StudentForOwner;
  history: AttendanceMark[];
  installments: Installment[];
  receipts: Receipt[];
  tests: ParentTestResult[];
}

/** Error body for every failed /api/v1 call. */
export interface ApiErrorBody {
  error: { code: string; message: string; fields?: Record<string, string> };
}

/* ------------------------------------------------------------------ */
/* Formatting helpers                                                  */
/* ------------------------------------------------------------------ */

export const formatINR = (n: number) =>
  (n < 0 ? '-₹' : '₹') + Math.abs(Math.round(n)).toLocaleString('en-IN');

export const formatLakh = (n: number) => '₹' + (n / 100_000).toFixed(2).replace(/\.?0+$/, '') + 'L';

/** The number after the highest one in use for this prefix: KC11A-011 → KC11A-012. */
export function nextRollNo(prefix: string, used: string[]) {
  const start = `${prefix.toUpperCase()}-`;
  const last = used.reduce((max, r) => {
    const m = r.toUpperCase().startsWith(start) && /^\d+$/.exec(r.slice(start.length));
    return m ? Math.max(max, Number(m[0])) : max;
  }, 0);
  return start + String(last + 1).padStart(3, '0');
}

/* ------------------------------------------------------------------ */
/* What a field accepts while typing                                   */
/* ------------------------------------------------------------------ */

export type TypingRule = { digits: number } | { money: number } | { limit: number };

/**
 * Decides what a field shows after a key press or a paste. Text that would go over the limit is
 * refused as a whole and never cut short, because half a phone number or amount is a wrong one.
 */
export function fitInput(prev: string, next: string, rule: TypingRule) {
  const refuse = (note: string) => ({ value: prev, note });
  if ('limit' in rule)
    return next.length > rule.limit && next.length > prev.length
      ? refuse(`At most ${rule.limit} characters`)
      : { value: next, note: '' };
  if ('digits' in rule) {
    if (rule.digits === 10) {
      // "+91" typed in front of a mobile number disappears once the number itself starts.
      if (/^\+9?1?$/.test(next.trim())) return { value: next.trim(), note: '' };
      next = next.replace(/^\s*\+\s*91/, '');
    }
    let v = next.replace(/\D/g, '');
    if (rule.digits === 10 && v.length > 10) v = v.replace(/^(91|0)(?=\d{10}$)/, '');
    if (v.length > rule.digits && v.length > prev.length)
      return refuse(
        `Only ${rule.digits} digits${rule.digits === 10 ? ', without +91 or 0 in front' : ''}`,
      );
    return { value: v, note: /[^\d\s+()-]/.test(next) ? 'Numbers only' : '' };
  }
  const bare = next.replace(/^\s*(₹|rs\.?)/i, '');
  const v = bare.replace(/[^\d.,]/g, '');
  const whole = (x: string) => x.split('.')[0]!.replace(/\D/g, '').length;
  if (whole(v) > rule.money && whole(v) > whole(prev))
    return refuse(`At most ${rule.money} digits`);
  return { value: v, note: /[^\d.,\s]/.test(bare) ? 'Numbers only' : '' };
}

/** One line pasted from Excel on the bulk screen, checked later with `studentSchema`. */
export type BulkRow = {
  line: number;
  firstName: string;
  surname: string;
  rollNo: string;
  guardianFirstName: string;
  guardianSurname: string;
  parentPhone: string;
  totalFee: string;
};

/**
 * Reads: Name, Surname, Roll no, Parent name, Parent surname, Parent phone, Total fee.
 * A sheet with only 5 columns has full names in one column each; those are split at the last word.
 */
export function parseBulkRows(text: string): BulkRow[] {
  const lines = text
    .split(/\r?\n/)
    .map((l, i) => ({ line: i + 1, c: l.split('\t').map((x) => x.trim()) }))
    .filter(({ c }) => c.some(Boolean));
  const joined = lines.every(({ c }) => c.slice(5).every((x) => !x));
  return lines.map(({ line, c }) => {
    const at = (i: number) => c[i] ?? '';
    if (!joined)
      return {
        line,
        firstName: at(0),
        surname: at(1),
        rollNo: at(2),
        guardianFirstName: at(3),
        guardianSurname: at(4),
        parentPhone: at(5),
        totalFee: at(6),
      };
    const own = splitName(at(0));
    const parent = splitName(at(2));
    return {
      line,
      firstName: own.first,
      surname: own.surname,
      rollNo: at(1),
      guardianFirstName: parent.first,
      guardianSurname: parent.surname,
      parentPhone: at(3),
      totalFee: at(4),
    };
  });
}

/* ------------------------------------------------------------------ */
/* Online exams                                                        */
/* ------------------------------------------------------------------ */

export const QUESTION_TYPES = ['mcq', 'numerical'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];
export const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;

const smallInt = (label: string, min: number, max: number) =>
  z.coerce
    .number({ error: 'Enter a number' })
    .int('Use a whole number')
    .min(min, `${label} must be at least ${min}`)
    .max(max, `${label} can be at most ${max}`);

export const examSectionSchema = z
  .object({
    subject: requiredText('Subject', TEXT_MAX.subject),
    mcq: smallInt('Questions', 0, 100),
    numerical: smallInt('Questions', 0, 100),
  })
  .refine((s) => s.mcq + s.numerical > 0, {
    path: ['mcq'],
    message: 'Add at least one question',
  });

/** Full length mock test, or a test on one or a few chapters. Students see them in separate lists. */
export type ExamKind = 'full' | 'chapter';
const examSettings = z.object({
  kind: z.enum(['full', 'chapter']).default('full'),
  name: requiredText('Exam name', TEXT_MAX.test),
  date: isoDate,
  durationMin: smallInt('Time', 5, 360),
  batchIds: z.array(z.string().uuid()).min(1, 'Pick at least one batch').max(50),
  /** Marks for a right answer, and marks taken away for a wrong one. */
  marksCorrect: smallInt('Marks', 1, 20),
  marksWrongMcq: smallInt('Minus marks', 0, 20),
  marksWrongNumerical: smallInt('Minus marks', 0, 20),
});
export const examSchema = examSettings.extend({
  sections: z
    .array(examSectionSchema)
    .min(1, 'Add at least one subject')
    .max(10, 'Use at most 10 subjects')
    .refine((s) => new Set(s.map((x) => x.subject.toLowerCase())).size === s.length, {
      message: 'Each subject can be added once',
    })
    .refine((s) => s.reduce((a, x) => a + x.mcq + x.numerical, 0) <= 200, {
      message: 'An exam can have at most 200 questions',
    }),
});
export type ExamInput = z.input<typeof examSchema>;
export const examUpdateSchema = examSettings;
export type ExamUpdateInput = z.input<typeof examUpdateSchema>;

/** JEE Main Paper 1: 75 questions, 300 marks, 3 hours. Wrong numerical answers also lose a mark. */
export const JEE_MAIN = {
  durationMin: 180,
  marksCorrect: 4,
  marksWrongMcq: 1,
  marksWrongNumerical: 1,
  sections: [
    { subject: 'Physics', mcq: 20, numerical: 5 },
    { subject: 'Chemistry', mcq: 20, numerical: 5 },
    { subject: 'Mathematics', mcq: 20, numerical: 5 },
  ],
};

/** Everyone gets full marks for the question, used when a question turns out to be wrong. */
export const BONUS = 'BONUS';
const NUMBER = /^-?(\d+(\.\d+)?|\.\d+)$/;

/**
 * An answer key entry in its saved form, or null when it can't be understood.
 * MCQ: "B", "b", "2" (= B), "A,C" (either is right). Numerical: "42", "-1.5", "2.4 to 2.6".
 */
export function parseAnswerKey(type: QuestionType, input: string): string | null {
  const v = input.trim().toUpperCase();
  if (v === BONUS) return BONUS;
  if (type === 'mcq') {
    const parts = v
      .replace(/[()]/g, '')
      .split(/\s*(?:,|\/|\bOR\b)\s*/)
      .map((p) => (/^[1-4]$/.test(p) ? OPTION_LETTERS[Number(p) - 1]! : p));
    if (!parts.every((p) => /^[A-D]$/.test(p))) return null;
    return [...new Set(parts)].sort().join(',');
  }
  const range = v.split(/\s+TO\s+/);
  if (range.length > 2 || !range.every((p) => NUMBER.test(p))) return null;
  const n = range.map(Number);
  if (n.length === 1) return String(n[0]);
  return n[0]! <= n[1]! ? `${n[0]} to ${n[1]}` : null;
}

/** What a student may send: a letter, or a number. */
export const isStudentAnswer = (type: QuestionType, v: string) =>
  type === 'mcq' ? /^[A-D]$/.test(v) : v.length <= 12 && NUMBER.test(v);

/**
 * Reads a pasted answer key, one question per line: "1 B", "2. C", "21) 45", "22 2.4 to 2.6".
 * Lines that can't be read are returned in `bad`, never guessed.
 */
export function parseKeyText(text: string, typeOf: (no: number) => QuestionType | undefined) {
  const answers = new Map<number, string>();
  const bad: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const m = /^\s*(?:q\.?\s*)?(\d{1,3})(?:\s*[.):-]?\s+|\s*[.):-]\s*(?=[(A-Da-d]))(.+)$/i.exec(
      line,
    );
    const no = m ? Number(m[1]) : 0;
    const type = m ? typeOf(no) : undefined;
    const key = type ? parseAnswerKey(type, m![2]!) : null;
    if (key === null || answers.has(no)) bad.push(line.trim());
    else answers.set(no, key);
  }
  return { answers, bad };
}

export const examQuestionSchema = z.object({
  text: z.string().trim().max(4000, 'Use at most 4000 characters'),
  /** Empty when the options are inside the question picture. */
  options: z.array(z.string().trim().max(500, 'Use at most 500 characters')).max(4),
  /** Optional, for Chapter Strengths. */
  chapter: z.string().trim().max(60, 'Use at most 60 characters').default(''),
  answer: z.string().trim().max(60, 'This answer is too long'),
  solution: z.string().trim().max(4000, 'Use at most 4000 characters'),
});
export type ExamQuestionInput = z.input<typeof examQuestionSchema>;

/** Why a question can't be used yet, or null when it is ready. */
export function questionProblem(
  q: Pick<ExamQuestion, 'type' | 'text' | 'imageId' | 'options' | 'answer'>,
): string | null {
  if (!q.text && !q.imageId) return 'No question yet';
  if (q.type === 'mcq') {
    const filled = q.options.filter(Boolean).length;
    if (filled > 0 && filled < 4) return 'Some options are empty';
    if (filled === 0 && !q.imageId) return 'Options are missing';
  }
  return q.answer ? null : 'No answer';
}

export type ExamStatus = 'draft' | 'live' | 'ended';

export interface ExamSummary {
  id: string;
  kind: ExamKind;
  name: string;
  date: string;
  durationMin: number;
  status: ExamStatus;
  resultsReleased: boolean;
  batchIds: string[];
  batchNames: string[];
  questionCount: number;
  readyCount: number;
  students: number;
}

/** As staff see it, with the answer. */
export interface ExamQuestion {
  id: string;
  /** 1, 2, 3 ... through the whole paper. */
  no: number;
  subject: string;
  type: QuestionType;
  chapter: string;
  text: string;
  imageId: string | null;
  options: string[];
  answer: string;
  solution: string;
}

export interface ExamDetail extends ExamSummary {
  marksCorrect: number;
  marksWrongMcq: number;
  marksWrongNumerical: number;
  questions: ExamQuestion[];
}

/**
 * waiting: the exam has not started. ready: can start now. writing: clock running.
 * submitted: finished or out of time. missed: the exam ended before they started.
 */
export type CandidatePhase = 'waiting' | 'ready' | 'writing' | 'submitted' | 'missed';

export interface ExamCandidate {
  id: string;
  name: string;
  rollNo: string;
  batchName: string;
  pin: string;
  phase: CandidatePhase;
  signedIn: boolean;
  locked: boolean;
  answered: number;
  /** When this student's time ends. Only while writing. */
  endsAt: string | null;
  /** Times the student left the exam window. */
  away: number;
}

export interface SubjectScore {
  subject: string;
  marks: number;
  maxMarks: number;
  correct: number;
  wrong: number;
  skipped: number;
  seconds: number;
}

export interface ExamResultRow {
  candidateId: string;
  name: string;
  rollNo: string;
  batchName: string;
  rank: number;
  marks: number;
  correct: number;
  wrong: number;
  skipped: number;
  subjects: SubjectScore[];
}

export interface ExamResults {
  maxMarks: number;
  rows: ExamResultRow[];
  /** Students who have not finished, or never started. */
  pending: number;
  questions: {
    no: number;
    subject: string;
    answer: string;
    correct: number;
    wrong: number;
    skipped: number;
  }[];
}

/* What the student's exam screen gets. Answers appear only after results are released. */

export interface ExamRoomState {
  student: { name: string; rollNo: string; batchName: string };
  exam: {
    id: string;
    kind: ExamKind;
    name: string;
    durationMin: number;
    marksCorrect: number;
    marksWrongMcq: number;
    marksWrongNumerical: number;
    sections: { subject: string; mcq: number; numerical: number }[];
  };
  phase: CandidatePhase;
  resultsReleased: boolean;
  /** Server clock, so a wrong clock on a lab PC doesn't matter. */
  now: string;
  endsAt: string | null;
}

export interface RoomQuestion {
  id: string;
  no: number;
  subject: string;
  type: QuestionType;
  text: string;
  imageId: string | null;
  options: string[];
}

export interface RoomAnswer {
  questionId: string;
  value: string | null;
  marked: boolean;
  /** Time spent on the question so far. */
  seconds: number;
}

export interface ExamPaper {
  questions: RoomQuestion[];
  /** One entry for every question already opened. */
  answers: RoomAnswer[];
  away: number;
}

export const roomSaveSchema = z.object({
  answers: z
    .array(
      z.object({
        questionId: z.string().uuid(),
        value: z.string().max(12).nullable(),
        marked: z.boolean(),
        seconds: z.number().int().min(0).max(86_400),
      }),
    )
    .max(200),
  away: z.number().int().min(0).max(10_000),
});
export type RoomSaveInput = z.input<typeof roomSaveSchema>;

export type Verdict = 'correct' | 'wrong' | 'skipped';
export interface ReviewQuestion extends RoomQuestion {
  chapter: string;
  answer: string;
  solution: string;
  given: string | null;
  verdict: Verdict;
  marks: number;
  seconds: number;
  /** Kept by the student for revision. */
  bookmarked: boolean;
}
/** A question of any finished test, for the chapter and bookmark lists. */
export interface SavedQuestion extends ReviewQuestion {
  examName: string;
}

/** One chapter, over every finished exam of the student whose results are out. */
export interface ChapterStrength {
  subject: string;
  chapter: string;
  correct: number;
  attempted: number;
  asked: number;
}
/** Accuracy is right answers out of attempted ones. */
export const strengthOf = (c: ChapterStrength) =>
  !c.attempted
    ? 'Not yet tested'
    : c.correct / c.attempted >= 0.7
      ? 'Good'
      : c.correct / c.attempted >= 0.4
        ? 'Needs improvement'
        : 'Weak';

export interface RoomResult {
  exam: { id: string; name: string; kind: ExamKind; date: string; durationMin: number };
  leaders: { rank: number; name: string; marks: number }[];
  marks: number;
  maxMarks: number;
  rank: number;
  of: number;
  average: number;
  correct: number;
  wrong: number;
  skipped: number;
  subjects: SubjectScore[];
  questions: ReviewQuestion[];
}

/** One test in the student's list. Marks only when they finished it and results are out. */
export interface RoomTest {
  id: string;
  name: string;
  kind: ExamKind;
  date: string;
  durationMin: number;
  questionCount: number;
  phase: CandidatePhase;
  resultsReleased: boolean;
  marks: number | null;
  maxMarks: number;
}
/** Where the student can gain the most, per test: by answering more, or by fewer wrong answers. */
export interface ExamGain {
  kind: 'blank' | 'wrong';
  /** Questions left empty, or answered wrong, in an average test. */
  questions: number;
  spareMinutes: number;
  /** Marks this can bring at the student's own accuracy. 0 when there is nothing to go by. */
  marks: number;
  answeredPercent: number;
}
/** The student's home: everything over all their tests. */
export interface RoomHome {
  /** Newest first. */
  tests: RoomTest[];
  taken: number;
  accuracy: number;
  gain: ExamGain | null;
  chapters: ChapterStrength[];
  bookmarks: number;
  /** The latest month (2026-12) with a full length result, for the toppers list. */
  topperMonth: string | null;
}
export interface RoomToppers {
  month: string;
  /** Newest first. */
  months: string[];
  rows: {
    rank: number;
    name: string;
    examName: string;
    marks: number;
    maxMarks: number;
    accuracy: number;
    me: boolean;
  }[];
}

/** 3725 → "1 h 02 m", 95 → "1 m 35 s" */
export function formatSeconds(s: number) {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h} h ${String(m).padStart(2, '0')} m` : m ? `${m} m ${s % 60} s` : `${s} s`;
}
