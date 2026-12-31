import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { JEE_MAIN, parseAnswerKey, parseKeyText } from '@kc/shared';
import { schema } from '../src/db/client';
import { today } from '../src/lib/dates';
import { scoreOf, verdictOf, withRanks } from '../src/lib/examScore';
import { client, newBatch, newStudent, signIn, useApp, type Client } from './helpers';

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const ctx = useApp();
let owner: Client;
beforeAll(async () => {
  owner = await signIn(ctx.app, 'owner', 'owner123');
});

const settings = (batchIds: string[], over: Record<string, unknown> = {}) => ({
  name: 'Mock 1',
  date: today(),
  durationMin: 60,
  batchIds,
  marksCorrect: 4,
  marksWrongMcq: 1,
  marksWrongNumerical: 1,
  sections: [
    { subject: 'Physics', mcq: 2, numerical: 1 },
    { subject: 'Chemistry', mcq: 1, numerical: 0 },
  ],
  ...over,
});
const KEY = ['B', 'A,C', '2.4 to 2.6', 'D'];

/** An exam with 4 questions, ready to start, and two students. */
async function readyExam(over: Record<string, unknown> = {}) {
  const batch = await newBatch(owner);
  const s1 = await newStudent(owner, batch.id);
  const s2 = await newStudent(owner, batch.id);
  const made = await owner.post('/exams', settings([batch.id], over));
  expect(made.status, made.raw.body).toBe(200);
  const id = made.body.id as string;
  for (const [i, q] of made.body.questions.entries())
    await owner.put(`/exams/${id}/questions/${q.id}`, {
      text: `Question ${q.no}`,
      options: q.type === 'mcq' ? ['w', 'x', 'y', 'z'] : [],
      answer: KEY[i % 4],
      solution: 'Because.',
      chapter: q.no < 3 ? 'Waves' : '',
    });
  const cands = (await owner.get(`/exams/${id}/candidates`)).body as {
    id: string;
    rollNo: string;
    pin: string;
  }[];
  const pinOf = (roll: string) => cands.find((c) => c.rollNo === roll)!;
  return { id, batch, s1, s2, c1: pinOf(s1.rollNo), c2: pinOf(s2.rollNo) };
}

async function enter(rollNo: string, pin: string) {
  const r = await client(ctx.app).post('/exam-room/login', { rollNo, pin });
  if (r.status !== 200) throw new Error(r.raw.body);
  return client(ctx.app, `kc_exam=${r.raw.cookies.find((c) => c.name === 'kc_exam')!.value}`);
}
const ans = (questionId: string, value: string | null, seconds = 5) => ({
  questionId,
  value,
  marked: false,
  seconds,
});
const shift = (cid: string, minutes: number) =>
  ctx.db
    .update(schema.examCandidates)
    .set({ startedAt: new Date(Date.now() - minutes * 60_000) })
    .where(eq(schema.examCandidates.id, cid));

describe('marking', () => {
  const m = { marksCorrect: 4, marksWrongMcq: 1, marksWrongNumerical: 0 };
  const q = (id: string, type: 'mcq' | 'numerical', answer: string) => ({
    id,
    type,
    answer,
    subject: 'P',
  });
  it('marks single, multiple, range and bonus answers', () => {
    expect(verdictOf(q('1', 'mcq', 'B'), 'B')).toBe('correct');
    expect(verdictOf(q('1', 'mcq', 'B'), 'C')).toBe('wrong');
    expect(verdictOf(q('1', 'mcq', 'A,C'), 'C')).toBe('correct');
    expect(verdictOf(q('1', 'mcq', 'B'), null)).toBe('skipped');
    expect(verdictOf(q('1', 'numerical', '2.5'), '2.50')).toBe('correct');
    expect(verdictOf(q('1', 'numerical', '2.4 to 2.6'), '2.6')).toBe('correct');
    expect(verdictOf(q('1', 'numerical', '-2 to 1'), '-2.1')).toBe('wrong');
    expect(verdictOf(q('1', 'mcq', 'BONUS'), undefined)).toBe('correct');
  });
  it('can go below zero, and ties share a rank', () => {
    const s = scoreOf(
      m,
      [q('a', 'mcq', 'A'), q('b', 'numerical', '4')],
      new Map([
        ['a', { value: 'B', seconds: 3 }],
        ['b', { value: '5', seconds: 4 }],
      ]),
    );
    expect(s).toMatchObject({ marks: -1, wrong: 2, correct: 0 });
    expect(s.subjects[0]).toMatchObject({ marks: -1, maxMarks: 8, seconds: 7 });
    const row = (marks: number, correct: number, wrong: number, seconds: number) => ({
      marks,
      correct,
      wrong,
      subjects: [{ seconds }],
    });
    // Same marks: accuracy decides, then time; fully equal rows share a rank.
    const ranked = withRanks([
      row(7, 2, 1, 50),
      row(8, 2, 0, 90),
      row(8, 3, 4, 10),
      row(8, 2, 0, 60),
      row(7, 2, 1, 50),
    ]);
    expect(ranked.map((r) => [r.rank, r.marks, r.subjects[0]!.seconds])).toEqual([
      [1, 8, 60],
      [2, 8, 90],
      [3, 8, 10],
      [4, 7, 50],
      [4, 7, 50],
    ]);
  });
  it('reads answer keys and never guesses', () => {
    expect(parseAnswerKey('mcq', ' (b) ')).toBe('B');
    expect(parseAnswerKey('mcq', '3')).toBe('C');
    expect(parseAnswerKey('mcq', 'C or A')).toBe('A,C');
    expect(parseAnswerKey('mcq', 'E')).toBeNull();
    expect(parseAnswerKey('numerical', '-0.50')).toBe('-0.5');
    expect(parseAnswerKey('numerical', '3 to 1')).toBeNull();
    expect(parseAnswerKey('numerical', 'B')).toBeNull();
    const { answers, bad } = parseKeyText(
      'Q1 B\n2. c\n3) 45\n4\t-2.5\n5-A\n1 C\n9 A\nhello',
      (n) => (n > 5 ? undefined : n === 3 || n === 4 ? 'numerical' : 'mcq'),
    );
    expect([...answers]).toEqual([
      [1, 'B'],
      [2, 'C'],
      [3, '45'],
      [4, '-2.5'],
      [5, 'A'],
    ]);
    expect(bad).toEqual(['1 C', '9 A', 'hello']);
  });
});

describe('making a paper', () => {
  it('the JEE Main pattern gives 75 numbered questions', async () => {
    const b = await newBatch(owner);
    const r = await owner.post('/exams', settings([b.id], JEE_MAIN));
    expect(r.body.questions).toHaveLength(75);
    expect(r.body.questions[74]).toMatchObject({ no: 75, subject: 'Chemistry', type: 'numerical' });
    expect(r.body.questions[20]).toMatchObject({
      no: 21,
      subject: 'Mathematics',
      type: 'numerical',
    });
  });

  it('will not start until every question is ready', async () => {
    const b = await newBatch(owner);
    const { id, questions } = (await owner.post('/exams', settings([b.id]))).body;
    const r = await owner.post(`/exams/${id}/start`);
    expect(r.status).toBe(409);
    expect(r.body.error.message).toContain('4 questions are not ready');
    const bad = await owner.put(`/exams/${id}/questions/${questions[0].id}`, {
      text: 'x',
      options: [],
      answer: 'E',
      solution: '',
    });
    expect(bad.status).toBe(422);
    expect(bad.body.error.fields.answer).toBeTruthy();
  });

  it('saves a pasted key completely or not at all', async () => {
    const { id } = await readyExam();
    const no = await owner.put(`/exams/${id}/answer-key`, {
      answers: [
        { no: 1, answer: 'C' },
        { no: 3, answer: 'B' },
      ],
    });
    expect(no.status).toBe(422);
    expect((await owner.get(`/exams/${id}`)).body.questions[0].answer).toBe('B');
    const ok = await owner.put(`/exams/${id}/answer-key`, { answers: [{ no: 1, answer: 'c' }] });
    expect(ok.body.questions[0].answer).toBe('C');
  });

  it('accepts real pictures only', async () => {
    const { id } = await readyExam();
    const q = (await owner.get(`/exams/${id}`)).body.questions[0];
    const url = `/exams/${id}/questions/${q.id}/image`;
    const svg = Buffer.from('<svg onload="alert(1)"/>').toString('base64');
    expect((await owner.put(url, { data: svg })).status).toBe(422);
    const saved = await owner.put(url, { data: PNG });
    const img = await ctx.app.inject({
      url: `/api/v1/exams/${id}/images/${saved.body.imageId}`,
      headers: { cookie: 'kc_session=x' },
    });
    expect(img.statusCode).toBe(401);
    expect((await owner.put(url, { data: null })).body.imageId).toBeNull();
  });

  it('teachers reach only exams of their own batches', async () => {
    const teacher = await signIn(ctx.app, '9822012345', '1234', 'teacher');
    const { id, batch } = await readyExam();
    expect((await teacher.get(`/exams/${id}`)).status).toBe(403);
    expect((await teacher.get(`/exams/${id}/results`)).status).toBe(403);
    expect((await teacher.post(`/exams/${id}/start`)).status).toBe(403);
    expect((await teacher.post('/exams', settings([batch.id]))).status).toBe(403);
    const own = (await teacher.get('/batches')).body[0].id;
    // One batch theirs and one not: still not theirs.
    const both = (await owner.post('/exams', settings([own, batch.id]))).body.id;
    expect((await teacher.get(`/exams/${both}`)).status).toBe(403);
    const mine = (await teacher.post('/exams', settings([own]))).body.id;
    expect((await teacher.get(`/exams/${mine}`)).status).toBe(200);
    const list = (await teacher.get('/exams')).body.items.map((e: { id: string }) => e.id);
    expect(list).toContain(mine);
    expect(list).not.toContain(both);
    expect((await client(ctx.app).get('/exams')).status).toBe(401);
  });
});

describe('sitting the exam', () => {
  it('from sign-in to released results', async () => {
    const x = await readyExam();
    const a = await enter(x.s1.rollNo.toLowerCase(), x.c1.pin);
    expect((await a.get('/exam-room')).body.phase).toBe('waiting');
    expect((await a.get('/exam-room/paper')).status).toBe(403);
    expect((await a.post('/exam-room/begin')).status).toBe(409);

    await owner.post(`/exams/${x.id}/start`);
    expect((await a.get('/exam-room')).body.phase).toBe('ready');
    expect((await a.get('/exam-room/paper')).status).toBe(403);
    const begun = (await a.post('/exam-room/begin')).body;
    expect(begun.phase).toBe('writing');
    expect((await a.post('/exam-room/begin')).body.endsAt).toBe(begun.endsAt);

    const paper = await a.get('/exam-room/paper');
    expect(paper.body.questions).toHaveLength(4);
    expect(paper.raw.body).not.toMatch(/"answer"|solution|Because/);
    const [q1, q2, q3, q4] = paper.body.questions;
    const put = (answers: unknown[], away = 0) => a.put('/exam-room/answers', { answers, away });
    expect((await put([ans(q1.id, 'B'), ans(q2.id, 'B')], 2)).status).toBe(200);
    expect((await put([ans(q3.id, 'B')])).status).toBe(422);
    expect((await put([ans(q1.id, 'E')])).status).toBe(422);
    const other = await readyExam();
    const foreign = (await owner.get(`/exams/${other.id}`)).body.questions[0].id;
    expect((await put([ans(foreign, 'B')])).status).toBe(422);

    // A second PC takes over with everything saved; the first one is signed out.
    const pc2 = await enter(x.s1.rollNo, x.c1.pin);
    expect((await a.get('/exam-room')).status).toBe(401);
    expect((await pc2.get('/exam-room/paper')).body).toMatchObject({ away: 2 });
    expect((await pc2.get('/exam-room/paper')).body.answers).toHaveLength(2);
    const sent = await pc2.post('/exam-room/submit', { answers: [ans(q3.id, '2.5')], away: 2 });
    expect(sent.body.phase).toBe('submitted');
    // The reply got lost and the browser sends it again.
    const again = await pc2.post('/exam-room/submit', { answers: [ans(q3.id, '9')], away: 2 });
    expect(again.status).toBe(200);
    expect(
      (await pc2.put('/exam-room/answers', { answers: [ans(q4.id, 'D')], away: 2 })).status,
    ).toBe(409);
    expect((await pc2.get('/exam-room/paper')).status).toBe(403);
    expect((await pc2.get('/exam-room/result')).status).toBe(403);

    expect((await owner.post(`/exams/${x.id}/release`, { released: true })).status).toBe(409);
    await owner.post(`/exams/${x.id}/end`);
    // +4 (B) -1 (B for A,C) +4 (2.5) 0
    const res = (await owner.get(`/exams/${x.id}/results`)).body;
    expect(res).toMatchObject({ maxMarks: 16, pending: 1 });
    expect(res.rows[0]).toMatchObject({ marks: 7, correct: 2, wrong: 1, skipped: 1, rank: 1 });

    await owner.post(`/exams/${x.id}/release`, { released: true });
    const mine = (await pc2.get('/exam-room/result')).body;
    expect(mine).toMatchObject({ marks: 7, rank: 1, of: 1, maxMarks: 16 });
    expect(mine.leaders).toEqual([{ rank: 1, name: `${x.s1.name}`, marks: 7 }]);
    expect(mine.chapters).toEqual([
      { subject: 'Physics', chapter: 'Waves', correct: 1, attempted: 2, asked: 2 },
    ]);
    expect(mine.questions[1]).toMatchObject({ answer: 'A,C', given: 'B', marks: -1 });
    expect((await owner.post(`/exams/${x.id}/start`)).status).toBe(409);

    // Correcting the key corrects the result.
    await owner.put(`/exams/${x.id}/answer-key`, { answers: [{ no: 2, answer: 'BONUS' }] });
    expect((await pc2.get('/exam-room/result')).body.marks).toBe(12);
    // The other student never came.
    const late = await enter(x.s2.rollNo, x.c2.pin);
    expect((await late.get('/exam-room')).body.phase).toBe('missed');
    expect((await late.get('/exam-room/result')).status).toBe(403);
  });

  it('stops at the end of the time, and staff can give more', async () => {
    const x = await readyExam();
    await owner.post(`/exams/${x.id}/start`);
    const a = await enter(x.s1.rollNo, x.c1.pin);
    await a.post('/exam-room/begin');
    const [q1, q2] = (await a.get('/exam-room/paper')).body.questions;
    await a.put('/exam-room/answers', { answers: [ans(q1.id, 'B')], away: 0 });

    await shift(x.c1.id, 60.2); // 12 seconds late: still on its way
    expect(
      (await a.put('/exam-room/answers', { answers: [ans(q2.id, 'A')], away: 0 })).status,
    ).toBe(200);
    await shift(x.c1.id, 70);
    const late = await a.put('/exam-room/answers', { answers: [ans(q2.id, 'D')], away: 0 });
    expect(late.body.error.code).toBe('TIME_UP');
    expect((await a.get('/exam-room/paper')).status).toBe(403);
    expect((await owner.get(`/exams/${x.id}/results`)).body.rows[0].marks).toBe(8);

    const more = await owner.post(`/exams/${x.id}/time`, { minutes: 5, candidateId: x.c1.id });
    expect(more.body.changed).toBe(1);
    const st = (await a.get('/exam-room')).body;
    expect(st.phase).toBe('writing');
    const left = (Date.parse(st.endsAt) - Date.parse(st.now)) / 60_000;
    expect(left).toBeGreaterThan(4.9);
    expect(left).toBeLessThan(6.1);
    // Someone who submitted by mistake after a few minutes gets these minutes too, not an hour.
    await shift(x.c1.id, 20);
    await a.post('/exam-room/submit', { answers: [], away: 0 });
    await owner.post(`/exams/${x.id}/time`, { minutes: 5, candidateId: x.c1.id });
    const st2 = (await a.get('/exam-room')).body;
    expect((Date.parse(st2.endsAt) - Date.parse(st2.now)) / 60_000).toBeLessThan(6.1);
    expect(
      (await owner.post(`/exams/${x.id}/time`, { minutes: 5, candidateId: x.c2.id })).status,
    ).toBe(409);

    await owner.post(`/exams/${x.id}/end`);
    expect((await a.get('/exam-room')).body.phase).toBe('submitted');
  });

  it('locks after 10 wrong PINs, and a new PIN unlocks', async () => {
    const x = await readyExam();
    const no = client(ctx.app);
    const wrong = x.c1.pin === '111111' ? '222222' : '111111';
    for (let i = 0; i < 10; i++)
      expect((await no.post('/exam-room/login', { rollNo: x.s1.rollNo, pin: wrong })).status).toBe(
        422,
      );
    expect((await no.post('/exam-room/login', { rollNo: x.s1.rollNo, pin: x.c1.pin })).status).toBe(
      429,
    );
    const { pin } = (await owner.post(`/exams/${x.id}/candidates/${x.c1.id}/reset-pin`)).body;
    await enter(x.s1.rollNo, pin);
  });

  it('an exam sign-in opens no staff data, and one lab address is not blocked', async () => {
    const x = await readyExam();
    await owner.post(`/exams/${x.id}/start`);
    const a = await enter(x.s1.rollNo, x.c1.pin);
    for (const url of ['/exams', '/students', `/exams/${x.id}`, '/dashboard'])
      expect((await a.get(url)).status).toBe(401);
    await a.post('/exam-room/begin');
    const b = await enter(x.s2.rollNo, x.c2.pin);
    // More than the 300 a minute one student may send, all from one address.
    for (let i = 0; i < 160; i++) {
      expect((await a.get('/exam-room')).status).toBe(200);
      expect((await b.get('/exam-room')).status).toBe(200);
    }
  });

  it('keeps the paper fixed once started, and follows batch changes before that', async () => {
    const x = await readyExam();
    const extra = await newStudent(owner, x.batch.id);
    const list = (await owner.get(`/exams/${x.id}/candidates`)).body;
    expect(list.map((c: { rollNo: string }) => c.rollNo)).toContain(extra.rollNo);
    expect((await owner.del(`/batches/${x.batch.id}`)).status).toBe(409);
    const q = (await owner.post(`/exams/${x.id}/start`)).body.questions[0];
    const { text, options, solution } = q;
    const url = `/exams/${x.id}/questions/${q.id}`;
    expect((await owner.put(url, { text: 'new', options, answer: 'B', solution })).status).toBe(
      409,
    );
    expect((await owner.put(url, { text, options, answer: 'C', solution })).body.answer).toBe('C');
    expect((await owner.put(`${url}/image`, { data: PNG })).status).toBe(409);
    expect((await owner.patch(`/exams/${x.id}`, settings([x.batch.id]))).status).toBe(409);
    expect((await owner.del(`/exams/${x.id}`)).status).toBe(409);
    await owner.post(`/exams/${x.id}/end`);
    expect((await owner.del(`/exams/${x.id}`)).status).toBe(200);
    expect((await owner.get(`/exams/${x.id}`)).status).toBe(404);
  });
});
