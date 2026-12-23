/** Installment plan edits, enquiry stages, unpaid salaries and report tables. */
import { beforeAll, describe, expect, it } from 'vitest';
import { addDays, today } from '../src/lib/dates';
import { all, signIn, useApp } from './helpers';

const ctx = useApp();
let owner: Awaited<ReturnType<typeof signIn>>;

beforeAll(async () => {
  owner = await signIn(ctx.app, 'owner', 'owner123');
});

type Inst = { no: number; amount: number; dueDate: string; paid: number };

describe('installment plan', () => {
  let id: string;
  beforeAll(async () => {
    const batch = (await owner.get('/batches')).body[0];
    const s = await owner.post('/students', {
      firstName: 'Plan',
      surname: 'Student',
      batchId: batch.id,
      rollNo: 'KC-P-001',
      guardianFirstName: 'Some',
      guardianSurname: 'Parent',
      parentPhone: '9000022222',
      totalFee: 30000,
      whatsappConsent: false,
    });
    id = s.body.id;
    const pay = { amount: 12000, mode: 'Cash', date: today(), reference: '' };
    expect((await owner.post(`/students/${id}/payments`, pay)).status).toBe(200);
  });

  it('replaces the plan, sorts by due date and re-applies payments oldest first', async () => {
    const t = today();
    const res = await owner.put(`/students/${id}/installments`, {
      installments: [
        { dueDate: addDays(t, 60), amount: 10000 },
        { dueDate: t, amount: 5000 },
        { dueDate: addDays(t, 30), amount: 10000 },
        { dueDate: addDays(t, 90), amount: 7000 },
      ],
    });
    expect(res.status).toBe(200);
    const insts: Inst[] = res.body.installments;
    expect(insts.map((i) => [i.no, i.amount, i.paid])).toEqual([
      [1, 5000, 5000],
      [2, 10000, 7000],
      [3, 10000, 0],
      [4, 7000, 0],
    ]);
    expect(insts[0]!.dueDate).toBe(t);
    expect(res.body.student).toMatchObject({ totalFee: 32000, paid: 12000 });
    // The original receipt is untouched.
    expect((await owner.get(`/receipts?studentId=${id}`)).body.total).toBe(1);
  });

  it('can shrink the plan to fewer installments', async () => {
    const res = await owner.put(`/students/${id}/installments`, {
      installments: [
        { dueDate: today(), amount: 12000 },
        { dueDate: addDays(today(), 10), amount: 8000 },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.installments.map((i: Inst) => i.paid)).toEqual([12000, 0]);
    expect(res.body.student.feeStatus).toBe('on-track');
  });

  it('refuses a plan that totals less than what is already paid', async () => {
    const res = await owner.put(`/students/${id}/installments`, {
      installments: [{ dueDate: today(), amount: 11000 }],
    });
    expect(res.status).toBe(422);
    expect(res.body.error.fields.installments).toMatch(/already paid/);
  });

  it('validates every row', async () => {
    const res = await owner.put(`/students/${id}/installments`, { installments: [] });
    expect(res.status).toBe(422);
    const bad = await owner.put(`/students/${id}/installments`, {
      installments: [{ dueDate: 'soon', amount: 0 }],
    });
    expect(bad.status).toBe(422);
  });

  it('keeps payment and void working on the new plan', async () => {
    const pay = { amount: 8000, mode: 'UPI', date: today(), reference: '' };
    const r = await owner.post(`/students/${id}/payments`, pay);
    expect(r.status).toBe(200);
    expect(r.body.installmentLabel).toBe('Inst 2 of 2');
    expect((await owner.post(`/receipts/${r.body.no}/void`, { reason: 'test' })).status).toBe(200);
    const l = (await owner.get(`/students/${id}/ledger`)).body;
    expect(l.installments.map((i: Inst) => i.paid)).toEqual([12000, 0]);
    // Editing after a void ignores the void payment.
    const again = await owner.put(`/students/${id}/installments`, {
      installments: [{ dueDate: today(), amount: 20000 }],
    });
    expect(again.body.installments[0].paid).toBe(12000);
  });
});

describe('enquiry stages', () => {
  it('moves an enquiry to a new stage and follow-up date', async () => {
    const e = (await owner.get('/enquiries')).body.items[0];
    const next = addDays(today(), 2);
    const res = await owner.patch(`/enquiries/${e.id}`, {
      stage: 'Demo class',
      nextFollowUp: next,
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: e.id, stage: 'Demo class', nextFollowUp: next });
    expect((await owner.get(`/enquiries/${e.id}`)).body.stage).toBe('Demo class');
  });

  it('rejects an unknown stage and a missing enquiry', async () => {
    const e = (await owner.get('/enquiries')).body.items[0];
    const bad = await owner.patch(`/enquiries/${e.id}`, { stage: 'Maybe', nextFollowUp: today() });
    expect(bad.status).toBe(422);
    expect(bad.body.error.fields.stage).toBeTruthy();
    const missing = await owner.patch('/enquiries/00000000-0000-0000-0000-000000000000', {
      stage: 'New',
      nextFollowUp: today(),
    });
    expect(missing.status).toBe(404);
  });
});

describe('unpaid salaries', () => {
  it('adds a pending salary, counts it as owed, then marks it paid', async () => {
    const before = (await owner.get('/finance/month')).body;
    const add = await owner.post('/expenses', {
      description: 'Salary · Test Teacher',
      category: 'Salary',
      amount: 24000,
      date: today(),
      mode: 'Bank Transfer',
      paid: false,
    });
    expect(add.status).toBe(200);
    expect(add.body.paid).toBe(false);
    const mid = (await owner.get('/finance/month')).body;
    expect(mid.unpaid).toBe(before.unpaid + 24000);
    expect(mid.salaries).toBe(before.salaries + 24000);

    const future = await owner.post(`/expenses/${add.body.id}/pay`, {
      date: addDays(today(), 1),
      mode: 'UPI',
    });
    expect(future.status).toBe(422);
    const paid = await owner.post(`/expenses/${add.body.id}/pay`, { date: today(), mode: 'UPI' });
    expect(paid.status).toBe(200);
    expect(paid.body).toMatchObject({ paid: true, mode: 'UPI', date: today() });
    expect(
      (await owner.post(`/expenses/${add.body.id}/pay`, { date: today(), mode: 'UPI' })).status,
    ).toBe(409);
    const after = (await owner.get('/finance/month')).body;
    expect(after.unpaid).toBe(before.unpaid);
    expect(after.salaries).toBe(mid.salaries);
  });

  it('still shows a salary left unpaid from an earlier month', async () => {
    const lastMonth = addDays(today().slice(0, 8) + '01', -3);
    const add = await owner.post('/expenses', {
      description: 'Salary · Old Month',
      category: 'Salary',
      amount: 5000,
      date: lastMonth,
      mode: 'Cash',
      paid: false,
    });
    expect(add.status).toBe(200);
    const entries = await all(owner, '/finance/entries');
    expect(entries.some((e: { id: string }) => e.id === add.body.id)).toBe(true);
  });
});

describe('reports', () => {
  const fy = (() => {
    const t = today();
    const y = Number(t.slice(0, 4));
    const start = Number(t.slice(5, 7)) >= 4 ? y : y - 1;
    return `from=${start}-04-01&to=${start + 1}-03-31`;
  })();

  it.each(['fees', 'dues', 'attendance', 'tests', 'enquiries', 'pnl', 'students', 'receipts'])(
    'builds the %s report as a table',
    async (key) => {
      const res = await owner.get(`/reports/${key}?${fy}&format=Excel`);
      expect(res.status).toBe(200);
      expect(res.body.key).toBe(key);
      expect(res.body.columns.length).toBeGreaterThan(2);
      expect(Array.isArray(res.body.rows)).toBe(true);
      const keys = res.body.columns.map((c: { key: string }) => c.key);
      for (const row of res.body.rows) expect(Object.keys(row).sort()).toEqual([...keys].sort());
    },
  );

  it('fee collection totals match the valid payments in range, in rupees', async () => {
    const res = await owner.get(`/reports/fees?${fy}&format=PDF`);
    const sum = res.body.rows.reduce((s: number, r: { amount: number }) => s + r.amount, 0);
    expect(res.body.totals.amount).toBe(sum);
    expect(res.body.rows.every((r: { no: string }) => /^KC-/.test(r.no))).toBe(true);
    const reg = await owner.get(`/reports/receipts?${fy}&format=Excel`);
    expect(reg.body.rows.some((r: { status: string }) => r.status.startsWith('VOID'))).toBe(true);
  });

  it('filters by batch and names it in the subtitle', async () => {
    const batch = (await owner.get('/batches')).body[0];
    const res = await owner.get(`/reports/students?${fy}&format=Excel&batchId=${batch.id}`);
    expect(res.body.subtitle).toContain(batch.name);
    expect(res.body.rows.every((r: { batch: string }) => r.batch === batch.name)).toBe(true);
  });

  it('rejects bad input', async () => {
    expect((await owner.get(`/reports/nope?${fy}&format=Excel`)).status).toBe(404);
    expect(
      (await owner.get(`/reports/fees?from=2026-05-01&to=2026-04-01&format=Excel`)).status,
    ).toBe(422);
    expect((await owner.get(`/reports/students?${fy}&format=PDF`)).status).toBe(422);
    expect((await owner.get(`/reports/fees?${fy}&format=Excel&batchId=x`)).status).toBe(404);
  });
});
