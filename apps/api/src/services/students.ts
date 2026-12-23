import {
  fullName,
  studentSchema,
  studentUpdateSchema,
  type Batch,
  type StudentForOwner,
  type StudentInput,
  type StudentPage,
  type StudentUpdateInput,
} from '@kc/shared';
import { and, eq, inArray, isNull, ne, sql, type SQL } from 'drizzle-orm';
import { schema, type DbOrTx } from '../db/client';
import { audit } from '../lib/audit';
import { canSeeBatch, requireOwner, requireStaff, type Actor } from '../lib/auth';
import { today } from '../lib/dates';
import { conflict, forbidden, invalid, notFound, parse, unprocessable } from '../lib/errors';
import { likeOf, paged } from '../lib/paging';
import {
  batchScope,
  defaultPlan,
  forActor,
  loadStudents,
  studentConditions,
  studentKey,
  studentSearch,
} from './common';
import { lockStudent } from './fees';

const { students, batches, guardians, studentGuardians, feeInstallments, payments } = schema;

export async function listBatches(db: DbOrTx, actor: Actor | null): Promise<Batch[]> {
  const a = requireStaff(actor);
  const rows = await db
    .select({
      id: batches.id,
      name: batches.name,
      course: batches.course,
      rollPrefix: batches.rollPrefix,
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
  opts: { batchId?: string; q?: string; filter?: string; page?: string },
): Promise<StudentPage> {
  const a = requireStaff(actor);
  if (opts.batchId && !canSeeBatch(a, opts.batchId))
    throw forbidden('This batch is not assigned to you.');
  const owner = a.role === 'owner';
  const like = likeOf(opts.q);
  const base = [
    opts.batchId ? eq(students.batchId, opts.batchId) : undefined,
    batchScope(a, students.batchId),
    like ? studentSearch(like, owner) : undefined,
  ].filter((x) => x !== undefined);
  const active = eq(students.status, 'active');
  const is = studentConditions();
  // Only the owner sees fees, and only the owner looks up students who left.
  const filter = owner ? opts.filter : undefined;
  const where = [
    ...base,
    // 'left' covers everyone no longer studying here.
    filter === 'left' ? ne(students.status, 'active') : active,
    ...(filter === 'overdue' || filter === 'soon' || filter === 'low' ? [is[filter]] : []),
  ];
  const list = await paged(
    opts.page,
    db.$count(students, and(isNull(students.deletedAt), ...where)),
    (limit, offset) => loadStudents(db, where, { limit, offset }),
  );
  const result = { ...list, items: list.items.map((s) => forActor(a, s)) };
  if (!owner) return result;
  const n = (cond: SQL) => sql<number>`(count(*) filter (where ${cond}))::int`;
  const [counts] = await db
    .select({
      all: n(active),
      overdue: n(sql`${active} and ${is.overdue}`),
      soon: n(sql`${active} and ${is.soon}`),
      low: n(sql`${active} and ${is.low}`),
      left: n(ne(students.status, 'active')),
    })
    .from(students)
    // Keeps column names qualified inside the sub-selects.
    .innerJoin(batches, eq(batches.id, students.batchId))
    .where(and(isNull(students.deletedAt), ...base));
  return { ...result, counts: counts! };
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
    .values({
      fullName: fullName(data.guardianFirstName, data.guardianSurname),
      surname: data.guardianSurname,
      phone: data.parentPhone,
    })
    // A parent with a second child here is the same guardian: reuse the row.
    .onConflictDoUpdate({ target: guardians.phone, set: { updatedAt: sql`now()` } })
    .returning({ id: guardians.id });
  const [s] = await tx
    .insert(students)
    .values({
      rollNo: data.rollNo,
      fullName: fullName(data.firstName, data.surname),
      surname: data.surname,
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
  // Locked so the batch cannot be closed while a student is being put into it.
  const [b] = await tx
    .select()
    .from(batches)
    .where(and(eq(batches.id, batchId), isNull(batches.deletedAt)))
    .for('share');
  if (!b) throw invalid({ batchId: 'Pick a batch' });
  if (!b.isActive) throw invalid({ batchId: `${b.name} is closed. Pick another batch.` });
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

/* ------------------------------------------------------------------ correcting a student */

/**
 * Finds or makes the parent record for a corrected name and phone.
 * The phone number identifies a parent: a parent with two children here is one record.
 */
async function moveGuardian(
  tx: DbOrTx,
  studentId: string,
  name: { fullName: string; surname: string },
  phone: string,
) {
  const links = await tx
    .select({ guardianId: studentGuardians.guardianId, phone: guardians.phone })
    .from(studentGuardians)
    .innerJoin(guardians, eq(guardians.id, studentGuardians.guardianId))
    .where(and(eq(studentGuardians.studentId, studentId), eq(studentGuardians.isPrimary, true)));
  const current = links[0];
  if (current?.phone === phone) {
    await tx.update(guardians).set(name).where(eq(guardians.id, current.guardianId));
    return;
  }
  // A new number: link this student only, so a brother or sister keeps their own contact.
  const [g] = await tx
    .insert(guardians)
    .values({ ...name, phone })
    .onConflictDoUpdate({ target: guardians.phone, set: { ...name, updatedAt: sql`now()` } })
    .returning({ id: guardians.id });
  await tx.delete(studentGuardians).where(eq(studentGuardians.studentId, studentId));
  await tx.insert(studentGuardians).values({ studentId, guardianId: g!.id });
}

const oneStudent = async (db: DbOrTx, id: string) =>
  (await loadStudents(db, [eq(students.id, id)]))[0]!;

export async function updateStudent(
  db: DbOrTx,
  actor: Actor | null,
  idOrRoll: string,
  input: StudentUpdateInput,
): Promise<StudentForOwner> {
  const a = requireOwner(actor);
  const id = await db.transaction(async (tx) => {
    const s = await lockStudent(tx, idOrRoll);
    const before = await oneStudent(tx, s.id);
    const data = parse(studentUpdateSchema(before), input);
    if (data.batchId !== s.batchId) await assertBatch(tx, data.batchId);
    if (
      data.rollNo.toLowerCase() !== s.rollNo.toLowerCase() &&
      (await assertRollFree(tx, [data.rollNo])).length
    )
      throw invalid({ rollNo: 'This roll number is already used' });
    await tx
      .update(students)
      .set({
        fullName: fullName(data.firstName, data.surname),
        surname: data.surname,
        rollNo: data.rollNo,
        batchId: data.batchId,
      })
      .where(eq(students.id, s.id));
    await moveGuardian(
      tx,
      s.id,
      {
        fullName: fullName(data.guardianFirstName, data.guardianSurname),
        surname: data.guardianSurname,
      },
      data.parentPhone,
    );
    const pick = ({ name, rollNo, batchName, guardianName, parentPhone }: StudentForOwner) => ({
      name,
      rollNo,
      batchName,
      guardianName,
      parentPhone,
    });
    await audit(
      tx,
      a,
      'student.update',
      { type: 'student', id: s.id },
      { before: pick(before), after: pick(await oneStudent(tx, s.id)) },
    );
    return s.id;
  });
  return oneStudent(db, id);
}

/** Marks a student as left (or back). Their fees, receipts and marks stay. */
export async function setStudentStatus(
  db: DbOrTx,
  actor: Actor | null,
  idOrRoll: string,
  status: unknown,
): Promise<StudentForOwner> {
  const a = requireOwner(actor);
  if (status !== 'active' && status !== 'left') throw invalid({ status: 'Choose active or left' });
  const id = await db.transaction(async (tx) => {
    const s = await lockStudent(tx, idOrRoll);
    if (status === 'active') await assertBatch(tx, s.batchId);
    await tx.update(students).set({ status }).where(eq(students.id, s.id));
    await audit(
      tx,
      a,
      'student.status',
      { type: 'student', id: s.id },
      { before: { status: s.status }, after: { status } },
    );
    return s.id;
  });
  return oneStudent(db, id);
}

/** For a student added by mistake. Anyone with a receipt is kept, because receipts must stay. */
export async function deleteStudent(db: DbOrTx, actor: Actor | null, idOrRoll: string) {
  const a = requireOwner(actor);
  return db.transaction(async (tx) => {
    const s = await lockStudent(tx, idOrRoll);
    const paid = await tx.query.payments.findFirst({ where: eq(payments.studentId, s.id) });
    if (paid)
      throw conflict(
        `${s.fullName} has fee receipts, which must be kept. Mark the student as left instead.`,
      );
    await tx.update(students).set({ deletedAt: new Date() }).where(eq(students.id, s.id));
    await audit(
      tx,
      a,
      'student.delete',
      { type: 'student', id: s.id },
      { before: { name: s.fullName, rollNo: s.rollNo } },
    );
    return { ok: true };
  });
}
