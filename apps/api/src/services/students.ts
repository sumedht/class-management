import { studentSchema, type Batch, type StudentForOwner, type StudentInput } from '@kc/shared';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { schema, type DbOrTx } from '../db/client';
import { audit } from '../lib/audit';
import { canSeeBatch, requireOwner, requireStaff, type Actor } from '../lib/auth';
import { today } from '../lib/dates';
import { forbidden, invalid, notFound, parse, unprocessable } from '../lib/errors';
import { batchScope, defaultPlan, forActor, loadStudents, studentKey } from './common';

const { students, batches, guardians, studentGuardians, feeInstallments } = schema;

export async function listBatches(db: DbOrTx, actor: Actor | null): Promise<Batch[]> {
  const a = requireStaff(actor);
  const rows = await db
    .select({
      id: batches.id,
      name: batches.name,
      course: batches.course,
      studentCount: sql<number>`count(${students.id})::int`,
    })
    .from(batches)
    .leftJoin(
      students,
      and(
        eq(students.batchId, batches.id),
        isNull(students.deletedAt),
        eq(students.status, 'active'),
      ),
    )
    .where(and(isNull(batches.deletedAt), eq(batches.isActive, true), batchScope(a, batches.id)))
    .groupBy(batches.id)
    .orderBy(batches.name);
  return rows;
}

export async function listStudents(
  db: DbOrTx,
  actor: Actor | null,
  filter: { batchId?: string; q?: string },
) {
  const a = requireStaff(actor);
  if (filter.batchId && !canSeeBatch(a, filter.batchId))
    throw forbidden('This batch is not assigned to you.');
  const q = filter.q?.trim();
  const like = q ? `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%` : null;
  const rows = await loadStudents(
    db,
    [
      eq(students.status, 'active'),
      filter.batchId ? eq(students.batchId, filter.batchId) : undefined,
      batchScope(a, students.batchId),
      like
        ? a.role === 'owner'
          ? sql`(${students.fullName} ilike ${like} or ${students.rollNo} ilike ${like} or ${guardians.phone} like ${like})`
          : sql`(${students.fullName} ilike ${like} or ${students.rollNo} ilike ${like})`
        : undefined,
    ].filter((x) => x !== undefined),
  );
  return rows.map((s) => forActor(a, s));
}

export async function getStudent(db: DbOrTx, actor: Actor | null, idOrRoll: string) {
  const a = requireStaff(actor);
  const [s] = await loadStudents(db, [studentKey(idOrRoll)]);
  if (!s) throw notFound('Student');
  if (!canSeeBatch(a, s.batchId)) throw forbidden('This student is not in your batches.');
  return forActor(a, s);
}

export async function rollNumbers(db: DbOrTx, actor: Actor | null) {
  requireOwner(actor);
  const rows = await db
    .select({ rollNo: students.rollNo })
    .from(students)
    .where(isNull(students.deletedAt));
  return rows.map((r) => r.rollNo);
}

type ValidStudent = ReturnType<typeof studentSchema.parse>;

async function insertStudent(tx: DbOrTx, data: ValidStudent) {
  const [guardian] = await tx
    .insert(guardians)
    .values({ fullName: data.guardianName, phone: data.parentPhone })
    // A parent with a second child here is the same guardian: reuse the row.
    .onConflictDoUpdate({ target: guardians.phone, set: { updatedAt: sql`now()` } })
    .returning({ id: guardians.id });
  const [s] = await tx
    .insert(students)
    .values({
      rollNo: data.rollNo,
      fullName: data.name,
      batchId: data.batchId,
      joinedOn: today(),
      whatsappConsent: data.whatsappConsent,
    })
    .returning({ id: students.id });
  await tx.insert(studentGuardians).values({ studentId: s!.id, guardianId: guardian!.id });
  await tx
    .insert(feeInstallments)
    .values(defaultPlan(data.totalFee, today()).map((p) => ({ ...p, studentId: s!.id })));
  return s!.id;
}

async function assertRollFree(tx: DbOrTx, rollNos: string[]) {
  if (!rollNos.length) return [];
  const taken = await tx
    .select({ rollNo: students.rollNo })
    .from(students)
    .where(
      and(
        isNull(students.deletedAt),
        sql`lower(${students.rollNo}) in ${rollNos.map((r) => r.toLowerCase())}`,
      ),
    );
  return taken.map((t) => t.rollNo.toLowerCase());
}

async function assertBatch(tx: DbOrTx, batchId: string) {
  const b = await tx.query.batches.findFirst({
    where: and(eq(batches.id, batchId), isNull(batches.deletedAt)),
  });
  if (!b) throw invalid({ batchId: 'Pick a batch' });
}

export async function createStudent(
  db: DbOrTx,
  actor: Actor | null,
  input: StudentInput,
): Promise<StudentForOwner> {
  const a = requireOwner(actor);
  const data = parse(studentSchema, input);
  const id = await db.transaction(async (tx) => {
    await assertBatch(tx, data.batchId);
    if ((await assertRollFree(tx, [data.rollNo])).length)
      throw invalid({ rollNo: 'This roll number is already used' });
    const id = await insertStudent(tx, data);
    await audit(
      tx,
      a,
      'student.create',
      { type: 'student', id },
      { after: { rollNo: data.rollNo } },
    );
    return id;
  });
  const [s] = await loadStudents(db, [eq(students.id, id)]);
  return s!;
}

/** Bulk import: validates every row and saves nothing unless all rows are fine. */
export async function importStudents(db: DbOrTx, actor: Actor | null, rows: unknown) {
  const a = requireOwner(actor);
  if (!Array.isArray(rows) || rows.length === 0) throw unprocessable('Add at least one row.');
  if (rows.length > 500) throw unprocessable('You can import up to 500 rows at a time.');
  const valid: ValidStudent[] = rows.map((r, i) => {
    const res = studentSchema.safeParse(r);
    if (!res.success) throw unprocessable(`Row ${i + 1}: ${res.error.issues[0]?.message}`);
    return res.data;
  });
  const seen = new Set<string>();
  valid.forEach((r, i) => {
    const k = r.rollNo.toLowerCase();
    if (seen.has(k)) throw unprocessable(`Row ${i + 1}: roll number ${r.rollNo} appears twice.`);
    seen.add(k);
  });
  const ids = await db.transaction(async (tx) => {
    for (const b of new Set(valid.map((r) => r.batchId))) await assertBatch(tx, b);
    const taken = await assertRollFree(
      tx,
      valid.map((r) => r.rollNo),
    );
    if (taken.length)
      throw unprocessable(`Roll number already used: ${taken.join(', ').toUpperCase()}`);
    const ids: string[] = [];
    for (const r of valid) ids.push(await insertStudent(tx, r));
    await audit(tx, a, 'student.import', { type: 'student' }, { after: { count: ids.length } });
    return ids;
  });
  return loadStudents(db, [inArray(students.id, ids)]);
}
