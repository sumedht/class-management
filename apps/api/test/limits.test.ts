/** What each field accepts: name and surname, phone, amounts and the other lengths. */
import { sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  batchSchema,
  enquirySchema,
  expenseSchema,
  feeRupees,
  fitInput,
  indianMobile,
  parseBulkRows,
  paymentSchema,
  planLimitError,
  splitName,
  studentSchema,
  testSchema,
} from '@kc/shared';
import { addDays, today } from '../src/lib/dates';
import { type Client, newBatch, newStudent, payment, signIn, useApp } from './helpers';

const ctx = useApp();
let owner: Client;
beforeAll(async () => {
  owner = await signIn(ctx.app, 'owner', 'owner123');
});
const ok = (schema: { safeParse: (v: unknown) => { success: boolean } }, v: unknown) =>
  schema.safeParse(v).success;

describe('name and surname', () => {
  const { firstName, surname } = studentSchema.shape;
  it.each(['Siddharth', 'Anne-Marie', "D'Souza", 'A. R.', 'साई', 'x'.repeat(20)])(
    'accepts %s',
    (v) => expect(ok(firstName, v)).toBe(true),
  );
  it.each(['', '   ', 'x'.repeat(21), 'Ravi2', '9822012345', '<b>', '-'])('refuses "%s"', (v) => {
    expect(ok(firstName, v)).toBe(false);
    expect(ok(surname, v)).toBe(false);
  });
  it('removes extra spaces', () => expect(firstName.parse('  Ravi   Kumar ')).toBe('Ravi Kumar'));

  it('splits old full names at the last word, and saved ones where they were joined', () => {
    expect(splitName('Siddharth Ramchandra Kulkarni')).toEqual({
      first: 'Siddharth Ramchandra',
      surname: 'Kulkarni',
    });
    expect(splitName('Ana De Silva', 'De Silva')).toEqual({ first: 'Ana', surname: 'De Silva' });
    expect(splitName('Madonna')).toEqual({ first: 'Madonna', surname: '' });
    expect(splitName('Ravi Patil', '')).toEqual({ first: 'Ravi', surname: 'Patil' });
  });
});

describe('phone and amounts', () => {
  it('takes exactly 10 digits', () => {
    // Any first digit is fine: the owner asked for no other check.
    for (const v of ['9822012345', '1822012345', '0253123456'])
      expect(ok(indianMobile, v)).toBe(true);
    for (const v of ['982201234', '98220123456', '98220abcde', ''])
      expect(ok(indianMobile, v)).toBe(false);
  });
  it('takes fees up to 6 digits', () => {
    expect(ok(feeRupees, '9,99,999')).toBe(true);
    expect(ok(feeRupees, 1_000_000)).toBe(false);
    expect(ok(paymentSchema, payment(1_000_000))).toBe(false);
  });
  it('allows 7 digits for expenses', () => {
    const e = { description: 'Rent', category: 'Rent', date: today(), mode: 'UPI' };
    expect(ok(expenseSchema, { ...e, amount: 9_999_999 })).toBe(true);
    expect(ok(expenseSchema, { ...e, amount: 10_000_000 })).toBe(false);
    expect(ok(expenseSchema, { ...e, amount: 1, description: 'x'.repeat(61) })).toBe(false);
  });
  it('wants a 6-digit cheque number', () => {
    expect(ok(paymentSchema, payment(1, { mode: 'Cheque', reference: '001234' }))).toBe(true);
    expect(ok(paymentSchema, payment(1, { mode: 'Cheque', reference: '12345' }))).toBe(false);
    expect(ok(paymentSchema, payment(1, { reference: 'x'.repeat(31) }))).toBe(false);
  });
});

it('limits batch, test and enquiry text', () => {
  const b = { name: 'A', course: 'JEE', academicYear: '2026-27', rollPrefix: 'KC' };
  expect(ok(batchSchema, { ...b, name: 'x'.repeat(30) })).toBe(true);
  expect(ok(batchSchema, { ...b, name: 'x'.repeat(31) })).toBe(false);
  const t = { name: 'T', subject: 'S', batchId: 'b', date: today(), maxMarks: '100' };
  expect(ok(testSchema, t)).toBe(true);
  for (const over of [{ name: 'x'.repeat(51) }, { maxMarks: '1001' }, { maxMarks: '' }])
    expect(ok(testSchema, { ...t, ...over })).toBe(false);
  expect(ok(enquirySchema.shape.courseInterest, 'x'.repeat(31))).toBe(false);
});

describe('typing in a field', () => {
  const phone = { digits: 10 };
  const fee = { money: 6 };
  it('keeps only digits in a phone field and stops at 10', () => {
    expect(fitInput('98', '98a', phone)).toEqual({ value: '98', note: 'Numbers only' });
    expect(fitInput('9822012345', '98220123456', phone).value).toBe('9822012345');
    expect(fitInput('', '+91 98220-12345', phone)).toEqual({ value: '9822012345', note: '' });
    expect(fitInput('', '09822012345', phone).value).toBe('9822012345');
  });
  it('drops +91 when it is typed key by key', () => {
    let v = '';
    for (const key of '+91 98110 22334') v = fitInput(v, v + key, phone).value;
    expect(v).toBe('9811022334');
  });
  it('refuses a paste that is too long instead of cutting it short', () => {
    expect(fitInput('', '982201234567', phone).value).toBe('');
    expect(fitInput('', '1234567', fee)).toEqual({ value: '', note: 'At most 6 digits' });
    expect(fitInput('Ravi', 'x'.repeat(21), { limit: 20 }).value).toBe('Ravi');
  });
  it('never turns ₹500.00 into ₹50000', () => {
    expect(fitInput('', '₹500.00', fee).value).toBe('500.00');
    expect(fitInput('500', '500.', fee).value).toBe('500.');
    expect(fitInput('', 'Rs. 1,20,000', fee).value).toBe('1,20,000');
    expect(fitInput('', '1e5', fee).note).toBe('Numbers only');
  });
  it('lets an old value above the limit be shortened', () => {
    expect(fitInput('x'.repeat(30), 'x'.repeat(29), { limit: 20 }).value).toHaveLength(29);
    expect(fitInput('1500000', '150000', fee).value).toBe('150000');
  });
});

describe('rows pasted from Excel', () => {
  const full = { firstName: 'Riya', surname: 'Thorat', guardianFirstName: 'Asha' };
  it('reads name and surname columns', () => {
    const [r] = parseBulkRows('Riya\tThorat\tKC-1\tAsha\tThorat\t9822012345\t90,000\n\n');
    expect(r).toMatchObject({ ...full, line: 1, rollNo: 'KC-1', totalFee: '90,000' });
  });
  it('still reads the older 5-column sheets', () => {
    const [r] = parseBulkRows('Riya Thorat\tKC-1\tAsha Thorat\t9822012345\t90000\t');
    expect(r).toMatchObject({ ...full, guardianSurname: 'Thorat', parentPhone: '9822012345' });
  });
});

describe('records saved before these limits', () => {
  it('keeps a long old name while other fields change, and applies the limit once it changes', async () => {
    const b = await newBatch(owner);
    const s = await newStudent(owner, b.id);
    const long = 'Venkatanarasimharajuvaripeta Krishnamurthysubramanian';
    await ctx.db.execute(
      sql`update students set full_name = ${long}, surname = '' where id = ${s.id}`,
    );
    const body = {
      firstName: 'Venkatanarasimharajuvaripeta',
      surname: 'Krishnamurthysubramanian',
      batchId: b.id,
      rollNo: s.rollNo,
      guardianFirstName: 'Some',
      guardianSurname: 'Parent',
      parentPhone: '9444400001',
    };
    const r = await owner.patch(`/students/${s.id}`, body);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ name: long, parentPhone: '9444400001' });
    const bad = await owner.patch(`/students/${s.id}`, { ...body, firstName: 'x'.repeat(21) });
    expect(Object.keys(bad.body.error.fields)).toEqual(['firstName']);
    const fixed = await owner.patch(`/students/${s.id}`, { ...body, firstName: 'Venkat' });
    expect(fixed.body.name).toBe('Venkat Krishnamurthysubramanian');
  });

  it('keeps a long old batch name when only the course changes', async () => {
    const b = await newBatch(owner);
    const long = 'Batch '.padEnd(45, 'x');
    await ctx.db.execute(sql`update batches set name = ${long} where id = ${b.id}`);
    const body = { name: long, course: 'CET', academicYear: '2026-27', rollPrefix: b.rollPrefix };
    expect((await owner.patch(`/batches/${b.id}`, body)).status).toBe(200);
    const bad = await owner.patch(`/batches/${b.id}`, { ...body, name: long.slice(1) });
    expect(Object.keys(bad.body.error.fields)).toEqual(['name']);
  });

  it('lets a plan above ₹9,99,999 stay or shrink, but not grow', async () => {
    expect(planLimitError([500_000, 499_999], [])).toBeNull();
    expect(planLimitError([500_000, 500_000], [])).toMatch(/total fee/);
    expect(planLimitError([1_000_000], [30_000])).toMatch(/Each installment/);
    expect(planLimitError([1_500_000], [1_500_000])).toBeNull();
    expect(planLimitError([1_500_000, 1], [1_500_000])).toMatch(/total fee/);
    const s = await newStudent(owner, (await newBatch(owner)).id);
    const r = await owner.put(`/students/${s.id}/installments`, {
      installments: [1, 2].map((i) => ({ dueDate: addDays(today(), i), amount: 600_000 })),
    });
    expect(r.body.error.fields.installments).toMatch(/total fee/);
  });
});

describe('enquiries and staff', () => {
  const enquiry = {
    firstName: 'Meera',
    surname: 'Joshi',
    parentFirstName: 'Anil',
    parentSurname: 'Joshi',
    phone: '9555500001',
    courseInterest: '11th JEE',
    source: 'Walk-in',
    nextFollowUp: today(),
  };
  it('joins name and surname, and refuses a follow-up in the past', async () => {
    const past = await owner.post('/enquiries', { ...enquiry, nextFollowUp: addDays(today(), -1) });
    expect(Object.keys(past.body.error.fields)).toEqual(['nextFollowUp']);
    const r = await owner.post('/enquiries', enquiry);
    expect(r.body).toMatchObject({ name: 'Meera Joshi', parentName: 'Anil Joshi' });
    const move = (stage: string, nextFollowUp: string) =>
      owner.patch(`/enquiries/${r.body.id}`, { stage, nextFollowUp });
    expect((await move('Follow-up', addDays(today(), -1))).status).toBe(422);
    expect((await move('Not interested', today())).status).toBe(200);
  });
  it('needs a surname and a 10-digit mobile for staff', async () => {
    const b = await newBatch(owner);
    const r = await owner.post('/staff', {
      firstName: 'Asha',
      surname: '',
      mobile: '98220',
      role: 'Teacher',
      subject: '',
      batchIds: [b.id],
    });
    expect(Object.keys(r.body.error.fields).sort()).toEqual(['mobile', 'surname']);
  });
});
