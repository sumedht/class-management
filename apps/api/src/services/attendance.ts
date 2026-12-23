import type {
  AttendanceMark,
  AttendanceRow,
  AttendanceSaveResult,
  MonthlyAttendancePage,
} from '@kc/shared';
import { and, asc, between, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { schema, type DbOrTx } from '../db/client';
import { audit } from '../lib/audit';
import { canSeeBatch, requireStaff, type Actor } from '../lib/auth';
import { addDays, addMonths, daysBetween, monthStart, today } from '../lib/dates';
import { forbidden, parse, unprocessable } from '../lib/errors';
import { paged } from '../lib/paging';
import { LOW_ATTENDANCE_PCT, loadStudents, toPublic } from './common';

const { attendanceSessions: sessions, attendanceMarks: marks, students } = schema;

const TO_DB = { P: 'present', A: 'absent', L: 'late' } as const;
const FROM_DB = { present: 'P', absent: 'A', late: 'L' } as const;
/** Teachers may correct attendance up to this many days back; the owner any time. */
export const TEACHER_EDIT_DAYS = 2;

const dayParam = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date');

function assertBatch(a: Actor, batchId: string) {
  if (!canSeeBatch(a, batchId)) throw forbidden('This batch is not assigned to you.');
}

/** Each student's marks for the batch, oldest first, from `from` to `to`. */
async function history(db: DbOrTx, batchId: string, from: string, to: string) {
  const rows = await db
    .select({ studentId: marks.studentId, status: marks.status, day: sessions.classDate })
    .from(marks)
    .innerJoin(sessions, eq(sessions.id, marks.sessionId))
    .where(and(eq(sessions.batchId, batchId), between(sessions.classDate, from, to)))
    .orderBy(asc(sessions.classDate));
  const map = new Map<string, { day: string; mark: AttendanceMark }[]>();
  for (const r of rows)
    map.set(r.studentId, [
      ...(map.get(r.studentId) ?? []),
      { day: r.day, mark: FROM_DB[r.status] },
    ]);
  return map;
}

const activeIn = (batchId: string) => [
  eq(students.batchId, batchId),
  eq(students.status, 'active'),
];

export async function getAttendance(
  db: DbOrTx,
  actor: Actor | null,
  batchId: string,
  date: string,
): Promise<AttendanceRow[]> {
  const a = requireStaff(actor);
  assertBatch(a, batchId);
  parse(dayParam, date);
  const list = await loadStudents(db, activeIn(batchId));
  const h = await history(db, batchId, addDays(date, -60), date);
  return list.map((s) => {
    const own = h.get(s.id) ?? [];
    const onDay = own.find((x) => x.day === date);
    return {
      student: toPublic(s),
      last7: own
        .filter((x) => x.day < date)
        .slice(-7)
        .map((x) => x.mark),
      mark: (onDay?.mark ?? 'P') as AttendanceMark,
      saved: !!onDay,
    };
  });
}

const saveSchema = z.object({
  batchId: z.string().uuid(),
  date: dayParam,
  marks: z.record(z.string().uuid(), z.enum(['P', 'A', 'L'])),
});

export async function saveAttendance(
  db: DbOrTx,
  actor: Actor | null,
  input: unknown,
): Promise<AttendanceSaveResult> {
  const a = requireStaff(actor);
  const { batchId, date, marks: input_ } = parse(saveSchema, input);
  assertBatch(a, batchId);
  const back = daysBetween(date, today());
  if (back < 0) throw unprocessable('Attendance cannot be marked for a future date.');
  if (a.role !== 'owner' && back > TEACHER_EDIT_DAYS)
    throw forbidden('Teachers can edit attendance only up to 2 days back. Ask the owner.');

  const ids = Object.keys(input_);
  if (!ids.length) throw unprocessable('Mark at least one student.');
  const valid = await db
    .select({ id: students.id })
    .from(students)
    .where(
      and(inArray(students.id, ids), eq(students.batchId, batchId), isNull(students.deletedAt)),
    );
  if (valid.length !== ids.length) throw unprocessable('Some students are not in this batch.');

  await db.transaction(async (tx) => {
    const [s] = await tx
      .insert(sessions)
      .values({ batchId, classDate: date, markedBy: a.id })
      .onConflictDoUpdate({
        target: [sessions.batchId, sessions.classDate],
        set: { markedBy: a.id, updatedAt: sql`now()` },
      })
      .returning({ id: sessions.id });
    await tx
      .insert(marks)
      .values(
        ids.map((studentId) => ({
          sessionId: s!.id,
          studentId,
          status: TO_DB[input_[studentId]!],
        })),
      )
      .onConflictDoUpdate({
        target: [marks.sessionId, marks.studentId],
        set: { status: sql`excluded.status`, updatedAt: sql`now()` },
      });
    await audit(
      tx,
      a,
      'attendance.save',
      { type: 'attendance_session', id: s!.id },
      {
        after: { batchId, date, count: ids.length },
      },
    );
  });

  const values = Object.values(input_);
  return {
    present: values.filter((m) => m === 'P').length,
    absent: values.filter((m) => m === 'A').length,
    late: values.filter((m) => m === 'L').length,
    absentIds: ids.filter((k) => input_[k] === 'A'),
  };
}

/** This month's register for a batch, lowest attendance first, one page at a time. */
export async function monthlyAttendance(
  db: DbOrTx,
  actor: Actor | null,
  batchId: string,
  page?: string,
): Promise<MonthlyAttendancePage> {
  const a = requireStaff(actor);
  assertBatch(a, batchId);
  const from = monthStart(today());
  const to = addDays(addMonths(from, 1), -1);
  // Only classes a student was marked in: joining mid-month is not absence.
  const m = db
    .select({
      studentId: marks.studentId,
      held: sql<number>`count(*)::int`.as('held'),
      present: sql<number>`(count(*) filter (where ${marks.status} <> 'absent'))::int`.as(
        'present',
      ),
    })
    .from(marks)
    .innerJoin(sessions, eq(sessions.id, marks.sessionId))
    .where(and(eq(sessions.batchId, batchId), between(sessions.classDate, from, to)))
    .groupBy(marks.studentId)
    .as('m');
  const pct = sql<number>`coalesce(round(100.0 * ${m.present} / ${m.held}), 100)::int`;
  const inBatch = and(isNull(students.deletedAt), ...activeIn(batchId));
  const [sum] = await db
    .select({
      total: sql<number>`count(*)::int`,
      average: sql<number>`coalesce(avg(${pct}), 0)::float`,
      perfect: sql<number>`(count(*) filter (where ${pct} = 100))::int`,
      belowIds: sql<
        string[]
      >`coalesce(array_agg(${students.id}::text) filter (where ${pct} < ${LOW_ATTENDANCE_PCT}), '{}')`,
    })
    .from(students)
    .leftJoin(m, eq(m.studentId, students.id))
    .where(inBatch);
  const { total, ...summary } = sum!;
  const list = await paged(page, Promise.resolve(total), async (limit, offset) => {
    const rows = await db
      .select({ id: students.id, present: m.present, held: m.held, pct })
      .from(students)
      .leftJoin(m, eq(m.studentId, students.id))
      .where(inBatch)
      .orderBy(pct, students.rollNo, students.id)
      .limit(limit)
      .offset(offset);
    const ids = rows.map((r) => r.id);
    const byId = new Map(
      (await loadStudents(db, [inArray(students.id, ids)])).map((s) => [s.id, toPublic(s)]),
    );
    return rows.map((r) => ({
      student: byId.get(r.id)!,
      present: r.present ?? 0,
      held: r.held ?? 0,
      pct: r.pct,
    }));
  });
  return { ...list, summary };
}

/** Students marked absent on a day (default today), for the absent-alert queue. */
export async function absentOn(db: DbOrTx, day = today()) {
  const rows = await db
    .select({ id: marks.studentId })
    .from(marks)
    .innerJoin(sessions, eq(sessions.id, marks.sessionId))
    .where(and(eq(sessions.classDate, day), eq(marks.status, 'absent')));
  return rows.map((r) => r.id);
}

/** Last `n` marks per student across all their sessions, oldest first (parent portal). */
export async function recentMarks(db: DbOrTx, studentId: string, n = 14) {
  const rows = await db
    .select({ status: marks.status })
    .from(marks)
    .innerJoin(sessions, eq(sessions.id, marks.sessionId))
    .where(eq(marks.studentId, studentId))
    .orderBy(sql`${sessions.classDate} desc`)
    .limit(n);
  return rows.reverse().map((r) => FROM_DB[r.status]);
}
