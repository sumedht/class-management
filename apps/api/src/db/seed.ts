/**
 * Fills an EMPTY local database with fake demo data. Every name and phone number is made up.
 * Never point this at production, and never load real student data on a laptop.
 *
 * Demo sign-ins (local only):
 *   owner / owner123                 (owner)
 *   9822012345 / 1234                (teacher, Sushma Joshi)
 *   KC11A-003 / 1234 on Parent tab   (parent portal)
 */
import { eq, sql } from 'drizzle-orm';
import { splitName } from '@kc/shared';
import type { AttendanceMark, ExpenseInput, PaymentMode } from '@kc/shared';
import { schema, createDb, type Db } from './client';
import { hashSecret, type Actor } from '../lib/auth';
import { addDays, today } from '../lib/dates';
import { recordPayment } from '../services/fees';
import { addExpense } from '../services/office';
import { saveAttendance } from '../services/attendance';
import { createTest, saveMarks } from '../services/tests';
import { createEnquiry } from '../services/office';

/** Small deterministic random so the demo data is the same every time. */
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

const BATCHES = [
  { key: 'b11a', name: '11th Batch A', course: 'JEE Foundation', prefix: 'KC11A' },
  { key: 'b11b', name: '11th Batch B', course: 'JEE Foundation', prefix: 'KC11B' },
  { key: 'b12a', name: '12th Batch A', course: 'JEE & Boards', prefix: 'KC12A' },
  { key: 'b12b', name: '12th Batch B', course: 'CET & Boards', prefix: 'KC12B' },
] as const;

const NAMES: Record<string, string[]> = {
  b11a: [
    'Aarav Patil',
    'Sakshi Deshmukh',
    'Omkar Jadhav',
    'Tanvi Kulkarni',
    'Pranav Shinde',
    'Rutuja Pawar',
    'Siddharth More',
    'Vaishnavi Gaikwad',
    'Aditya Joshi',
    'Yash Chavan',
    'Neha Bhosale',
  ],
  b11b: ['Riya Thorat', 'Gauri Nikam', 'Atharva Salunkhe', 'Soham Bhagat', 'Pallavi Ghule'],
  b12a: ['Isha Kadam', 'Harsh Mane', 'Kunal Wagh', 'Sneha Pande', 'Rohan Bhosale'],
  b12b: ['Prachi Ghule', 'Mrunal Desai', 'Kartik Sawant', 'Yash Lokhande'],
};
const LOW_ATTENDANCE = ['Siddharth More', 'Omkar Jadhav', 'Yash Chavan', 'Neha Bhosale'];
const PARENT_FIRST = [
  'Sunita',
  'Ramesh',
  'Vandana',
  'Suresh',
  'Anita',
  'Prakash',
  'Meena',
  'Vijay',
];
const DUE_SOON = ['KC11B-002', 'KC12A-003', 'KC12B-001'];

const STAFF = [
  {
    name: 'Sushma Joshi',
    mobile: '9822012345',
    title: 'Teacher',
    subject: 'Physics',
    batches: ['b11a', 'b11b', 'b12a'],
    signedIn: true,
  },
  {
    name: 'Rahul Patwardhan',
    mobile: '9822054321',
    title: 'Teacher',
    subject: 'Chemistry',
    batches: ['b11a', 'b12b'],
    signedIn: true,
  },
  {
    name: 'Neha Kulkarni',
    mobile: '9822099887',
    title: 'Teacher',
    subject: 'Maths',
    batches: ['b11b', 'b12a', 'b12b'],
    signedIn: true,
  },
  {
    name: 'Amit Shirke',
    mobile: '9822077665',
    title: 'Front desk',
    subject: '',
    batches: ['b11a', 'b11b', 'b12a', 'b12b'],
    signedIn: false,
  },
];

const ENQUIRIES = [
  ['Atharva Kale', 'Kale family', '9822041873', '10th → 11th JEE', 'Referral', 'Demo class', 0],
  ['Mrunal Desai', 'Desai family', '9764022519', '11th JEE', 'Website', 'Follow-up', 0],
  [
    'Rohan Bhosale',
    'Bhosale family',
    '9096077431',
    '12th Boards + CET',
    'Walk-in',
    'Follow-up',
    -1,
  ],
  ['Sneha Pande', 'Pande family', '8805013396', '11th JEE', 'Instagram', 'New', 0],
  ['Kartik Sawant', 'Sawant family', '9552064480', 'Repeater JEE', 'Pamphlet', 'Demo class', 0],
  ['Prachi Ghule', 'Ghule family', '7030192255', '11th JEE', 'Referral', 'Follow-up', 2],
  ['Yash Lokhande', 'Lokhande family', '9850838172', '10th → 11th JEE', 'Website', 'New', 1],
  ['Ketan Pawar', 'Pawar family', '9822110022', '11th JEE', 'Walk-in', 'Admitted', -10],
] as const;

const EXPENSES: [number, string, ExpenseInput['category'], PaymentMode, number, boolean?][] = [
  [0, 'Salary · Sushma Joshi', 'Salary', 'Bank Transfer', 85000],
  [0, 'Salary · Rahul Patwardhan', 'Salary', 'Bank Transfer', 80000],
  [-2, 'Instagram ads · admissions', 'Marketing', 'UPI', 18000],
  [-4, 'DPP printing · 900 sets', 'Printing', 'Cash', 14400],
  [-9, 'Rent · this month', 'Rent', 'Cheque', 80000],
  [-9, 'Electricity bill', 'Electricity', 'UPI', 15000],
  [-11, 'Internet & software', 'Internet', 'UPI', 18000],
  [0, 'Salary · Neha Kulkarni', 'Salary', 'Bank Transfer', 82000, false],
  [0, 'Salary · Amit Shirke', 'Salary', 'Bank Transfer', 24000, false],
];

export async function seed(db: Db) {
  const [{ n }] = (await db.execute(
    sql`select count(*)::int as n from staff_users`,
  )) as unknown as [{ n: number }];
  if (n > 0)
    throw new Error(
      'Database already has data. Run `pnpm --filter @kc/api db:reset` first (local only).',
    );

  const rnd = seeded(42);
  const day0 = today();

  // Owner and staff
  const [owner] = await db
    .insert(schema.staffUsers)
    .values({
      username: 'owner',
      fullName: 'Owner Account',
      role: 'owner',
      title: 'Owner',
      passwordHash: await hashSecret('owner123'),
      mustChangePassword: false,
    })
    .returning();
  const actor: Actor = {
    kind: 'staff',
    id: owner!.id,
    sessionId: owner!.id,
    ip: null,
    role: 'owner',
    batchIds: [],
    user: { id: owner!.id, name: owner!.fullName, initials: 'OA', role: 'owner', batchIds: [] },
  };

  const batchId: Record<string, string> = {};
  for (const b of BATCHES) {
    const [row] = await db
      .insert(schema.batches)
      .values({ name: b.name, course: b.course, academicYear: '2026-27', rollPrefix: b.prefix })
      .returning();
    batchId[b.key] = row!.id;
  }

  const pinHash = await hashSecret('1234');
  for (const s of STAFF) {
    const [u] = await db
      .insert(schema.staffUsers)
      .values({
        username: s.mobile,
        fullName: s.name,
        phone: s.mobile,
        role: 'teacher',
        title: s.title,
        subject: s.subject,
        passwordHash: pinHash,
        mustChangePassword: false,
        lastLoginAt: s.signedIn ? new Date(Date.now() - rnd() * 86_400_000) : null,
      })
      .returning();
    await db
      .insert(schema.teacherBatches)
      .values(s.batches.map((k) => ({ staffUserId: u!.id, batchId: batchId[k]! })));
  }

  // Students, guardians, fee plans (3 × ₹30,000) and payments
  const classDays = Array.from({ length: 20 }, (_, i) => addDays(day0, -20 + i))
    .filter(
      (d) => new Date(d + 'T00:00:00Z').getUTCDay() !== 0, // no class on Sundays
    )
    .slice(-14);
  const studentIds: Record<string, string[]> = {};
  const paymentsToMake: { id: string; amount: number }[] = [];
  const allMarks: Record<string, Record<string, Record<string, AttendanceMark>>> = {};

  for (const b of BATCHES) {
    studentIds[b.key] = [];
    for (const [i, name] of NAMES[b.key]!.entries()) {
      const roll = `${b.prefix}-${String(i + 1).padStart(3, '0')}`;
      const low = LOW_ATTENDANCE.includes(name);
      const marks = classDays.map((): AttendanceMark => {
        const r = rnd();
        if (low) return r < 0.35 ? 'A' : r < 0.4 ? 'L' : 'P';
        return r < 0.06 ? 'A' : r < 0.12 ? 'L' : 'P';
      });
      const paidOptions = [90000, 60000, 30000, 30000, 60000];
      const paid = DUE_SOON.includes(roll)
        ? 30000
        : paidOptions[Math.floor(rnd() * paidOptions.length)]!;
      const last = name.split(' ')[1] ?? '';
      const phone = `9${String(800000000 + Math.floor(rnd() * 199999999)).slice(0, 9)}`;

      const [g] = await db
        .insert(schema.guardians)
        .values({
          fullName: `${PARENT_FIRST[i % PARENT_FIRST.length]} ${last}`,
          phone,
          portalPinHash: roll === 'KC11A-003' ? pinHash : null,
        })
        .onConflictDoUpdate({ target: schema.guardians.phone, set: { updatedAt: sql`now()` } })
        .returning();
      const [s] = await db
        .insert(schema.students)
        .values({
          rollNo: roll,
          fullName: name,
          batchId: batchId[b.key]!,
          joinedOn: addDays(day0, -100),
          whatsappConsent: rnd() > 0.1,
        })
        .returning();
      await db.insert(schema.studentGuardians).values({ studentId: s!.id, guardianId: g!.id });
      const dues = [-90, DUE_SOON.includes(roll) ? 4 : -14, 63];
      await db.insert(schema.feeInstallments).values(
        dues.map((d, k) => ({
          studentId: s!.id,
          seq: k + 1,
          dueDate: addDays(day0, d),
          amountPaise: 3_000_000,
        })),
      );
      studentIds[b.key]!.push(s!.id);
      for (let paidSoFar = 0; paidSoFar < paid; paidSoFar += 30000)
        paymentsToMake.push({ id: s!.id, amount: 30000 });
      classDays.forEach((d, k) => {
        ((allMarks[b.key] ??= {})[d] ??= {})[s!.id] = marks[k]!;
      });
    }
  }

  // Payments in date order so receipt numbers increase with dates.
  const modes: PaymentMode[] = ['Cash', 'UPI', 'Bank Transfer', 'Cheque'];
  const dated = paymentsToMake.map((p, i) => ({
    ...p,
    date: addDays(day0, -Math.floor(rnd() * 120) - 1),
    mode: modes[i % 4]!,
  }));
  dated.sort((x, y) => x.date.localeCompare(y.date));
  for (const [i, p] of dated.entries())
    await recordPayment(db, actor, p.id, {
      amount: p.amount,
      mode: p.mode,
      date: p.date,
      reference:
        p.mode === 'Cheque'
          ? String(100_450 + i)
          : p.mode === 'Bank Transfer'
            ? `REF${4500 + i}`
            : '',
    });

  // Attendance for the last 14 class days
  for (const b of BATCHES)
    for (const d of classDays)
      await saveAttendance(db, actor, {
        batchId: batchId[b.key],
        date: d,
        marks: allMarks[b.key]![d]!,
      });

  // Tests
  const t1 = await createTest(db, actor, {
    name: 'Unit Test 4 · Rotational Motion',
    subject: 'Physics',
    batchId: batchId.b11a!,
    date: day0,
    maxMarks: 50,
  });
  const scores1 = [45, 48, 21, 44, 33, 36, null, 41, 38, 29, 31];
  await saveMarks(
    db,
    actor,
    t1.id,
    Object.fromEntries(t1.rows.map((r, i) => [r.studentId, scores1[i] ?? null])),
  );
  const t2 = await createTest(db, actor, {
    name: 'Unit Test 3 · Chemical Bonding',
    subject: 'Chemistry',
    batchId: batchId.b11a!,
    date: addDays(day0, -16),
    maxMarks: 50,
  });
  await saveMarks(
    db,
    actor,
    t2.id,
    Object.fromEntries(t2.rows.map((r, i) => [r.studentId, 30 + ((i * 7) % 19)])),
  );

  // Enquiries and expenses
  for (const [name, parentName, phone, courseInterest, source, stage, follow] of ENQUIRIES) {
    const own = splitName(name);
    const parent = splitName(parentName);
    const e = await createEnquiry(db, actor, {
      firstName: own.first,
      surname: own.surname,
      parentFirstName: parent.first,
      parentSurname: parent.surname,
      phone,
      courseInterest,
      source,
      nextFollowUp: day0,
    });
    // Set directly: some demo follow-ups are overdue, which the form does not allow.
    await db
      .update(schema.enquiries)
      .set({ stage, nextFollowUp: addDays(day0, follow) })
      .where(eq(schema.enquiries.id, e.id));
  }
  for (const [d, description, category, mode, amount, paid = true] of EXPENSES)
    await addExpense(db, actor, {
      date: addDays(day0, d),
      description,
      category,
      mode,
      amount,
      paid,
    });

  return { students: Object.values(studentIds).flat().length, payments: dated.length };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.env.NODE_ENV === 'production')
    throw new Error('Refusing to seed demo data in production.');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const { db, client } = createDb(url, 2);
  try {
    const r = await seed(db);
    console.log(`Seeded ${r.students} students and ${r.payments} payments.`);
    console.log('Sign in with owner / owner123, or teacher 9822012345 / 1234.');
  } finally {
    await client.end();
  }
}
