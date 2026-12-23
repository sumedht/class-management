/** Lists come from the server 10 at a time, newest first; search and filters cover every record. */
import { beforeAll, describe, expect, it } from 'vitest';
import { PAGE_SIZE, type Student, type StudentForOwner } from '@kc/shared';
import { addDays, today } from '../src/lib/dates';
import { type Client, all, newBatch, newStudent, payment, signIn, useApp } from './helpers';

const ctx = useApp();
let owner: Client;
let batch: { id: string; name: string };
/** Oldest first, as they were added. */
const made: Awaited<ReturnType<typeof newStudent>>[] = [];

beforeAll(async () => {
  owner = await signIn(ctx.app, 'owner', 'owner123');
  batch = await newBatch(owner);
  for (let i = 0; i < 23; i++) made.push(await newStudent(owner, batch.id));
});

const ids = (xs: { id: string }[]) => xs.map((x) => x.id);
const page = async (url: string, n: number | string) => {
  const r = await owner.get(`${url}${url.includes('?') ? '&' : '?'}page=${n}`);
  expect(r.status).toBe(200);
  return r.body;
};

describe('pages', () => {
  it('gives 10 at a time, newest first, with the total', async () => {
    const url = `/students?batchId=${batch.id}`;
    const newest = ids(made).reverse();
    const pages = [await page(url, 1), await page(url, 2), await page(url, 3)];
    expect(PAGE_SIZE).toBe(10);
    expect(pages.map((p) => p.items.length)).toEqual([10, 10, 3]);
    expect(pages.flatMap((p) => ids(p.items))).toEqual(newest);
    for (const p of pages) expect(p).toMatchObject({ total: 23, pageSize: 10 });
    expect(ids((await owner.get(url)).body.items)).toEqual(newest.slice(0, 10));
  });

  it('gives the last page when asked for one past the end, and page 1 for nonsense', async () => {
    const url = `/students?batchId=${batch.id}`;
    expect(await page(url, 99)).toMatchObject({ page: 3, total: 23 });
    for (const bad of ['0', '-2', 'abc', '1.5', ''])
      expect(await page(url, bad)).toMatchObject({ page: 1 });
    expect(await page('/students?q=no-such-student', 4)).toEqual({
      items: [],
      total: 0,
      page: 1,
      pageSize: 10,
      counts: { all: 0, overdue: 0, soon: 0, low: 0, left: 0 },
    });
  });

  it('keeps the order when many are added at the same moment', async () => {
    const b = await newBatch(owner);
    const rows = Array.from({ length: 15 }, (_, i) => ({
      firstName: 'Many',
      surname: 'Paste',
      batchId: b.id,
      rollNo: `PG-${b.id.slice(-6)}-${i}`,
      guardianFirstName: 'Some',
      guardianSurname: 'Parent',
      parentPhone: `81${String(Date.now()).slice(-6)}${String(i).padStart(2, '0')}`,
      totalFee: 9000,
      whatsappConsent: false,
    }));
    expect((await owner.post('/students/import', { rows })).status).toBe(200);
    const got = await all(owner, `/students?batchId=${b.id}`);
    expect(new Set(ids(got)).size).toBe(15);
  });

  it.each([
    '/students',
    '/students?filter=left',
    '/batches/all',
    '/staff',
    '/tests',
    '/enquiries',
    '/receipts',
    '/finance/entries',
    '/reports/exports',
    '/fees/dues?tab=overdue',
    '/fees/dues?tab=soon',
    '/fees/dues?tab=paid',
  ])('%s never sends more than 10 and lists each record once', async (url) => {
    const first = await page(url, 1);
    expect(first.items.length).toBe(Math.min(10, first.total));
    const rows = await all(owner, url);
    expect(rows).toHaveLength(first.total);
    expect(new Set(rows.map((r) => JSON.stringify(r))).size).toBe(first.total);
  });
});

describe('search and filters look at every record', () => {
  it('finds a student who is not on page 1, by name, roll number or phone', async () => {
    const oldest = made[0]!;
    expect(ids((await page('/students', 1)).items)).not.toContain(oldest.id);
    for (const q of [oldest.surname, oldest.rollNo, oldest.parentPhone])
      expect(ids((await page(`/students?q=${q}`, 1)).items)).toEqual([oldest.id]);
  });

  it('filters and counts students the way their own fee status and attendance say', async () => {
    const day = today();
    const marks = Object.fromEntries(made.map((s, i) => [s.id, i % 2 ? 'A' : 'P']));
    await owner.put('/attendance', { batchId: batch.id, date: day, marks });
    // One overdue, one fully paid, one not due for a month.
    const plan = (id: string, dueDate: string) =>
      owner.put(`/students/${id}/installments`, { installments: [{ dueDate, amount: 30000 }] });
    await plan(made[1]!.id, addDays(day, -1));
    await owner.post(`/students/${made[2]!.id}/payments`, payment(30000));
    await plan(made[3]!.id, addDays(day, 8));
    await plan(made[4]!.id, addDays(day, 7));
    await owner.post(`/students/${made[5]!.id}/status`, { status: 'left' });

    for (const url of [`/students?batchId=${batch.id}`, '/students?']) {
      const every = (await all(owner, url)) as StudentForOwner[];
      const want: Record<string, Student[]> = {
        overdue: every.filter((s) => s.feeStatus === 'overdue'),
        soon: every.filter((s) => s.feeStatus === 'due-soon'),
        low: every.filter((s) => s.attendancePct < 75),
      };
      const { counts } = await page(url, 1);
      expect(counts.all).toBe(every.length);
      for (const [f, list] of Object.entries(want)) {
        expect(ids(await all(owner, `${url}&filter=${f}`))).toEqual(ids(list));
        expect(counts[f]).toBe(list.length);
      }
    }
    const { counts } = await page(`/students?batchId=${batch.id}`, 1);
    expect(counts).toEqual({ all: 22, overdue: 1, soon: 19, low: 10, left: 1 });
  });

  it('searches fees and receipts beyond page 1', async () => {
    for (let i = 0; i < 12; i++)
      expect((await owner.post(`/students/${made[6]!.id}/payments`, payment(100))).status).toBe(
        200,
      );
    const target = made[2]!;
    expect(
      (await page('/receipts', 1)).items.some(
        (r: { studentId: string }) => r.studentId === target.id,
      ),
    ).toBe(false);
    for (const url of ['/receipts', '/fees/dues?tab=paid']) {
      const r = await page(`${url}${url.includes('?') ? '&' : '?'}q=${target.rollNo}`, 1);
      expect(r).toMatchObject({ total: 1, items: [{ studentId: target.id, amount: 30000 }] });
    }
    const own = await page(`/receipts?studentId=${made[6]!.id}`, 2);
    expect(own).toMatchObject({ total: 12, page: 2 });
    expect(own.items).toHaveLength(2);
    const nos = (await all(owner, `/receipts?studentId=${made[6]!.id}`)).map((r) => r.no);
    expect(nos).toEqual([...nos].sort().reverse());
  });

  it('lists every overdue installment in the total, latest due date first', async () => {
    const rows = await all(owner, '/fees/dues?tab=overdue');
    const s = (await owner.get('/fees/summary')).body;
    expect(rows).toHaveLength(s.overdueCount);
    expect(rows.reduce((a, d) => a + d.amount, 0)).toBe(s.overdueTotal);
    const dates = rows.map((d) => d.dueDate);
    expect(dates).toEqual([...dates].sort().reverse());
    const soon = await all(owner, '/fees/dues?tab=soon');
    expect(soon).toHaveLength(s.dueSoonCount);
    expect(soon.reduce((a, d) => a + d.amount, 0)).toBe(s.dueSoonTotal);
    const d = (await owner.get('/dashboard')).body;
    const { counts } = await page('/students', 1);
    expect([d.overdueCount, d.lowAttendanceCount]).toEqual([s.overdueCount, counts.low]);
  });

  it('pages enquiries by tab, source and search, with counts over all of them', async () => {
    const before = (await page('/enquiries', 1)).counts;
    const stamp = String(Date.now()).slice(-7);
    for (let i = 0; i < 12; i++) {
      const r = await owner.post('/enquiries', {
        firstName: i ? 'Pager' : 'Firstone',
        surname: 'Lead',
        parentFirstName: 'Some',
        parentSurname: 'Parent',
        phone: `7${stamp}${String(i).padStart(2, '0')}`,
        courseInterest: 'JEE',
        source: i % 2 ? 'Website' : 'Walk-in',
        nextFollowUp: addDays(today(), i ? 1 : 0),
      });
      expect(r.status).toBe(200);
    }
    const p1 = await page('/enquiries?tab=New', 1);
    expect(p1.counts).toMatchObject({
      all: before.all + 12,
      New: before.New + 12,
      today: before.today + 1,
    });
    expect(p1.total).toBe(before.New + 12);
    expect(p1.items.every((e: { name: string }) => e.name === 'Pager Lead')).toBe(true);
    expect(await page(`/enquiries?q=7${stamp}00`, 1)).toMatchObject({
      total: 1,
      items: [{ name: 'Firstone Lead' }],
    });
    expect((await page(`/enquiries?q=7${stamp}&source=Website`, 1)).total).toBe(6);
  });
});

describe('other lists', () => {
  it('pages the monthly report but works out its summary from the whole batch', async () => {
    const url = `/attendance/monthly?batchId=${batch.id}`;
    const first = await page(url, 1);
    const rows = await all(owner, url);
    expect(first.items).toHaveLength(10);
    expect(rows).toHaveLength(first.total);
    const pcts = rows.map((r) => r.pct);
    expect(pcts).toEqual([...pcts].sort((a, b) => a - b));
    expect(first.summary.average).toBeCloseTo(pcts.reduce((a, b) => a + b, 0) / pcts.length);
    expect(first.summary.perfect).toBe(pcts.filter((p) => p === 100).length);
    expect(first.summary.belowIds.sort()).toEqual(
      rows
        .filter((r) => r.pct < 75)
        .map((r) => r.student.id)
        .sort(),
    );
  });

  it("pages one student's test results, newest test first", async () => {
    const s = made[0]!;
    for (let i = 0; i < 11; i++) {
      const t = await owner.post('/tests', {
        name: `Paged ${i}`,
        subject: 'Maths',
        batchId: batch.id,
        date: addDays(today(), -i),
        maxMarks: 50,
      });
      if (i < 2)
        await owner.put(`/tests/${t.body.id}/scores`, { marks: { [s.id]: i ? null : 40 } });
    }
    const p = await page(`/students/${s.id}/tests`, 1);
    expect(p.total).toBe(11);
    expect(p.items.slice(0, 3)).toMatchObject([
      { name: 'Paged 0', marks: 40, absent: false },
      { name: 'Paged 1', marks: null, absent: true },
      { name: 'Paged 2', marks: null, absent: false },
    ]);
    // After leaving, only tests with a mark stay.
    expect((await page(`/students/${made[5]!.id}/tests`, 1)).total).toBe(0);
  });

  it('pages finance entries while the totals count all of them', async () => {
    const before = (await owner.get('/finance/month')).body;
    for (let i = 0; i < 12; i++)
      await owner.post('/expenses', {
        description: `Paged expense ${i}`,
        category: 'Misc',
        amount: 10,
        date: today(),
        mode: 'Cash',
        paid: i !== 0,
      });
    const after = (await owner.get('/finance/month')).body;
    expect(after.other).toBe(before.other + 120);
    expect((await page('/finance/entries', 1)).items[0].description).toBe('Paged expense 11');
    const unpaid = (await all(owner, '/finance/entries')).filter((e) => !e.paid);
    expect(unpaid.map((e) => e.description)).toContain('Paged expense 0');
    expect(unpaid.reduce((a, e) => a + e.amount, 0)).toBe(after.unpaid);
    const salary = await all(owner, '/finance/entries?filter=salary');
    expect(salary.every((e) => e.category === 'Salary')).toBe(true);
  });

  it('remembers exports, newest first, and still exports every record', async () => {
    const range = `from=${today()}&to=${today()}&batchId=${batch.id}`;
    const report = await owner.get(`/reports/students?${range}&format=Excel`);
    expect(report.body.rows.length).toBeGreaterThan(20);
    await owner.get(`/reports/fees?${range}&format=PDF`);
    const { items } = await page('/reports/exports', 1);
    expect(items.slice(0, 2)).toMatchObject([
      { key: 'fees', format: 'PDF', from: today(), batchId: batch.id },
      { key: 'students', format: 'Excel' },
    ]);
    expect(items[0].subtitle).toContain(batch.name);
  });
});

describe('teachers', () => {
  it('get pages of their own batches only, without the owner counts', async () => {
    const teacher = await signIn(ctx.app, '9822012345', '1234', 'teacher');
    const mine = ids((await teacher.get('/batches')).body);
    const r = await teacher.get('/students?filter=overdue');
    expect(r.body).not.toHaveProperty('counts');
    // The fee filter is ignored, so it cannot be used to learn who owes money.
    expect(r.body.total).toBe((await teacher.get('/students')).body.total);
    for (const s of await all(teacher, '/students')) expect(mine).toContain(s.batchId);
    for (const t of await all(teacher, '/tests')) expect(mine).toContain(t.batchId);
    expect((await teacher.get(`/students/${made[0]!.id}/tests`)).status).toBe(403);
    expect((await teacher.get(`/attendance/monthly?batchId=${batch.id}`)).status).toBe(403);
  });
});
