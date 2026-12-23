/** Batches screen, correcting students, and marks that are cleared or absent. */
import { splitName } from '@kc/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { today } from '../src/lib/dates';
import { checkFees } from '../src/services/fees';
import { type Client, all, newBatch, newStudent, payment, signIn, useApp } from './helpers';

const ctx = useApp();
let owner: Client;
beforeAll(async () => {
  owner = await signIn(ctx.app, 'owner', 'owner123');
});
type Named = { name: string }[];
const names = (r: Named | { body: Named }) => ('body' in r ? r.body : r).map((x) => x.name);

describe('WhatsApp reminders are paused', () => {
  it.each(['absent', 'fees', 'attendance'])('refuses the %s list', async (kind) => {
    const r = await owner.get(`/whatsapp/queue?kind=${kind}`);
    expect(r.status).toBe(409);
    expect(r.body.error.message).toMatch(/paused/);
    expect(r.raw.body).not.toMatch(/\d{10}/);
  });
  it('refuses to log a send', async () => {
    const s = (await owner.get('/students')).body.items[0];
    const r = await owner.post('/whatsapp/log', { studentId: s.id, kind: 'fees' });
    expect(r.status).toBe(409);
  });
});

describe('batches', () => {
  it('adds a batch that is then offered everywhere', async () => {
    const b = await newBatch(owner, { rollPrefix: 'neet9z' });
    expect(b).toMatchObject({ rollPrefix: 'NEET9Z', isActive: true, canDelete: true });
    expect(names(await owner.get('/batches'))).toContain(b.name);
  });

  it('refuses bad details and duplicates', async () => {
    const b = await newBatch(owner);
    const body = { name: 'Another', course: 'JEE', academicYear: '2026-27', rollPrefix: 'ZZ77' };
    const field = async (over: object) =>
      Object.keys((await owner.post('/batches', { ...body, ...over })).body.error.fields);
    expect(await field({ academicYear: '2026-28' })).toEqual(['academicYear']);
    expect(await field({ rollPrefix: 'A-1' })).toEqual(['rollPrefix']);
    expect(await field({ name: ' ' })).toEqual(['name']);
    expect(await field({ name: b.name.toUpperCase() })).toEqual(['name']);
    expect(await field({ rollPrefix: b.rollPrefix.toLowerCase() })).toEqual(['rollPrefix']);
  });

  it('edits a batch, also when only the course changes', async () => {
    const b = await newBatch(owner);
    const r = await owner.patch(`/batches/${b.id}`, {
      name: b.name,
      course: 'NEET',
      academicYear: '2027-28',
      rollPrefix: b.rollPrefix,
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ course: 'NEET', academicYear: '2027-28' });
  });

  it('closes a batch only when its students are dealt with, and reopens it', async () => {
    const b = await newBatch(owner);
    const s = await newStudent(owner, b.id);
    const refused = await owner.post(`/batches/${b.id}/status`, { isActive: false });
    expect(refused.status).toBe(409);
    expect(names(await owner.get('/batches'))).toContain(b.name);

    const closed = await owner.post(`/batches/${b.id}/status`, {
      isActive: false,
      finishStudents: true,
    });
    expect(closed.body.isActive).toBe(false);
    expect(names(await owner.get('/batches'))).not.toContain(b.name);
    expect(names(await all(owner, '/batches/all'))).toContain(b.name);
    expect(names(await all(owner, '/students'))).not.toContain(s.name);
    expect(names(await all(owner, '/students?filter=left'))).toContain(s.name);

    // Nobody can be put into a closed batch, or come back to it.
    await expect(newStudent(owner, b.id)).rejects.toThrow(/closed/);
    expect((await owner.post(`/students/${s.id}/status`, { status: 'active' })).status).toBe(422);

    expect((await owner.post(`/batches/${b.id}/status`, { isActive: true })).status).toBe(200);
    expect((await owner.post(`/students/${s.id}/status`, { status: 'active' })).status).toBe(200);
    expect(names(await all(owner, '/students'))).toContain(s.name);
  });

  it('deletes only a batch that was never used', async () => {
    const empty = await newBatch(owner);
    expect((await owner.del(`/batches/${empty.id}`)).status).toBe(200);
    expect(names(await all(owner, '/batches/all'))).not.toContain(empty.name);
    const used = await newBatch(owner);
    await newStudent(owner, used.id);
    expect((await owner.del(`/batches/${used.id}`)).status).toBe(409);
    expect((await owner.del('/batches/nope')).status).toBe(404);
  });
});

describe('correcting a student', () => {
  const edit = (s: Record<string, unknown>, over: object = {}) => ({
    firstName: splitName(s.name as string, s.surname as string).first,
    surname: s.surname,
    batchId: s.batchId,
    rollNo: s.rollNo,
    guardianFirstName: splitName(s.guardianName as string, s.guardianSurname as string).first,
    guardianSurname: s.guardianSurname,
    parentPhone: s.parentPhone,
    ...over,
  });

  it('saves a new name, roll number and parent, and leaves the fees alone', async () => {
    const b = await newBatch(owner);
    const s = await newStudent(owner, b.id);
    await owner.post(`/students/${s.id}/payments`, payment(5000));
    const r = await owner.patch(
      `/students/${s.id}`,
      edit(s, {
        firstName: ' Fixed  Middle ',
        surname: 'Name',
        rollNo: s.rollNo + 'x',
        guardianFirstName: 'Fixed',
      }),
    );
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      name: 'Fixed Middle Name',
      surname: 'Name',
      rollNo: s.rollNo + 'X',
      guardianName: 'Fixed Parent',
      totalFee: 30000,
      paid: 5000,
    });
  });

  it('changes one child’s parent number without touching the other child', async () => {
    const b = await newBatch(owner);
    const phone = '9333300001';
    const one = await newStudent(owner, b.id, { parentPhone: phone, guardianFirstName: 'Shared' });
    const two = await newStudent(owner, b.id, { parentPhone: phone, guardianFirstName: 'Shared' });
    await owner.patch(
      `/students/${one.id}`,
      edit(one, { parentPhone: '9333300002', guardianFirstName: 'Uncle' }),
    );
    expect((await owner.get(`/students/${one.id}`)).body).toMatchObject({
      parentPhone: '9333300002',
      guardianName: 'Uncle Parent',
    });
    expect((await owner.get(`/students/${two.id}`)).body).toMatchObject({
      parentPhone: phone,
      guardianName: 'Shared Parent',
    });
  });

  it('refuses a roll number someone else has, a bad phone and a closed batch', async () => {
    const b = await newBatch(owner);
    const closed = await newBatch(owner);
    await owner.post(`/batches/${closed.id}/status`, { isActive: false });
    const s = await newStudent(owner, b.id);
    const other = await newStudent(owner, b.id);
    const field = async (over: object) =>
      Object.keys((await owner.patch(`/students/${s.id}`, edit(s, over))).body.error.fields);
    expect(await field({ rollNo: other.rollNo.toLowerCase() })).toEqual(['rollNo']);
    expect(await field({ parentPhone: '12345' })).toEqual(['parentPhone']);
    expect(await field({ batchId: closed.id })).toEqual(['batchId']);
  });

  it('keeps old receipts and marks when the batch changes', async () => {
    const from = await newBatch(owner);
    const to = await newBatch(owner);
    const s = await newStudent(owner, from.id);
    const paid = await owner.post(`/students/${s.id}/payments`, payment(1000));
    const t = await owner.post('/tests', {
      name: 'Before move',
      subject: 'Maths',
      batchId: from.id,
      date: today(),
      maxMarks: 10,
    });
    await owner.put(`/tests/${t.body.id}/scores`, { marks: { [s.id]: 7 } });
    const moved = await owner.patch(`/students/${s.id}`, edit(s, { batchId: to.id }));
    expect(moved.body.batchName).toBe(to.name);
    expect((await owner.get(`/receipts/${paid.body.no}`)).body.batchName).toBe(from.name);
    const row = (await owner.get(`/tests/${t.body.id}`)).body.rows[0];
    expect(row).toMatchObject({ studentId: s.id, marks: 7 });
    const later = await owner.post(`/students/${s.id}/payments`, payment(500));
    expect(later.body.batchName).toBe(to.name);
  });

  it('takes a student who left off the daily lists but still counts what they owe', async () => {
    const b = await newBatch(owner);
    const s = await newStudent(owner, b.id);
    const before = (await owner.get('/fees/summary')).body;
    await owner.post(`/students/${s.id}/status`, { status: 'left' });
    const after = (await owner.get('/fees/summary')).body;
    expect(after.outstanding).toBe(before.outstanding - 30000);
    expect(after.leftOwing).toBe(before.leftOwing + 30000);
    expect(names(await all(owner, '/students'))).not.toContain(s.name);
    // They can still pay.
    expect((await owner.post(`/students/${s.id}/payments`, payment(30000))).status).toBe(200);
    expect((await owner.get('/fees/summary')).body.leftOwing).toBe(before.leftOwing);
    expect((await owner.post(`/students/${s.id}/status`, { status: 'gone' })).status).toBe(422);
  });

  it('deletes only a student without receipts, and frees the roll number', async () => {
    const b = await newBatch(owner);
    const s = await newStudent(owner, b.id);
    expect((await owner.del(`/students/${s.id}`)).status).toBe(200);
    expect((await owner.get(`/students/${s.id}`)).status).toBe(404);
    const again = await newStudent(owner, b.id, { rollNo: s.rollNo });
    const r = await owner.post(`/students/${again.id}/payments`, payment(100));
    await owner.post(`/receipts/${r.body.no}/void`, { reason: 'mistake' });
    // Even a voided receipt must keep its student.
    expect((await owner.del(`/students/${again.id}`)).status).toBe(409);
    expect(await checkFees(ctx.db)).toEqual([]);
  });
});

describe('test marks', () => {
  it('keeps AB, tells it apart from "not entered", and lets a mark be removed', async () => {
    const b = await newBatch(owner);
    const [x, y, z] = [
      await newStudent(owner, b.id),
      await newStudent(owner, b.id),
      await newStudent(owner, b.id),
    ];
    const t = await owner.post('/tests', {
      name: 'Marks',
      subject: 'Maths',
      batchId: b.id,
      date: today(),
      maxMarks: 50,
    });
    const url = `/tests/${t.body.id}`;
    const rows = async () =>
      Object.fromEntries(
        (await owner.get(url)).body.rows.map(
          (r: { studentId: string; marks: number | null; absent: boolean }) => [
            r.studentId,
            r.absent ? 'AB' : r.marks,
          ],
        ),
      );
    await owner.put(`${url}/scores`, { marks: { [x.id]: 0, [y.id]: null } });
    expect(await rows()).toEqual({ [x.id]: 0, [y.id]: 'AB', [z.id]: null });
    const r = await owner.put(`${url}/scores`, { marks: { [z.id]: 41.5 }, cleared: [x.id, y.id] });
    expect(r.status).toBe(200);
    expect(await rows()).toEqual({ [x.id]: null, [y.id]: null, [z.id]: 41.5 });
  });

  it('keeps the marks of a student who left', async () => {
    const b = await newBatch(owner);
    const s = await newStudent(owner, b.id);
    const t = await owner.post('/tests', {
      name: 'Left',
      subject: 'Maths',
      batchId: b.id,
      date: today(),
      maxMarks: 50,
    });
    await owner.put(`/tests/${t.body.id}/scores`, { marks: { [s.id]: 20 } });
    await owner.post(`/students/${s.id}/status`, { status: 'left' });
    expect((await owner.get(`/tests/${t.body.id}`)).body.rows).toHaveLength(1);
  });
});
