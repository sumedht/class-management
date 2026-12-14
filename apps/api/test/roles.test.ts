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
  'totalFee',
  'paid',
  'feeStatus',
  'whatsappConsent',
];

describe('teacher privacy', () => {
  it('never sends fee or parent fields to a teacher', async () => {
    const list = await teacher.get('/students');
    expect(list.status).toBe(200);
    expect(list.body.length).toBeGreaterThan(0);
    for (const s of list.body) for (const f of PRIVATE_FIELDS) expect(s).not.toHaveProperty(f);
    const one = await teacher.get(`/students/${list.body[0].id}`);
    for (const f of PRIVATE_FIELDS) expect(one.body).not.toHaveProperty(f);
  });

  it('only shows the teacher their own batches', async () => {
    const mine = await teacher.get('/batches');
    const all = await owner.get('/batches');
    expect(mine.body.length).toBe(3);
    expect(all.body.length).toBe(4);
    for (const b of all.body) expect(b.studentCount).toBeGreaterThanOrEqual(4);
    const other = all.body.find(
      (b: { id: string }) => !mine.body.some((m: { id: string }) => m.id === b.id),
    );
    expect((await teacher.get(`/students?batchId=${other.id}`)).status).toBe(403);
    expect((await teacher.get(`/attendance?batchId=${other.id}&date=2026-01-01`)).status).toBe(403);
    const students = await owner.get(`/students?batchId=${other.id}`);
    expect((await teacher.get(`/students/${students.body[0].id}`)).status).toBe(403);
  });

  it('does not let a teacher search by parent phone', async () => {
    const s = (await owner.get('/students')).body[0];
    const hits = await teacher.get(`/students?q=${s.parentPhone}`);
    expect(hits.body).toHaveLength(0);
  });

  it.each([
    ['GET', '/dashboard'],
    ['GET', '/fees/summary'],
    ['GET', '/fees/dues?tab=overdue'],
    ['GET', '/receipts'],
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
    ['POST', '/reports/export'],
  ])('teacher gets 403 on %s %s', async (method, url) => {
    const res = method === 'GET' ? await teacher.get(url) : await teacher.post(url, {});
    expect(res.status).toBe(403);
  });
});
