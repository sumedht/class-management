/**
 * In-memory mock data used until the real API (/api/v1) exists.
 * Everything here is fake. Only the api/client.ts module should import this file.
 */
import type {
  AttendanceMark,
  BatchDetail,
  Enquiry,
  Expense,
  Receipt,
  StaffMember,
  StudentForOwner,
  Test,
} from '@kc/shared';

export const TODAY = (() => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
})();

export const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const daysFromToday = (n: number) => {
  const d = new Date(TODAY);
  d.setDate(d.getDate() + n);
  return iso(d);
};

/** Small deterministic random so the mock data is the same on every reload. */
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

const OPEN = { academicYear: '2026-27', isActive: true, canDelete: false };
export const batches: BatchDetail[] = [
  {
    id: 'b11a',
    name: '11th Batch A',
    course: 'JEE Foundation',
    studentCount: 0,
    ...OPEN,
    rollPrefix: 'KC11A',
  },
  {
    id: 'b11b',
    name: '11th Batch B',
    course: 'JEE Foundation',
    studentCount: 0,
    ...OPEN,
    rollPrefix: 'KC11B',
  },
  {
    id: 'b12a',
    name: '12th Batch A',
    course: 'JEE & Boards',
    studentCount: 0,
    ...OPEN,
    rollPrefix: 'KC12A',
  },
  {
    id: 'b12b',
    name: '12th Batch B',
    course: 'CET & Boards',
    studentCount: 0,
    ...OPEN,
    rollPrefix: 'KC12B',
  },
];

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

export const students: StudentForOwner[] = [];
/** Last 14 attendance marks per student (oldest first). */
export const attendanceHistory: Record<string, AttendanceMark[]> = {};

const rnd = seeded(42);
for (const b of batches) {
  const prefix = 'KC' + b.id.slice(1).toUpperCase();
  NAMES[b.id]!.forEach((name, i) => {
    const id = `${prefix}-${String(i + 1).padStart(3, '0')}`;
    const lowAttendance = [
      'Siddharth More',
      'Omkar Jadhav',
      'Yash Chavan',
      'Neha Bhosale',
    ].includes(name);
    const marks: AttendanceMark[] = Array.from({ length: 14 }, () => {
      const r = rnd();
      if (lowAttendance) return r < 0.35 ? 'A' : r < 0.4 ? 'L' : 'P';
      return r < 0.06 ? 'A' : r < 0.12 ? 'L' : 'P';
    });
    attendanceHistory[id] = marks;
    const present = marks.filter((m) => m !== 'A').length;
    const paidOptions = [90000, 60000, 30000, 60000, 60000];
    const paid = ['KC11B-002', 'KC12A-003', 'KC12B-001'].includes(id)
      ? 30000
      : paidOptions[Math.floor(rnd() * paidOptions.length)]!;
    const last = name.split(' ')[1] ?? '';
    students.push({
      id,
      name,
      rollNo: id,
      batchId: b.id,
      batchName: b.name,
      attendancePct: Math.round((present / 14) * 100),
      status: 'active',
      guardianName: `${PARENT_FIRST[i % PARENT_FIRST.length]} ${last}`,
      parentPhone: `9${String(800000000 + Math.floor(rnd() * 199999999)).slice(0, 9)}`,
      totalFee: 90000,
      paid,
      feeStatus: 'on-track',
      whatsappConsent: rnd() > 0.1,
    });
  });
}

/** 3 installments of ₹30,000 for every student. */
export const INSTALLMENT_PLAN = [
  { no: 1, amount: 30000, dueDate: daysFromToday(-90) },
  { no: 2, amount: 30000, dueDate: daysFromToday(-14) },
  { no: 3, amount: 30000, dueDate: daysFromToday(63) },
];
// A couple of students with installments due within 7 days, to fill the "due soon" queue.
export const DUE_SOON_IDS = ['KC11B-002', 'KC12A-003', 'KC12B-001'];

export const receipts: Receipt[] = [];
let receiptSeq = 579;
export const nextReceiptNo = () => `KC-${String(++receiptSeq).padStart(4, '0')}`;

students.slice(0, 12).forEach((s, idx) => {
  receipts.push({
    no: nextReceiptNo(),
    studentId: s.id,
    studentName: s.name,
    rollNo: s.rollNo,
    batchName: s.batchName,
    amount: 30000,
    mode: (['Cash', 'UPI', 'Bank Transfer', 'Cheque'] as const)[receiptSeq % 4]!,
    reference: receiptSeq % 4 === 1 ? `4521 8890 ${1100 + receiptSeq}` : '',
    date: daysFromToday(-(14 - idx)),
    installmentLabel: `#${Math.min(3, Math.ceil(s.paid / 30000))} of 3`,
    totalFee: s.totalFee,
    paidToDate: s.paid,
  });
});
receipts.reverse();

export const tests: Test[] = [
  {
    id: 't1',
    name: 'Unit Test 4 · Rotational Motion',
    subject: 'Physics',
    batchId: 'b11a',
    date: iso(TODAY),
    maxMarks: 50,
    rows: students
      .filter((s) => s.batchId === 'b11a')
      .map((s, i) => ({
        studentId: s.id,
        name: s.name,
        rollNo: s.rollNo,
        marks:
          s.name === 'Siddharth More'
            ? null
            : ([45, 48, 21, 44, 33, 36, null, 41, 38, 29, 31][i] ?? null),
        absent: s.name === 'Siddharth More',
      })),
  },
  {
    id: 't2',
    name: 'Unit Test 3 · Chemical Bonding',
    subject: 'Chemistry',
    batchId: 'b11a',
    date: daysFromToday(-16),
    maxMarks: 50,
    rows: students
      .filter((s) => s.batchId === 'b11a')
      .map((s, i) => ({
        studentId: s.id,
        name: s.name,
        rollNo: s.rollNo,
        marks: 30 + ((i * 7) % 19),
        absent: false,
      })),
  },
];

export const enquiries: Enquiry[] = [
  {
    id: 'e1',
    name: 'Atharva Kale',
    parentName: 'Kale family',
    phone: '9822041873',
    courseInterest: '10th → 11th JEE',
    source: 'Referral',
    stage: 'Demo class',
    nextFollowUp: iso(TODAY),
  },
  {
    id: 'e2',
    name: 'Mrunal Desai',
    parentName: 'Desai family',
    phone: '9764022519',
    courseInterest: '11th JEE',
    source: 'Website',
    stage: 'Follow-up',
    nextFollowUp: iso(TODAY),
  },
  {
    id: 'e3',
    name: 'Rohan Bhosale',
    parentName: 'Bhosale family',
    phone: '9096077431',
    courseInterest: '12th Boards + CET',
    source: 'Walk-in',
    stage: 'Follow-up',
    nextFollowUp: daysFromToday(-1),
  },
  {
    id: 'e4',
    name: 'Sneha Pande',
    parentName: 'Pande family',
    phone: '8805013396',
    courseInterest: '11th JEE',
    source: 'Instagram',
    stage: 'New',
    nextFollowUp: iso(TODAY),
  },
  {
    id: 'e5',
    name: 'Kartik Sawant',
    parentName: 'Sawant family',
    phone: '9552064480',
    courseInterest: 'Repeater JEE',
    source: 'Pamphlet',
    stage: 'Demo class',
    nextFollowUp: iso(TODAY),
  },
  {
    id: 'e6',
    name: 'Prachi Ghule',
    parentName: 'Ghule family',
    phone: '7030192255',
    courseInterest: '11th JEE',
    source: 'Referral',
    stage: 'Follow-up',
    nextFollowUp: daysFromToday(2),
  },
  {
    id: 'e7',
    name: 'Yash Lokhande',
    parentName: 'Lokhande family',
    phone: '9850838172',
    courseInterest: '10th → 11th JEE',
    source: 'Website',
    stage: 'New',
    nextFollowUp: daysFromToday(1),
  },
  {
    id: 'e8',
    name: 'Ketan Pawar',
    parentName: 'Pawar family',
    phone: '9822110022',
    courseInterest: '11th JEE',
    source: 'Walk-in',
    stage: 'Admitted',
    nextFollowUp: daysFromToday(-10),
  },
];

export const staff: StaffMember[] = [
  {
    id: 'u-sj',
    name: 'Sushma Joshi',
    mobile: '9822012345',
    role: 'Teacher',
    subject: 'Physics',
    batchIds: ['b11a', 'b11b', 'b12a'],
    lastSignIn: 'Today 4:12 PM',
    status: 'Active',
  },
  {
    id: 'u-rp',
    name: 'Rahul Patwardhan',
    mobile: '9822054321',
    role: 'Teacher',
    subject: 'Chemistry',
    batchIds: ['b11a', 'b12b'],
    lastSignIn: 'Today 1:05 PM',
    status: 'Active',
  },
  {
    id: 'u-nk',
    name: 'Neha Kulkarni',
    mobile: '9822099887',
    role: 'Teacher',
    subject: 'Maths',
    batchIds: ['b11b', 'b12a', 'b12b'],
    lastSignIn: 'Yesterday',
    status: 'Active',
  },
  {
    id: 'u-as',
    name: 'Amit Shirke',
    mobile: '9822077665',
    role: 'Front desk',
    subject: '',
    batchIds: ['b11a', 'b11b', 'b12a', 'b12b'],
    lastSignIn: '3 days ago',
    status: 'Invite pending',
  },
  {
    id: 'u-vd',
    name: 'Vikram Deshpande',
    mobile: '9822033221',
    role: 'Teacher',
    subject: 'Biology',
    batchIds: ['b12b'],
    lastSignIn: '2 months ago',
    status: 'Revoked',
  },
];

export const expenses: Expense[] = [
  {
    id: 'x1',
    date: daysFromToday(0),
    description: 'Salary · Sushma Joshi',
    category: 'Salary',
    mode: 'Bank Transfer',
    amount: 85000,
    paid: true,
  },
  {
    id: 'x2',
    date: daysFromToday(0),
    description: 'Salary · Rahul Patwardhan',
    category: 'Salary',
    mode: 'Bank Transfer',
    amount: 80000,
    paid: true,
  },
  {
    id: 'x3',
    date: daysFromToday(-2),
    description: 'Instagram ads · admissions',
    category: 'Marketing',
    mode: 'UPI',
    amount: 18000,
    paid: true,
  },
  {
    id: 'x4',
    date: daysFromToday(-4),
    description: 'DPP printing · 900 sets',
    category: 'Printing',
    mode: 'Cash',
    amount: 14400,
    paid: true,
  },
  {
    id: 'x5',
    date: daysFromToday(-9),
    description: 'Rent · December',
    category: 'Rent',
    mode: 'Cheque',
    amount: 80000,
    paid: true,
  },
  {
    id: 'x6',
    date: daysFromToday(-9),
    description: 'Electricity bill',
    category: 'Electricity',
    mode: 'UPI',
    amount: 15000,
    paid: true,
  },
  {
    id: 'x7',
    date: daysFromToday(-11),
    description: 'Internet & software',
    category: 'Internet',
    mode: 'UPI',
    amount: 18000,
    paid: true,
  },
  {
    id: 'x8',
    date: daysFromToday(-1),
    description: 'Salary · Neha Kulkarni',
    category: 'Salary',
    mode: 'Bank Transfer',
    amount: 82000,
    paid: false,
  },
  {
    id: 'x9',
    date: daysFromToday(-1),
    description: 'Salary · Amit Shirke',
    category: 'Salary',
    mode: 'Bank Transfer',
    amount: 24000,
    paid: false,
  },
];

/** Demo sign-ins. The real API will check hashed passwords; this only fakes it. */
export const DEMO_LOGINS = {
  owner: { username: 'owner', password: 'owner123' },
  teacher: { username: '9822012345', password: '1234' },
  parent: { username: 'KC11A-003', password: '1234' },
};
