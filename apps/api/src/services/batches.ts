/** The owner's Batches screen: add, edit, close and reopen. */
import {
  batchSchema,
  batchUpdateSchema,
  type BatchDetail,
  type BatchInput,
  type BatchPage,
} from '@kc/shared';
import { and, desc, eq, isNull, ne, sql, type SQL } from 'drizzle-orm';
import { schema, type DbOrTx } from '../db/client';
import { audit } from '../lib/audit';
import { requireOwner, type Actor } from '../lib/auth';
import { conflict, invalid, notFound, parse } from '../lib/errors';
import { paged } from '../lib/paging';
import { isUuid } from './common';

const { batches, students } = schema;

const details = (db: DbOrTx, where?: SQL) =>
  db
    .select({
      id: batches.id,
      name: batches.name,
      course: batches.course,
      academicYear: batches.academicYear,
      rollPrefix: batches.rollPrefix,
      isActive: batches.isActive,
      studentCount: sql<number>`(select count(*)::int from students s where s.batch_id = batches.id
        and s.deleted_at is null and s.status = 'active')`,
      canDelete: sql<boolean>`not exists (select 1 from students s where s.batch_id = batches.id)
        and not exists (select 1 from tests t where t.batch_id = batches.id)
        and not exists (select 1 from attendance_sessions x where x.batch_id = batches.id)
        and not exists (select 1 from exam_batches eb where eb.batch_id = batches.id)
        and not exists (select 1 from payments p where p.batch_id = batches.id)`,
    })
    .from(batches)
    .where(and(isNull(batches.deletedAt), where))
    .$dynamic();

/** One page of all batches, closed ones included, newest first. */
export async function listAll(db: DbOrTx, actor: Actor | null, page?: string): Promise<BatchPage> {
  requireOwner(actor);
  const live = isNull(batches.deletedAt);
  const list = await paged(page, db.$count(batches, live), (limit, offset) =>
    details(db).orderBy(desc(batches.createdAt), desc(batches.id)).limit(limit).offset(offset),
  );
  return { ...list, open: await db.$count(batches, and(live, eq(batches.isActive, true))) };
}

async function one(db: DbOrTx, id: string): Promise<BatchDetail> {
  const [b] = isUuid(id) ? await details(db, eq(batches.id, id)) : [];
  if (!b) throw notFound('Batch');
  return b;
}

/** Same name in the same year, or a roll prefix another batch uses, is refused. */
async function assertUnique(db: DbOrTx, data: BatchInput, exceptId?: string) {
  const other = exceptId ? ne(batches.id, exceptId) : undefined;
  const name = await db.query.batches.findFirst({
    where: and(
      eq(batches.academicYear, data.academicYear),
      sql`lower(${batches.name}) = lower(${data.name})`,
      other,
    ),
  });
  if (name) throw invalid({ name: `"${name.name}" already exists for ${data.academicYear}` });
  const prefix = await db.query.batches.findFirst({
    where: and(eq(batches.rollPrefix, data.rollPrefix), other),
  });
  if (prefix) throw invalid({ rollPrefix: `Already used by "${prefix.name}"` });
}

export async function create(db: DbOrTx, actor: Actor | null, input: BatchInput) {
  const a = requireOwner(actor);
  const data = parse(batchSchema, input);
  await assertUnique(db, data);
  const [row] = await db.insert(batches).values(data).onConflictDoNothing().returning();
  if (!row) throw invalid({ name: `This batch already exists for ${data.academicYear}` });
  await audit(db, a, 'batch.create', { type: 'batch', id: row.id }, { after: data });
  return one(db, row.id);
}

export async function update(db: DbOrTx, actor: Actor | null, id: string, input: BatchInput) {
  const a = requireOwner(actor);
  const before = await one(db, id);
  const data = parse(batchUpdateSchema(before), input);
  await assertUnique(db, data, id);
  await db.update(batches).set(data).where(eq(batches.id, id));
  await audit(db, a, 'batch.update', { type: 'batch', id }, { before, after: data });
  return one(db, id);
}

/**
 * Closing hides the batch from attendance, tests and new admissions. Its students must not be
 * left inside a hidden batch, so the caller says to finish them too (`finishStudents`).
 */
export async function setStatus(db: DbOrTx, actor: Actor | null, id: string, body: unknown) {
  const a = requireOwner(actor);
  const b = (body ?? {}) as { isActive?: unknown; finishStudents?: unknown };
  if (typeof b.isActive !== 'boolean') throw invalid({ isActive: 'Choose open or closed' });
  const isActive = b.isActive;
  await one(db, id);
  await db.transaction(async (tx) => {
    await tx.select().from(batches).where(eq(batches.id, id)).for('update');
    let finished = 0;
    if (!isActive) {
      const active = and(
        eq(students.batchId, id),
        eq(students.status, 'active'),
        isNull(students.deletedAt),
      );
      const n = await tx.$count(students, active);
      if (n && b.finishStudents !== true)
        throw conflict(
          `${n} active ${n === 1 ? 'student is' : 'students are'} still in this batch.`,
        );
      if (n) {
        await tx.update(students).set({ status: 'completed' }).where(active);
        finished = n;
      }
    }
    await tx.update(batches).set({ isActive }).where(eq(batches.id, id));
    await audit(
      tx,
      a,
      isActive ? 'batch.reopen' : 'batch.close',
      { type: 'batch', id },
      { after: { finishedStudents: finished } },
    );
  });
  return one(db, id);
}

export async function remove(db: DbOrTx, actor: Actor | null, id: string) {
  const a = requireOwner(actor);
  const b = await one(db, id);
  if (!b.canDelete)
    throw conflict(
      'This batch has students or records, so it cannot be deleted. Close it instead.',
    );
  await db.delete(batches).where(eq(batches.id, id));
  await audit(db, a, 'batch.delete', { type: 'batch', id }, { before: b });
  return { ok: true };
}
