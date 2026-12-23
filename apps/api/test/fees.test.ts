/** The money rules. After every scenario the books must balance: see checkFees. */
import { sql } from 'drizzle-orm';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { rupees } from '@kc/shared';
import { addDays, today } from '../src/lib/dates';
import { checkFees, spread } from '../src/services/fees';
import { type Client, all, newBatch, newStudent, payment, signIn, useApp } from './helpers';

const ctx = useApp();
let owner: Client;
let batchId: string;
beforeAll(async () => {
  owner = await signIn(ctx.app, 'owner', 'owner123');
  batchId = (await newBatch(owner)).id;
});
afterEach(async () => expect(await checkFees(ctx.db)).toEqual([]));

const student = async (totalFee = 30000) => (await newStudent(owner, batchId, { totalFee })).id;
const pay = (id: string, amount: unknown, over = {}, key?: string) =>
  owner.post(
    `/students/${id}/payments`,
    payment(amount, over),
    key ? { 'idempotency-key': key } : {},
  );
const ledger = async (id: string) => (await owner.get(`/students/${id}/ledger`)).body;
const paidRow = async (id: string) =>
  (await ledger(id)).installments.map((i: { paid: number }) => i.paid);

describe('amounts as people type them', () => {
  it.each([
    [90000, 90000],
    ['90000', 90000],
    ['90,000', 90000],
    ['₹ 90,000', 90000],
    ['Rs. 1,20,000', 120000],
    ['500.00', 500],
  ])('reads %s as %i', (v, n) => expect(rupees.parse(v)).toBe(n));
  it.each(['', '0', 0, -5, '-5', '1e5', '90k', '100.50', '10000001', null, NaN, 'abc'])(
    'refuses %s',
    (v) => expect(rupees.safeParse(v).success).toBe(false),
  );
});

describe('spread', () => {
  const plan = [
    { seq: 1, amountPaise: 100 },
    { seq: 2, amountPaise: 100 },
    { seq: 3, amountPaise: 50 },
  ];
  it('fills the earliest installment first, across payments', () => {
    const { paid, allocs } = spread(
      [
        { id: 'a', amountPaise: 150 },
        { id: 'b', amountPaise: 60 },
      ],
      plan,
    );
    expect([...paid.values()]).toEqual([100, 100, 10]);
    expect(allocs).toEqual([
      { paymentId: 'a', seq: 1, amountPaise: 100 },
      { paymentId: 'a', seq: 2, amountPaise: 50 },
      { paymentId: 'b', seq: 2, amountPaise: 50 },
      { paymentId: 'b', seq: 3, amountPaise: 10 },
    ]);
  });
  it('never drops money that does not fit', () => {
    expect(() => spread([{ id: 'a', amountPaise: 251 }], plan)).toThrow(/does not fit/);
  });
});

describe('payments', () => {
  it('splits a fee that does not divide by 3 without losing a rupee', async () => {
    const id = await student(10000);
    const l = await ledger(id);
    expect(l.installments.reduce((s: number, i: { amount: number }) => s + i.amount, 0)).toBe(
      10000,
    );
    expect((await pay(id, 10000)).status).toBe(200);
    expect((await ledger(id)).student).toMatchObject({ paid: 10000, totalFee: 10000 });
  });

  it('accepts "12,500" and refuses anything above the balance, even by ₹1', async () => {
    const id = await student();
    const r = await pay(id, '12,500');
    expect(r.body).toMatchObject({ amount: 12500, paidToDate: 12500, totalFee: 30000 });
    expect((await pay(id, 17501)).status).toBe(422);
    expect((await pay(id, 17500)).status).toBe(200);
    expect((await pay(id, 1)).status).toBe(422);
  });

  it.each([0, -100, 10.5, '1e3', ''])('refuses the amount %s', async (amount) => {
    const id = await student();
    expect((await pay(id, amount)).body.error.fields.amount).toBeTruthy();
    expect(await paidRow(id)).toEqual([0, 0, 0]);
  });

  it.each([addDays(today(), 1), '2026-02-30', '0026-12-01', 'yesterday'])(
    'refuses the date %s',
    async (date) => {
      const id = await student();
      expect((await pay(id, 100, { date })).body.error.fields.date).toBeTruthy();
    },
  );

  it('saves one receipt when the same form is sent many times at once', async () => {
    const id = await student();
    const rs = await Promise.all(Array.from({ length: 6 }, () => pay(id, 5000, {}, `k-${id}`)));
    expect(rs.every((r) => r.status === 200)).toBe(true);
    expect(new Set(rs.map((r) => r.body.no)).size).toBe(1);
    expect(await paidRow(id)).toEqual([5000, 0, 0]);
  });

  it('refuses a changed amount or another student under a used form key', async () => {
    const id = await student();
    await pay(id, 5000, {}, `c-${id}`);
    expect((await pay(id, 6000, {}, `c-${id}`)).status).toBe(409);
    expect((await pay(await student(), 5000, {}, `c-${id}`)).status).toBe(409);
    expect(await paidRow(id)).toEqual([5000, 0, 0]);
  });

  it('cannot be overpaid by two payments at the same moment', async () => {
    const id = await student();
    const rs = await Promise.all([pay(id, 20000), pay(id, 20000), pay(id, 20000)]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 422, 422]);
    expect((await ledger(id)).student.paid).toBe(20000);
  });

  it('gives every receipt its own number, also when many are saved at once', async () => {
    const ids = await Promise.all(Array.from({ length: 6 }, () => student()));
    const rs = await Promise.all(ids.map((id) => pay(id, 100)));
    const nos = rs.map((r) => Number(r.body.no.slice(-4))).sort((a, b) => a - b);
    expect(nos).toEqual(nos.map((_, i) => nos[0]! + i));
  });
});

describe('voiding', () => {
  it('moves later payments up, so an earlier installment is never left unpaid', async () => {
    const id = await student();
    const first = await pay(id, 10000);
    await pay(id, 10000);
    expect(await paidRow(id)).toEqual([10000, 10000, 0]);
    await owner.post(`/receipts/${first.body.no}/void`, { reason: 'Cheque bounced' });
    expect(await paidRow(id)).toEqual([10000, 0, 0]);
    const r = (await owner.get(`/receipts/${first.body.no}`)).body;
    expect(r).toMatchObject({ voided: true, voidReason: 'Cheque bounced', amount: 10000 });
  });

  it('voids once when pressed twice at once, and needs a reason', async () => {
    const id = await student();
    const { no } = (await pay(id, 10000)).body;
    expect((await owner.post(`/receipts/${no}/void`, { reason: ' ' })).status).toBe(422);
    const rs = await Promise.all(
      [1, 2].map(() => owner.post(`/receipts/${no}/void`, { reason: 'Twice' })),
    );
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await paidRow(id)).toEqual([0, 0, 0]);
  });
});

describe('totals agree with each other', () => {
  it('counts payments, voids and students who left the same way everywhere', async () => {
    const sums = async () => {
      const s = (await owner.get('/fees/summary')).body;
      const paid = await all(owner, '/fees/dues?tab=paid');
      const overdue = await all(owner, '/fees/dues?tab=overdue');
      const add = (x: { amount: number }[]) => x.reduce((a, d) => a + d.amount, 0);
      expect(add(paid)).toBe(s.collectedMonth);
      expect(paid).toHaveLength(s.paymentsMonth);
      expect(add(overdue)).toBe(s.overdueTotal);
      const d = (await owner.get('/dashboard')).body;
      expect([d.collectedMonth, d.overdueTotal]).toEqual([s.collectedMonth, s.overdueTotal]);
      return s;
    };
    const id = await student();
    const s0 = await sums();
    const r = await pay(id, 4000);
    const s1 = await sums();
    expect(s1.collectedMonth).toBe(s0.collectedMonth + 4000);
    expect(s1.outstanding).toBe(s0.outstanding - 4000);
    await owner.post(`/students/${id}/status`, { status: 'left' });
    expect((await sums()).collectedMonth).toBe(s1.collectedMonth);
    await owner.post(`/receipts/${r.body.no}/void`, { reason: 'wrong student' });
    expect((await sums()).collectedMonth).toBe(s0.collectedMonth);
  });

  it('shows an installment due today as due, not overdue', async () => {
    const id = await student();
    const has = async (tab: string) =>
      (await all(owner, `/fees/dues?tab=${tab}`)).some(
        (d: { studentId: string }) => d.studentId === id,
      );
    expect(await has('soon')).toBe(true);
    expect(await has('overdue')).toBe(false);
  });
});

describe('many changes at once', () => {
  it('stays balanced through random payments, voids and plan edits', async () => {
    // A fixed seed: a failure can be repeated exactly.
    let seed = 20261223;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const ids = await Promise.all([student(), student(45001), student(9999)]);
    const receipts: string[] = [];
    for (let round = 0; round < 25; round++) {
      const jobs = Array.from({ length: 4 }, async () => {
        const id = ids[rnd(ids.length)]!;
        const what = rnd(4);
        const amount = 1 + rnd(9000);
        const date = addDays(today(), -rnd(40));
        const parts = 1 + rnd(5);
        const victim = receipts[rnd(Math.max(1, receipts.length))];
        if (what < 2) {
          const r = await pay(id, amount, { date });
          if (r.status === 200) receipts.push(r.body.no);
          return r.status;
        }
        if (what === 2 && victim)
          return (await owner.post(`/receipts/${victim}/void`, { reason: 'random' })).status;
        const installments = Array.from({ length: parts }, (_, i) => ({
          dueDate: addDays(today(), i * 20 - 30),
          amount: 4000 + amount + i,
        }));
        return (await owner.put(`/students/${id}/installments`, { installments })).status;
      });
      for (const code of await Promise.all(jobs)) expect([200, 409, 422]).toContain(code);
      expect(await checkFees(ctx.db)).toEqual([]);
    }
    for (const id of ids) {
      const l = await ledger(id);
      const receipts = await all(owner, `/receipts?studentId=${id}`);
      const valid = receipts.filter((r: { voided?: boolean }) => !r.voided);
      const sum = valid.reduce((a: number, r: { amount: number }) => a + r.amount, 0);
      expect(l.student.paid).toBe(sum);
      expect(l.student.paid).toBeLessThanOrEqual(l.student.totalFee);
    }
  });
});

describe('checkFees', () => {
  it('notices when the records do not match', async () => {
    const id = await student();
    await pay(id, 500);
    await ctx.db
      .transaction(async (tx) => {
        await tx.execute(
          sql`update fee_installments set paid_paise = 60000 where student_id = ${id} and seq = 1`,
        );
        const found = await checkFees(tx);
        expect(found.join('\n')).toMatch(/installments show ₹600 paid, receipts total ₹500/);
        throw new Error('undo');
      })
      .catch((e: Error) => {
        if (e.message !== 'undo') throw e;
      });
  });
});
