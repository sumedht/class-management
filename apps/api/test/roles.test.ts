import { beforeAll, describe, expect, it } from 'vitest';
import { signIn, useApp } from './helpers';

const ctx = useApp();
let owner: Awaited<ReturnType<typeof signIn>>;
let teacher: Awaited<ReturnType<typeof signIn>>;

beforeAll(async () => {
  owner = await signIn(ctx.app, 'owner', 'owner123');
  teacher = await signIn(ctx.app, '9822012345', '1234', 'teacher');
});

const PRIVATE_FIELDS = [
  'parentPhone',
  'guardianName',
  'guardianSurname',
  'totalFee',
  'paid',
  'feeStatus',
  'whatsappConsent',
];

describe('teacher privacy', () => {
  it('never sends fee or parent fields to a teacher', async () => {
    const list = await teacher.get('/students');
    expect(list.status).toBe(200);
    expect(list.body.items.length).toBeGreaterThan(0);
    for (const s of list.body.items)
      for (const f of PRIVATE_FIELDS) expect(s).not.toHaveProperty(f);
    const one = await teacher.get(`/students/${list.body.items[0].id}`);
    for (const f of PRIVATE_FIELDS) expect(one.body).not.toHaveProperty(f);
  });

  it('only shows the teacher their own batches', async () => {
    const mine = await teacher.get('/batches');
    const all = await owner.get('/batches');
    // Other test files add their own batches; look only at the demo ones.
    all.body = all.body.filter((b: { name: string }) => !b.name.startsWith('Batch '));
    expect(mine.body.length).toBe(3);
    expect(all.body.length).toBe(4);
    for (const b of all.body) expect(b.studentCount).toBeGreaterThanOrEqual(4);
    const other = all.body.find(
      (b: { id: string }) => !mine.body.some((m: { id: string }) => m.id === b.id),
    );
    expect((await teacher.get(`/students?batchId=${other.id}`)).status).toBe(403);
    expect((await teacher.get(`/attendance?batchId=${other.id}&date=2026-01-01`)).status).toBe(403);
    const students = await owner.get(`/students?batchId=${other.id}`);
    expect((await teacher.get(`/students/${students.body.items[0].id}`)).status).toBe(403);
  });

  it('does not let a teacher search by parent phone', async () => {
    const s = (await owner.get('/students')).body.items[0];
    const hits = await teacher.get(`/students?q=${s.parentPhone}`);
    expect(hits.body.items).toHaveLength(0);
  });

  it.each([
    ['GET', '/dashboard'],
    ['GET', '/fees/summary'],
    ['GET', '/fees/dues?tab=overdue'],
    ['GET', '/receipts'],
    ['GET', '/finance/entries'],
    ['GET', '/reports/exports'],
    ['GET', '/receipts/KC-2026-27-0001'],
    ['POST', '/receipts/KC-2026-27-0001/void'],
    ['GET', '/students/KC11A-001/ledger'],
    ['POST', '/students/KC11A-001/payments'],
    ['GET', '/students/roll-numbers'],
    ['POST', '/students'],
    ['POST', '/students/import'],
    ['GET', '/whatsapp/queue?kind=fees'],
    ['POST', '/whatsapp/log'],
    ['GET', '/enquiries'],
    ['POST', '/enquiries'],
    ['GET', '/staff'],
    ['POST', '/staff'],
    ['GET', '/finance/month'],
    ['POST', '/expenses'],
    ['POST', '/expenses/00000000-0000-0000-0000-000000000000/pay'],
    ['PUT', '/students/KC11A-001/installments'],
    ['PATCH', '/students/KC11A-001'],
    ['POST', '/students/KC11A-001/status'],
    ['DELETE', '/students/KC11A-001'],
    ['GET', '/batches/all'],
    ['POST', '/batches'],
    ['PATCH', '/batches/00000000-0000-0000-0000-000000000000'],
    ['POST', '/batches/00000000-0000-0000-0000-000000000000/status'],
    ['DELETE', '/batches/00000000-0000-0000-0000-000000000000'],
    ['POST', '/staff/00000000-0000-0000-0000-000000000000/reset-pin'],
    ['PATCH', '/enquiries/00000000-0000-0000-0000-000000000000'],
    ['GET', '/reports/students?from=2026-04-01&to=2027-03-31&format=Excel'],
    ['GET', '/reports/fees?from=2026-04-01&to=2027-03-31&format=PDF'],
  ] as const)('teacher gets 403 on %s %s', async (method, url) => {
    const res = await teacher.call(method, url, method === 'GET' ? undefined : {});
    expect(res.status).toBe(403);
  });
});
