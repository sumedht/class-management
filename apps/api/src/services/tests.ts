import {
  testSchema,
  type Paged,
  type StudentTestResult,
  type Test,
  type TestInput,
} from '@kc/shared';
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { schema, type DbOrTx } from '../db/client';
import { audit } from '../lib/audit';
import { canSeeBatch, requireStaff, type Actor } from '../lib/auth';
import { forbidden, notFound, parse, unprocessable } from '../lib/errors';
import { paged } from '../lib/paging';
import { batchScope, isUuid, studentKey } from './common';

const { tests, testScores, students } = schema;

const newestFirst = [desc(tests.testDate), desc(tests.createdAt), desc(tests.id)];

/**
 * Tests with one row per active student of the batch, plus anyone who already has a mark in the
 * test (they may have moved batch or left since). A saved row with no marks means absent; no
 * saved row means not entered yet.
 */
export async function loadTests(
  db: DbOrTx,
  where: Parameters<typeof and>,
  page?: { limit: number; offset: number },
): Promise<Test[]> {
  const query = db
    .select()
    .from(tests)
    .where(and(isNull(tests.deletedAt), ...where))
    .orderBy(...newestFirst)
    .$dynamic();
  const ts = await (page ? query.limit(page.limit).offset(page.offset) : query);
  if (!ts.length) return [];
  const batchIds = [...new Set(ts.map((t) => t.batchId))];
  const scores = await db
    .select()
    .from(testScores)
    .where(
      inArray(
        testScores.testId,
        ts.map((t) => t.id),
      ),
    );
  const scoredIds = [...new Set(scores.map((s) => s.studentId))];
  const studs = await db
    .select({
      id: students.id,
      name: students.fullName,
      rollNo: students.rollNo,
      batchId: students.batchId,
      status: students.status,
    })
    .from(students)
    .where(
      and(
        isNull(students.deletedAt),
        or(
          and(inArray(students.batchId, batchIds), eq(students.status, 'active')),
          scoredIds.length ? inArray(students.id, scoredIds) : undefined,
        ),
      ),
    )
    .orderBy(students.rollNo);
  const score = new Map(scores.map((s) => [`${s.testId}:${s.studentId}`, s.marks]));
  return ts.map((t) => ({
    id: t.id,
    name: t.name,
    subject: t.subject,
    batchId: t.batchId,
    date: t.testDate,
    maxMarks: t.maxMarks,
    rows: studs
      .filter(
        (s) => (s.batchId === t.batchId && s.status === 'active') || score.has(`${t.id}:${s.id}`),
      )
      .map((s) => ({
        studentId: s.id,
        name: s.name,
        rollNo: s.rollNo,
        marks: score.get(`${t.id}:${s.id}`) ?? null,
        absent: score.get(`${t.id}:${s.id}`) === null,
      })),
  }));
}

export async function listTests(
  db: DbOrTx,
  actor: Actor | null,
  page?: string,
): Promise<Paged<Test>> {
  const a = requireStaff(actor);
  const mine = batchScope(a, tests.batchId);
  return paged(page, db.$count(tests, and(isNull(tests.deletedAt), mine)), (limit, offset) =>
    loadTests(db, [mine], { limit, offset }),
  );
}

/** One student's tests: those of their batch now, and any other test they have a mark in. */
export async function studentTests(
  db: DbOrTx,
  actor: Actor | null,
  idOrRoll: string,
  page?: string,
): Promise<Paged<StudentTestResult>> {
  const a = requireStaff(actor);
  const s = await db.query.students.findFirst({
    where: and(studentKey(idOrRoll), isNull(students.deletedAt)),
  });
  if (!s) throw notFound('Student');
  if (!canSeeBatch(a, s.batchId)) throw forbidden('This student is not in your batches.');
  const own = and(eq(testScores.testId, tests.id), eq(testScores.studentId, s.id));
  const where = and(
    isNull(tests.deletedAt),
    batchScope(a, tests.batchId),
    or(
      s.status === 'active' ? eq(tests.batchId, s.batchId) : undefined,
      sql`exists (select 1 from test_scores ts where ts.test_id = ${tests.id} and ts.student_id = ${s.id})`,
    ),
  );
  return paged(page, db.$count(tests, where), async (limit, offset) => {
    const rows = await db
      .select({ t: tests, scoreOf: testScores.studentId, marks: testScores.marks })
      .from(tests)
      .leftJoin(testScores, own)
      .where(where)
      .orderBy(...newestFirst)
      .limit(limit)
      .offset(offset);
    return rows.map(({ t, scoreOf, marks }) => ({
      id: t.id,
      name: t.name,
      subject: t.subject,
      date: t.testDate,
      maxMarks: t.maxMarks,
      marks,
      // A saved row with no marks means absent.
      absent: scoreOf !== null && marks === null,
    }));
  });
}

async function visibleTest(db: DbOrTx, a: Actor, id: string) {
  if (!isUuid(id)) throw notFound('Test');
  const [t] = await loadTests(db, [eq(tests.id, id)]);
  if (!t) throw notFound('Test');
  if (!canSeeBatch(a, t.batchId)) throw forbidden('This test is not in your batches.');
  return t;
}

export async function getTest(db: DbOrTx, actor: Actor | null, id: string) {
  return visibleTest(db, requireStaff(actor), id);
}

export async function createTest(db: DbOrTx, actor: Actor | null, input: TestInput) {
  const a = requireStaff(actor);
  const data = parse(testSchema, input);
  if (!canSeeBatch(a, data.batchId)) throw forbidden('This batch is not assigned to you.');
  const [t] = await db
    .insert(tests)
    .values({
      batchId: data.batchId,
      name: data.name,
      subject: data.subject,
      testDate: data.date,
      maxMarks: data.maxMarks,
      createdBy: a.id,
    })
    .returning({ id: tests.id });
  await audit(db, a, 'test.create', { type: 'test', id: t!.id }, { after: data });
  return visibleTest(db, a, t!.id);
}

const marksSchema = z.record(z.string().uuid(), z.number().nullable());
const clearedSchema = z.array(z.string().uuid()).max(1000).default([]);

/** `input`: marks per student, null = absent. `clearedInput`: students whose mark is removed. */
export async function saveMarks(
  db: DbOrTx,
  actor: Actor | null,
  id: string,
  input: unknown,
  clearedInput?: unknown,
) {
  const a = requireStaff(actor);
  const t = await visibleTest(db, a, id);
  const marks = parse(marksSchema, input);
  const cleared = parse(clearedSchema, clearedInput).filter((sid) => !(sid in marks));
  const inBatch = new Set(t.rows.map((r) => r.studentId));
  const entries = Object.entries(marks);
  for (const [sid, m] of entries) {
    if (!inBatch.has(sid)) throw unprocessable('Some students are not in this batch.');
    if (m !== null && (m < 0 || m > t.maxMarks))
      throw unprocessable(`Marks must be between 0 and ${t.maxMarks}.`);
  }
  await db.transaction(async (tx) => {
    if (cleared.length)
      await tx
        .delete(testScores)
        .where(and(eq(testScores.testId, t.id), inArray(testScores.studentId, cleared)));
    if (entries.length)
      await tx
        .insert(testScores)
        .values(entries.map(([studentId, m]) => ({ testId: t.id, studentId, marks: m })))
        .onConflictDoUpdate({
          target: [testScores.testId, testScores.studentId],
          set: { marks: sql`excluded.marks`, updatedAt: sql`now()` },
        });
    await audit(
      tx,
      a,
      'test.scores',
      { type: 'test', id: t.id },
      { after: { count: entries.length, cleared: cleared.length } },
    );
  });
  return visibleTest(db, a, t.id);
}
