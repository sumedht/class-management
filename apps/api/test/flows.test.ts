import { beforeAll, describe, expect, it } from 'vitest';
import { today, addDays } from '../src/lib/dates';
import { signIn, useApp } from './helpers';

const ctx = useApp();
let owner: Awaited<ReturnType<typeof signIn>>;
let teacher: Awaited<ReturnType<typeof signIn>>;

beforeAll(async () => {
  owner = await signIn(ctx.app, 'owner', 'owner123');
  teacher = await signIn(ctx.app, '9822012345', '1234', 'teacher');
});

describe('students', () => {
  it('adds a student with a 3-installment fee plan and rejects a duplicate roll number', async () => {
    const batch = (await owner.get('/batches')).body[0];
    const input = {
      name: 'Test Student',
      batchId: batch.id,
      rollNo: 'KC-T-001',
      guardianName: 'Test Parent',
      parentPhone: '+91 90000 00001',
      totalFee: 45000,
      whatsappConsent: true,
    };
    const res = await owner.post('/students', input);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ parentPhone: '9000000001', totalFee: 45000, paid: 0 });
    const ledger = await owner.get(`/students/${res.body.id}/ledger`);
    expect(ledger.body.installments.map((i: { amount: number }) => i.amount)).toEqual([
      15000, 15000, 15000,
    ]);
    const dup = await owner.post('/students', { ...input, rollNo: 'kc-t-001' });
    expect(dup.status).toBe(422);
    expect(dup.body.error.fields.rollNo).toBeTruthy();
  });

  it('returns field errors from the shared schema', async () => {
    const res = await owner.post('/students', { name: '', parentPhone: '123' });
    expect(res.status).toBe(422);
    expect(res.body.error.fields).toHaveProperty('name');
    expect(res.body.error.fields).toHaveProperty('parentPhone');
  });

  it('imports all rows or none', async () => {
    const batch = (await owner.get('/batches')).body[1];
    const row = (n: number) => ({
      name: `Bulk ${n}`,
      batchId: batch.id,
      rollNo: `KC-B-${n}`,
      guardianName: 'Parent',
      parentPhone: `91111111${String(n).padStart(2, '0')}`,
      totalFee: 30000,
      whatsappConsent: false,
    });
    const bad = await owner.post('/students/import', {
      rows: [row(1), { ...row(2), parentPhone: '12' }],
    });
    expect(bad.status).toBe(422);
    expect((await owner.get('/students?q=Bulk')).body).toHaveLength(0);
    const ok = await owner.post('/students/import', { rows: [row(1), row(2)] });
    expect(ok.status).toBe(200);
    expect(ok.body).toHaveLength(2);
  });
});

describe('fees', () => {
  it('records a payment once per idempotency key, allocates oldest first and voids it back', async () => {
    const s = (await owner.get('/students?q=KC-T-001')).body[0];
    const pay = { amount: 20000, mode: 'UPI', date: today(), reference: '', sendWhatsapp: false };
    const key = { 'idempotency-key': 'test-key-1' };
    const r1 = await owner.post(`/students/${s.id}/payments`, pay, key);
    const r2 = await owner.post(`/students/${s.id}/payments`, pay, key);
    expect(r1.status).toBe(200);
    expect(r2.body.no).toBe(r1.body.no);
    expect(r1.body.no).toMatch(/^KC-\d{4}-\d{2}-\d{4}$/);
    expect(r1.body.installmentLabel).toBe('Inst 1–2 of 3');
    let ledger = (await owner.get(`/students/${s.id}/ledger`)).body;
    expect(ledger.student.paid).toBe(20000);
    expect(ledger.installments.map((i: { paid: number }) => i.paid)).toEqual([15000, 5000, 0]);

    const over = await owner.post(`/students/${s.id}/payments`, { ...pay, amount: 30000 });
    expect(over.status).toBe(422);
    expect(over.body.error.fields.amount).toMatch(/balance/);

    const v = await owner.post(`/receipts/${r1.body.no}/void`, { reason: 'Entered twice' });
    expect(v.status).toBe(200);
    expect(v.body.voided).toBe(true);
    expect((await owner.post(`/receipts/${r1.body.no}/void`, { reason: 'again' })).status).toBe(
      409,
    );
    ledger = (await owner.get(`/students/${s.id}/ledger`)).body;
    expect(ledger.student.paid).toBe(0);
  });

  it('rejects future payment dates and bank transfers without a reference', async () => {
    const s = (await owner.get('/students?q=KC-T-001')).body[0];
    const base = {
      amount: 100,
      mode: 'UPI',
      date: addDays(today(), 3),
      reference: '',
      sendWhatsapp: false,
    };
    expect(
      (await owner.post(`/students/${s.id}/payments`, base)).body.error.fields.date,
    ).toBeTruthy();
    const bt = await owner.post(`/students/${s.id}/payments`, {
      ...base,
      date: today(),
      mode: 'Bank Transfer',
    });
    expect(bt.body.error.fields.reference).toBeTruthy();
  });
});

describe('attendance and tests', () => {
  it('lets a teacher mark today and 2 days back, but not 3 days back or in the future', async () => {
    const batch = (await teacher.get('/batches')).body[0];
    const rows = (await teacher.get(`/attendance?batchId=${batch.id}&date=${today()}`)).body;
    const marks = Object.fromEntries(
      rows.map((r: { student: { id: string } }, i: number) => [r.student.id, i === 0 ? 'A' : 'P']),
    );
    const ok = await teacher.put('/attendance', { batchId: batch.id, date: today(), marks });
    expect(ok.status).toBe(200);
    expect(ok.body.absent).toBe(1);
    const again = (await teacher.get(`/attendance?batchId=${batch.id}&date=${today()}`)).body;
    expect(again[0].mark).toBe('A');
    expect(again[0].saved).toBe(true);
    expect(
      (await teacher.put('/attendance', { batchId: batch.id, date: addDays(today(), -2), marks }))
        .status,
    ).toBe(200);
    expect(
      (await teacher.put('/attendance', { batchId: batch.id, date: addDays(today(), -3), marks }))
        .status,
    ).toBe(403);
    expect(
      (await owner.put('/attendance', { batchId: batch.id, date: addDays(today(), -3), marks }))
        .status,
    ).toBe(200);
    expect(
      (await owner.put('/attendance', { batchId: batch.id, date: addDays(today(), 1), marks }))
        .status,
    ).toBe(422);
    const q = await owner.get('/whatsapp/queue?kind=absent');
    expect(q.body.map((r: { studentId: string }) => r.studentId)).toContain(rows[0].student.id);
  });

  it('lets a teacher create a test and enter marks within range', async () => {
    const batch = (await teacher.get('/batches')).body[0];
    const t = await teacher.post('/tests', {
      name: 'Quiz',
      subject: 'Physics',
      batchId: batch.id,
      date: today(),
      maxMarks: 20,
    });
    expect(t.status).toBe(200);
    const sid = t.body.rows[0].studentId;
    expect((await teacher.put(`/tests/${t.body.id}/scores`, { marks: { [sid]: 25 } })).status).toBe(
      422,
    );
    const ok = await teacher.put(`/tests/${t.body.id}/scores`, { marks: { [sid]: 18.5 } });
    expect(ok.body.rows[0].marks).toBe(18.5);
  });
});

describe('staff access', () => {
  it('creates a teacher with a PIN that works, and revoking access signs them out', async () => {
    const batch = (await owner.get('/batches')).body[0];
    const created = await owner.post('/staff', {
      name: 'New Teacher',
      mobile: '9000011111',
      role: 'Teacher',
      subject: 'Biology',
      batchIds: [batch.id],
    });
    expect(created.status).toBe(200);
    expect(created.body.pin).toMatch(/^\d{4}$/);
    expect(created.body.staff.status).toBe('Invite pending');
    const t = await signIn(ctx.app, '9000011111', created.body.pin, 'teacher');
    expect((await t.get('/batches')).body).toHaveLength(1);
    await owner.post(`/staff/${created.body.staff.id}/status`, { status: 'Revoked' });
    expect((await t.get('/batches')).status).toBe(401);
  });
});
