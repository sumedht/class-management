import { z } from 'zod';

/* ------------------------------------------------------------------ */
/* Roles                                                               */
/* ------------------------------------------------------------------ */

export const ROLES = ['owner', 'teacher'] as const;
export type Role = (typeof ROLES)[number];

/* ------------------------------------------------------------------ */
/* Shared field rules                                                  */
/* ------------------------------------------------------------------ */

/** Indian mobile: 10 digits starting 6-9. Accepts optional +91 / spaces in input. */
export const indianMobile = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s-]/g, '').replace(/^\+?91(?=\d{10}$)/, ''))
  .pipe(z.string().regex(/^[6-9]\d{9}$/, 'Enter a 10-digit mobile number starting with 6-9'));

export const rupees = z.coerce
  .number({ error: 'Enter an amount' })
  .int('Use whole rupees')
  .positive('Amount must be more than ₹0')
  .max(10_000_000, 'Amount looks too large');

const requiredText = (label: string, max = 80) =>
  z.string().trim().min(1, `${label} is required`).max(max, `${label} is too long`);

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date');

/* ------------------------------------------------------------------ */
/* Forms (shared with the future API so both sides validate the same) */
/* ------------------------------------------------------------------ */

export const loginSchema = z.object({
  username: requiredText('Username or mobile number', 100),
  password: z.string().min(1, 'Password is required'),
  keepSignedIn: z.boolean(),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const studentSchema = z.object({
  name: requiredText('Student name'),
  batchId: z.string().min(1, 'Pick a batch'),
  rollNo: requiredText('Roll number', 20),
  guardianName: requiredText('Parent name'),
  parentPhone: indianMobile,
  totalFee: rupees,
  whatsappConsent: z.boolean(),
});
export type StudentInput = z.input<typeof studentSchema>;

export const PAYMENT_MODES = ['Cash', 'UPI', 'Bank Transfer', 'Cheque'] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number];

export const paymentSchema = z
  .object({
    amount: rupees,
    mode: z.enum(PAYMENT_MODES),
    date: isoDate,
    reference: z.string().trim().max(40, 'Reference is too long'),
    sendWhatsapp: z.boolean(),
  })
  .refine((p) => p.mode === 'Cash' || p.mode === 'UPI' || p.reference.length > 0, {
    path: ['reference'],
    message: 'Reference number is required for bank transfer and cheque',
  });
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
  name: requiredText('Student name'),
  parentName: requiredText('Parent name'),
  phone: indianMobile,
  courseInterest: requiredText('Course interest'),
  source: z.enum(ENQUIRY_SOURCES),
  nextFollowUp: isoDate,
});
export type EnquiryInput = z.input<typeof enquirySchema>;

export const STAFF_ROLES = ['Teacher', 'Front desk'] as const;
export const staffSchema = z.object({
  name: requiredText('Name'),
  mobile: indianMobile,
  role: z.enum(STAFF_ROLES),
  subject: z.string().trim().max(40),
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
  description: requiredText('Description', 120),
  category: z.enum(EXPENSE_CATEGORIES),
  amount: rupees,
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

export const testSchema = z.object({
  name: requiredText('Test name'),
  subject: requiredText('Subject', 40),
  batchId: z.string().min(1, 'Pick a batch'),
  date: isoDate,
  maxMarks: z.coerce.number().int().min(1, 'Max marks must be at least 1').max(1000),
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

export interface Batch {
  id: string;
  name: string;
  course: string;
  studentCount: number;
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
}

export interface TestResultRow {
  studentId: string;
  name: string;
  rollNo: string;
  marks: number | null; // null = absent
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
  overdue: DueItem[];
  lowAttendance: StudentPublic[];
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
  outstandingYear: number;
}

export interface Ledger {
  student: StudentForOwner;
  installments: Installment[];
  receipts: Receipt[];
}

export interface FinanceMonth {
  collected: number;
  salaries: number;
  other: number;
  /** Owed but not paid yet (pending salaries), including earlier months. */
  unpaid: number;
  profit: number;
  byCategory: { category: string; amount: number }[];
  entries: Expense[];
}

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

export interface ParentTestResult {
  id: string;
  name: string;
  subject: string;
  date: string;
  maxMarks: number;
  marks: number | null;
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
