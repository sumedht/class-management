import type { StudentForOwner, StudentPublic } from '@kc/shared';
import { and, desc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { schema, type DbOrTx } from '../db/client';
import type { Actor } from '../lib/auth';
import { addDays, daysBetween, today } from '../lib/dates';
import { toRupees } from '../lib/money';

const { students, batches, guardians, studentGuardians, feeInstallments } = schema;

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: string) => UUID_RE.test(v);

/** Attendance % is measured over this many recent days. */
export const ATTENDANCE_WINDOW_DAYS = 30;
export const LOW_ATTENDANCE_PCT = 75;

/* ------------------------------------------------------------------ fees maths */

export interface InstallmentRow {
  id: string;
  studentId: string;
  seq: number;
  dueDate: string;
  amountPaise: number;
  paidPaise: number;
}

export async function installmentsFor(db: DbOrTx, studentIds: string[]) {
  if (!studentIds.length) return new Map<string, InstallmentRow[]>();
  const rows = await db
    .select({
      id: feeInstallments.id,
      studentId: feeInstallments.studentId,
      seq: feeInstallments.seq,
      dueDate: feeInstallments.dueDate,
      amountPaise: feeInstallments.amountPaise,
      paidPaise: feeInstallments.paidPaise,
    })
    .from(feeInstallments)
    .where(and(inArray(feeInstallments.studentId, studentIds), isNull(feeInstallments.deletedAt)))
    .orderBy(feeInstallments.seq);
  const map = new Map<string, InstallmentRow[]>();
  for (const r of rows) map.set(r.studentId, [...(map.get(r.studentId) ?? []), r]);
  return map;
}

export interface Due {
  studentId: string;
  installment: string;
  dueDate: string;
  amount: number;
  daysOverdue: number;
}

export function duesOf(studentId: string, insts: InstallmentRow[], on = today()): Due[] {
  return insts
    .filter((i) => i.paidPaise < i.amountPaise)
    .map((i) => ({
      studentId,
      installment: `Inst ${i.seq} of ${insts.length}`,
      dueDate: i.dueDate,
      amount: toRupees(i.amountPaise - i.paidPaise),
      daysOverdue: daysBetween(i.dueDate, on),
    }));
}

export function feeStatusOf(insts: InstallmentRow[], on = today()): StudentForOwner['feeStatus'] {
  const dues = duesOf('', insts, on);
  if (!dues.length) return 'paid';
  if (dues.some((d) => d.daysOverdue > 0)) return 'overdue';
  if (dues.some((d) => d.daysOverdue >= -7)) return 'due-soon';
  return 'on-track';
}

/** Splits a total fee (rupees) into 3 installments: on joining, +3 months, +6 months. */
export function defaultPlan(totalRupees: number, start: string) {
  if (totalRupees < 3) return [{ seq: 1, dueDate: start, amountPaise: totalRupees * 100 }];
  const base = Math.floor(totalRupees / 3);
  const first = totalRupees - base * 2;
  return [first, base, base].map((r, i) => ({
    seq: i + 1,
    dueDate: addDays(start, i * 90),
    amountPaise: r * 100,
  }));
}

/* ------------------------------------------------------------------ attendance % */

export async function attendancePct(db: DbOrTx, studentIds: string[], on = today()) {
  const map = new Map<string, number>();
  if (!studentIds.length) return map;
  const from = addDays(on, -ATTENDANCE_WINDOW_DAYS + 1);
  const rows = await db
    .select({
      studentId: schema.attendanceMarks.studentId,
      held: sql<number>`count(*)::int`,
      present: sql<number>`(count(*) filter (where ${schema.attendanceMarks.status} <> 'absent'))::int`,
    })
    .from(schema.attendanceMarks)
    .innerJoin(
      schema.attendanceSessions,
      eq(schema.attendanceSessions.id, schema.attendanceMarks.sessionId),
    )
    .where(
      and(
        inArray(schema.attendanceMarks.studentId, studentIds),
        sql`${schema.attendanceSessions.classDate} between ${from} and ${on}`,
      ),
    )
    .groupBy(schema.attendanceMarks.studentId);
  for (const r of rows) map.set(r.studentId, Math.round((r.present / r.held) * 100));
  return map;
}

/* ------------------------------------------------------------------ student rows */

/**
 * Loads students with everything the owner sees. Callers that serve teachers must pass the
 * result through `forActor`, which strips fee and parent-contact fields.
 */
export async function loadStudents(
  db: DbOrTx,
  where: SQL[] = [],
  page?: { limit: number; offset: number },
): Promise<StudentForOwner[]> {
  const query = db
    .select({
      id: students.id,
      name: students.fullName,
      surname: students.surname,
      rollNo: students.rollNo,
      batchId: students.batchId,
      batchName: batches.name,
      status: students.status,
      whatsappConsent: students.whatsappConsent,
      guardianName: guardians.fullName,
      guardianSurname: guardians.surname,
      parentPhone: guardians.phone,
    })
    .from(students)
    .innerJoin(batches, eq(batches.id, students.batchId))
    .leftJoin(
      studentGuardians,
      and(eq(studentGuardians.studentId, students.id), eq(studentGuardians.isPrimary, true)),
    )
    .leftJoin(guardians, eq(guardians.id, studentGuardians.guardianId))
    .where(and(isNull(students.deletedAt), ...where));
  // Screens show one page, newest student first. Everything else gets all rows by roll number.
  const rows = page
    ? await query
        .orderBy(desc(students.createdAt), desc(students.id))
        .limit(page.limit)
        .offset(page.offset)
    : await query.orderBy(batches.name, students.rollNo);

  const ids = rows.map((r) => r.id);
  const [insts, pct] = await Promise.all([installmentsFor(db, ids), attendancePct(db, ids)]);
  return rows.map((r) => {
    const own = insts.get(r.id) ?? [];
    return {
      id: r.id,
      name: r.name,
      surname: r.surname,
      rollNo: r.rollNo,
      batchId: r.batchId,
      batchName: r.batchName,
      attendancePct: pct.get(r.id) ?? 100,
      status: r.status === 'active' ? 'active' : 'left',
      guardianName: r.guardianName ?? '',
      guardianSurname: r.guardianSurname ?? '',
      parentPhone: r.parentPhone ?? '',
      totalFee: toRupees(own.reduce((a, i) => a + i.amountPaise, 0)),
      paid: toRupees(own.reduce((a, i) => a + i.paidPaise, 0)),
      feeStatus: feeStatusOf(own),
      whatsappConsent: r.whatsappConsent,
    };
  });
}

/** Name or roll number contains the text; for the owner also a parent's phone number. */
export const studentSearch = (like: string, withPhone: boolean) =>
  withPhone
    ? sql`(${students.fullName} ilike ${like} or ${students.rollNo} ilike ${like} or exists (
        select 1 from student_guardians sg join guardians g on g.id = sg.guardian_id
        where sg.student_id = ${students.id} and g.phone like ${like}))`
    : sql`(${students.fullName} ilike ${like} or ${students.rollNo} ilike ${like})`;

/**
 * The same rules as `feeStatusOf` and `attendancePct`, as SQL conditions on `students`, so the
 * database can filter and count without loading every student.
 */
export function studentConditions(on = today()) {
  const unpaid = (when: SQL) => sql`exists (select 1 from fee_installments i
    where i.student_id = ${students.id} and i.deleted_at is null
      and i.paid_paise < i.amount_paise and ${when})`;
  const overdue = unpaid(sql`i.due_date < ${on}`);
  return {
    overdue,
    soon: sql`(not ${overdue} and ${unpaid(sql`i.due_date between ${on} and ${addDays(on, 7)}`)})`,
    low: sql`(select round(100.0 * count(*) filter (where m.status <> 'absent') / nullif(count(*), 0))
      from attendance_marks m join attendance_sessions x on x.id = m.session_id
      where m.student_id = ${students.id}
        and x.class_date between ${addDays(on, -ATTENDANCE_WINDOW_DAYS + 1)} and ${on}
      ) < ${LOW_ATTENDANCE_PCT}`,
  };
}

/** What a teacher is allowed to see of a student. */
export function toPublic(s: StudentForOwner): StudentPublic {
  const { id, name, rollNo, batchId, batchName, attendancePct, status } = s;
  return { id, name, rollNo, batchId, batchName, attendancePct, status };
}

export const forActor = (a: Actor, s: StudentForOwner) => (a.role === 'owner' ? s : toPublic(s));

/** Finds one student by id or roll number. */
export const studentKey = (idOrRoll: string) =>
  isUuid(idOrRoll)
    ? eq(students.id, idOrRoll)
    : sql`lower(${students.rollNo}) = lower(${idOrRoll})`;

/** Restricts a query to the batches a teacher teaches. Owners see everything. */
export const batchScope = (a: Actor, column: Parameters<typeof inArray>[0]) =>
  a.role === 'owner' ? undefined : a.batchIds.length ? inArray(column, a.batchIds) : sql`false`;
