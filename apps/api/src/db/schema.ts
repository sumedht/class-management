/**
 * Database schema (Drizzle). Change it here, then run `pnpm --filter @kc/api db:generate`
 * to write a new SQL migration into ./drizzle, and commit both.
 *
 * Conventions: UUIDv7 ids generated in the app; money in paise (bigint); calendar days as
 * `date`; instants as `timestamptz`; soft delete with `deleted_at` where rows can be removed.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  index,
  inet,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { uuidv7 } from 'uuidv7';

const id = () =>
  uuid('id')
    .primaryKey()
    .$defaultFn(() => uuidv7());
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const timestamps = {
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at')
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};
const paise = (name: string) => bigint(name, { mode: 'number' });
const day = (name: string) => date(name, { mode: 'string' });

/* ------------------------------------------------------------ staff and sessions */

export const staffRole = pgEnum('staff_role', ['owner', 'teacher']);

export const staffUsers = pgTable('staff_users', {
  id: id(),
  /** Lower-case. Owner: a chosen name. Teachers: their 10-digit mobile number. */
  username: text('username').notNull().unique(),
  fullName: text('full_name').notNull(),
  phone: text('phone'),
  role: staffRole('role').notNull(),
  /** What the staff screen shows: Owner, Teacher or Front desk. Permissions come from `role`. */
  title: text('title').notNull(),
  subject: text('subject').notNull().default(''),
  passwordHash: text('password_hash').notNull(),
  mustChangePassword: boolean('must_change_pw').notNull().default(true),
  failedLogins: integer('failed_logins').notNull().default(0),
  lockedUntil: ts('locked_until'),
  lastLoginAt: ts('last_login_at'),
  disabledAt: ts('disabled_at'),
  ...timestamps,
});

export const sessions = pgTable(
  'sessions',
  {
    id: id(),
    /** sha256 of the token, hex. The token itself is never stored. */
    tokenHash: text('token_hash').notNull().unique(),
    principalType: text('principal_type', { enum: ['staff', 'guardian'] }).notNull(),
    principalId: uuid('principal_id').notNull(),
    /** For guardian sessions: the child they signed in for. */
    studentId: uuid('student_id'),
    client: text('client', { enum: ['web', 'android', 'ios'] }).notNull(),
    userAgent: text('user_agent'),
    ip: inet('ip'),
    createdAt: ts('created_at').notNull().defaultNow(),
    lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
    idleExpiresAt: ts('idle_expires_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
    revokedAt: ts('revoked_at'),
    revokedReason: text('revoked_reason'),
  },
  (t) => [
    index('sessions_principal_active')
      .on(t.principalType, t.principalId)
      .where(sql`${t.revokedAt} IS NULL`),
  ],
);

/** One-time links emailed to the owner to set a new password. */
export const passwordResets = pgTable(
  'password_resets',
  {
    id: id(),
    staffUserId: uuid('staff_user_id')
      .notNull()
      .references(() => staffUsers.id, { onDelete: 'cascade' }),
    /** sha256 of the token, hex. The token is only ever in the email. */
    tokenHash: text('token_hash').notNull().unique(),
    createdAt: ts('created_at').notNull().defaultNow(),
    expiresAt: ts('expires_at').notNull(),
    usedAt: ts('used_at'),
  },
  (t) => [index('password_resets_staff').on(t.staffUserId, t.createdAt)],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    at: ts('at').notNull().defaultNow(),
    actorType: text('actor_type').notNull(), // staff | guardian | system
    actorId: uuid('actor_id'),
    sessionId: uuid('session_id'),
    action: text('action').notNull(), // 'payment.create', 'auth.login' ...
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    before: jsonb('before'),
    after: jsonb('after'),
    ip: inet('ip'),
  },
  (t) => [index('audit_entity').on(t.entityType, t.entityId, t.at)],
);

/* ------------------------------------------------------------ batches, students */

export const batches = pgTable(
  'batches',
  {
    id: id(),
    name: text('name').notNull(),
    course: text('course').notNull(),
    academicYear: text('academic_year').notNull(),
    rollPrefix: text('roll_prefix').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    ...timestamps,
    deletedAt: ts('deleted_at'),
  },
  (t) => [unique('batches_year_name_uq').on(t.academicYear, t.name)],
);

export const teacherBatches = pgTable(
  'teacher_batches',
  {
    staffUserId: uuid('staff_user_id')
      .notNull()
      .references(() => staffUsers.id, { onDelete: 'cascade' }),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => batches.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.staffUserId, t.batchId] })],
);

export const studentStatus = pgEnum('student_status', ['active', 'left', 'completed']);

export const students = pgTable(
  'students',
  {
    id: id(),
    rollNo: text('roll_no').notNull(),
    fullName: text('full_name').notNull(),
    /** Part of full_name, kept so the two can be edited apart. Empty for names saved before it. */
    surname: text('surname').notNull().default(''),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => batches.id),
    status: studentStatus('status').notNull().default('active'),
    joinedOn: day('joined_on').notNull(),
    whatsappConsent: boolean('whatsapp_consent').notNull().default(false),
    ...timestamps,
    deletedAt: ts('deleted_at'),
  },
  (t) => [
    uniqueIndex('students_roll_uq')
      .on(sql`lower(${t.rollNo})`)
      .where(sql`${t.deletedAt} IS NULL`),
    index('students_batch').on(t.batchId),
  ],
);

/** One guardian can have several children at the institute. */
export const guardians = pgTable('guardians', {
  id: id(),
  fullName: text('full_name').notNull(),
  /** Part of full_name, kept so the two can be edited apart. Empty for names saved before it. */
  surname: text('surname').notNull().default(''),
  /** 10-digit Indian mobile, no +91. */
  phone: text('phone').notNull().unique(),
  preferredLang: text('preferred_lang', { enum: ['en', 'mr'] })
    .notNull()
    .default('en'),
  /** Parent portal PIN (argon2id). Null until the office issues one. */
  portalPinHash: text('portal_pin_hash'),
  failedLogins: integer('failed_logins').notNull().default(0),
  lockedUntil: ts('locked_until'),
  ...timestamps,
});

export const studentGuardians = pgTable(
  'student_guardians',
  {
    studentId: uuid('student_id')
      .notNull()
      .references(() => students.id, { onDelete: 'cascade' }),
    guardianId: uuid('guardian_id')
      .notNull()
      .references(() => guardians.id, { onDelete: 'cascade' }),
    relation: text('relation').notNull().default('Parent'),
    isPrimary: boolean('is_primary').notNull().default(true),
  },
  (t) => [primaryKey({ columns: [t.studentId, t.guardianId] })],
);

/* ------------------------------------------------------------ attendance */

export const attendanceSessions = pgTable(
  'attendance_sessions',
  {
    id: id(),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => batches.id),
    classDate: day('class_date').notNull(),
    markedBy: uuid('marked_by')
      .notNull()
      .references(() => staffUsers.id),
    ...timestamps,
  },
  (t) => [unique('attendance_batch_date_uq').on(t.batchId, t.classDate)],
);

export const attendanceStatus = pgEnum('attendance_status', ['present', 'absent', 'late']);

export const attendanceMarks = pgTable(
  'attendance_marks',
  {
    sessionId: uuid('session_id')
      .notNull()
      .references(() => attendanceSessions.id, { onDelete: 'cascade' }),
    studentId: uuid('student_id')
      .notNull()
      .references(() => students.id),
    status: attendanceStatus('status').notNull(),
    updatedAt: ts('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    primaryKey({ columns: [t.sessionId, t.studentId] }),
    index('attendance_marks_student').on(t.studentId),
  ],
);

/* ------------------------------------------------------------ fees */

export const feeInstallments = pgTable(
  'fee_installments',
  {
    id: id(),
    studentId: uuid('student_id')
      .notNull()
      .references(() => students.id),
    seq: integer('seq').notNull(),
    dueDate: day('due_date').notNull(),
    amountPaise: paise('amount_paise').notNull(),
    /** Kept equal to the sum of this installment's allocations from non-void payments. */
    paidPaise: paise('paid_paise').notNull().default(0),
    ...timestamps,
    deletedAt: ts('deleted_at'),
  },
  (t) => [
    unique('fee_installments_student_seq_uq').on(t.studentId, t.seq),
    index('fee_installments_open_due')
      .on(t.dueDate)
      .where(sql`${t.paidPaise} < ${t.amountPaise} AND ${t.deletedAt} IS NULL`),
    check('fee_installments_amount_pos', sql`${t.amountPaise} > 0`),
    check('fee_installments_paid_range', sql`${t.paidPaise} BETWEEN 0 AND ${t.amountPaise}`),
  ],
);

export const payMode = pgEnum('pay_mode', ['cash', 'upi', 'bank_transfer', 'cheque']);

export const payments = pgTable(
  'payments',
  {
    id: id(),
    studentId: uuid('student_id')
      .notNull()
      .references(() => students.id),
    amountPaise: paise('amount_paise').notNull(),
    mode: payMode('mode').notNull(),
    reference: text('reference').notNull().default(''),
    paidOn: day('paid_on').notNull(),
    receiptNo: text('receipt_no').notNull().unique(),
    /** Snapshot for the printed receipt: which installments this paid, and totals after it. */
    installmentLabel: text('installment_label').notNull(),
    /** The student's batch when they paid, so a later batch change does not move the money. */
    batchId: uuid('batch_id').references(() => batches.id),
    totalFeePaise: paise('total_fee_paise').notNull(),
    paidToDatePaise: paise('paid_to_date_paise').notNull(),
    recordedBy: uuid('recorded_by')
      .notNull()
      .references(() => staffUsers.id),
    /** Stops a double tap creating two payments. */
    idempotencyKey: text('idempotency_key').unique(),
    voidedAt: ts('voided_at'),
    voidReason: text('void_reason'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    check('payments_amount_pos', sql`${t.amountPaise} > 0`),
    index('payments_student').on(t.studentId, t.paidOn),
    index('payments_month')
      .on(t.paidOn)
      .where(sql`${t.voidedAt} IS NULL`),
  ],
);

export const paymentAllocations = pgTable(
  'payment_allocations',
  {
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => payments.id),
    installmentId: uuid('installment_id')
      .notNull()
      .references(() => feeInstallments.id),
    amountPaise: paise('amount_paise').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.paymentId, t.installmentId] }),
    check('payment_allocations_amount_pos', sql`${t.amountPaise} > 0`),
  ],
);

/** Gap-free receipt numbers per financial year (April to March). */
export const receiptCounters = pgTable('receipt_counters', {
  fy: text('fy').primaryKey(),
  lastNo: integer('last_no').notNull(),
});

/* ------------------------------------------------------------ tests */

export const tests = pgTable(
  'tests',
  {
    id: id(),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => batches.id),
    name: text('name').notNull(),
    subject: text('subject').notNull(),
    testDate: day('test_date').notNull(),
    maxMarks: integer('max_marks').notNull(),
    createdBy: uuid('created_by').references(() => staffUsers.id),
    ...timestamps,
    deletedAt: ts('deleted_at'),
  },
  (t) => [
    index('tests_batch_date').on(t.batchId, t.testDate),
    check('tests_max_marks_pos', sql`${t.maxMarks} > 0`),
  ],
);

export const testScores = pgTable(
  'test_scores',
  {
    testId: uuid('test_id')
      .notNull()
      .references(() => tests.id, { onDelete: 'cascade' }),
    studentId: uuid('student_id')
      .notNull()
      .references(() => students.id),
    /** null = absent */
    marks: numeric('marks', { precision: 6, scale: 2, mode: 'number' }),
    updatedAt: ts('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [primaryKey({ columns: [t.testId, t.studentId] })],
);

/* ------------------------------------------------------------ online exams */

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });

export const exams = pgTable(
  'exams',
  {
    id: id(),
    name: text('name').notNull(),
    kind: text('kind', { enum: ['full', 'chapter'] })
      .notNull()
      .default('full'),
    examDate: day('exam_date').notNull(),
    durationMin: integer('duration_min').notNull(),
    marksCorrect: integer('marks_correct').notNull(),
    /** Taken away for a wrong answer, stored as a positive number. */
    marksWrongMcq: integer('marks_wrong_mcq').notNull(),
    marksWrongNumerical: integer('marks_wrong_numerical').notNull(),
    status: text('status', { enum: ['draft', 'live', 'ended'] })
      .notNull()
      .default('draft'),
    endedAt: ts('ended_at'),
    resultsReleasedAt: ts('results_released_at'),
    createdBy: uuid('created_by').references(() => staffUsers.id),
    ...timestamps,
    deletedAt: ts('deleted_at'),
  },
  (t) => [
    index('exams_date').on(t.examDate),
    check('exams_duration_pos', sql`${t.durationMin} > 0`),
  ],
);

export const examBatches = pgTable(
  'exam_batches',
  {
    examId: uuid('exam_id')
      .notNull()
      .references(() => exams.id, { onDelete: 'cascade' }),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => batches.id),
  },
  (t) => [primaryKey({ columns: [t.examId, t.batchId] })],
);

export const examQuestions = pgTable(
  'exam_questions',
  {
    id: id(),
    examId: uuid('exam_id')
      .notNull()
      .references(() => exams.id, { onDelete: 'cascade' }),
    /** 1, 2, 3 ... through the whole paper. */
    no: integer('no').notNull(),
    subject: text('subject').notNull(),
    type: text('type', { enum: ['mcq', 'numerical'] }).notNull(),
    /** Optional, for Chapter Strengths. */
    chapter: text('chapter').notNull().default(''),
    text: text('text').notNull().default(''),
    options: jsonb('options').$type<string[]>().notNull().default([]),
    /** See parseAnswerKey in packages/shared. Empty until the key is entered. */
    answer: text('answer').notNull().default(''),
    solution: text('solution').notNull().default(''),
  },
  (t) => [unique('exam_questions_no_uq').on(t.examId, t.no)],
);

/** Question pictures. Kept in the database so the nightly backup includes them. */
export const examImages = pgTable('exam_images', {
  id: id(),
  questionId: uuid('question_id')
    .notNull()
    .unique()
    .references(() => examQuestions.id, { onDelete: 'cascade' }),
  mime: text('mime').notNull(),
  data: bytea('data').notNull(),
});

/** One student in one exam: their PIN, their sign-in, and their clock. */
export const examCandidates = pgTable(
  'exam_candidates',
  {
    id: id(),
    examId: uuid('exam_id')
      .notNull()
      .references(() => exams.id, { onDelete: 'cascade' }),
    studentId: uuid('student_id')
      .notNull()
      .references(() => students.id),
    /** Works for this exam only. Readable, because staff print it on the student's slip. */
    pin: text('pin').notNull(),
    failedLogins: integer('failed_logins').notNull().default(0),
    lockedUntil: ts('locked_until'),
    /** sha256 of the sign-in token. A new sign-in replaces it, so only one PC works at a time. */
    tokenHash: text('token_hash').unique(),
    tokenExpiresAt: ts('token_expires_at'),
    startedAt: ts('started_at'),
    submittedAt: ts('submitted_at'),
    extraMinutes: integer('extra_minutes').notNull().default(0),
    awayCount: integer('away_count').notNull().default(0),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [
    unique('exam_candidates_student_uq').on(t.examId, t.studentId),
    // The PIN alone tells which of the student's exams they are signing in to.
    unique('exam_candidates_pin_uq').on(t.studentId, t.pin),
  ],
);

/** A row exists once the student has opened the question. */
export const examAnswers = pgTable(
  'exam_answers',
  {
    candidateId: uuid('candidate_id')
      .notNull()
      .references(() => examCandidates.id, { onDelete: 'cascade' }),
    questionId: uuid('question_id')
      .notNull()
      .references(() => examQuestions.id, { onDelete: 'cascade' }),
    value: text('value'),
    marked: boolean('marked').notNull().default(false),
    seconds: integer('seconds').notNull().default(0),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.candidateId, t.questionId] })],
);

/** Questions a student keeps for revision. */
export const examBookmarks = pgTable(
  'exam_bookmarks',
  {
    studentId: uuid('student_id')
      .notNull()
      .references(() => students.id, { onDelete: 'cascade' }),
    questionId: uuid('question_id')
      .notNull()
      .references(() => examQuestions.id, { onDelete: 'cascade' }),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.studentId, t.questionId] })],
);

/* ------------------------------------------------------------ enquiries, expenses */

export const enquiries = pgTable(
  'enquiries',
  {
    id: id(),
    studentName: text('student_name').notNull(),
    parentName: text('parent_name').notNull(),
    phone: text('phone').notNull(),
    courseInterest: text('course_interest').notNull(),
    source: text('source').notNull(),
    stage: text('stage').notNull().default('New'),
    nextFollowUp: day('next_follow_up').notNull(),
    ...timestamps,
    deletedAt: ts('deleted_at'),
  },
  (t) => [index('enquiries_phone').on(t.phone)],
);

export const expenses = pgTable(
  'expenses',
  {
    id: id(),
    spentOn: day('spent_on').notNull(),
    description: text('description').notNull(),
    category: text('category').notNull(),
    mode: payMode('mode').notNull(),
    amountPaise: paise('amount_paise').notNull(),
    /** false = owed but not paid yet (pending salary). spent_on is then the day it was entered. */
    paid: boolean('paid').notNull().default(true),
    createdBy: uuid('created_by').references(() => staffUsers.id),
    ...timestamps,
    deletedAt: ts('deleted_at'),
  },
  (t) => [
    index('expenses_spent_on').on(t.spentOn),
    check('expenses_amount_pos', sql`${t.amountPaise} > 0`),
  ],
);
