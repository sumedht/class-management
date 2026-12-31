/**
 * Online exams, student side. Students sign in with roll number + the PIN on their slip. This
 * sign-in is separate from staff sessions. It lets them write that one exam, and look back at
 * their own finished tests. Another exam is written only with the PIN of that exam's slip.
 */
import { createHash, randomBytes } from 'node:crypto';
import {
  isStudentAnswer,
  roomSaveSchema,
  type ChapterStrength,
  type ExamPaper,
  type ExamRoomState,
  type ReviewQuestion,
  type RoomHome,
  type RoomResult,
  type RoomSaveInput,
  type RoomToppers,
  type SavedQuestion,
} from '@kc/shared';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { schema, type Db, type DbOrTx } from '../db/client';
import { audit } from '../lib/audit';
import { sha256 } from '../lib/auth';
import { HttpError, conflict, forbidden, notFound, parse, unprocessable } from '../lib/errors';
import { gainOf, marksFor, verdictOf, withRanks } from '../lib/examScore';
import { isUuid } from './common';
import { deadlineOf, phaseOf } from './examClock';
import { computeResults, imageOf, loadQuestions } from './exams';

const {
  exams,
  examCandidates,
  examAnswers,
  examBookmarks,
  examImages,
  examQuestions,
  students,
  batches,
} = schema;

export const ROOM = {
  cookie: 'kc_exam',
  hours: 12,
  maxFailures: 10,
  lockMinutes: 5,
  /** Answers already on their way when the time ends are still accepted. */
  graceMs: 30_000,
};

type Room = {
  c: typeof examCandidates.$inferSelect;
  e: typeof exams.$inferSelect;
  name: string;
  rollNo: string;
  batchName: string;
};

const signedOut = () =>
  new HttpError(
    401,
    'EXAM_SIGNED_OUT',
    'You are signed out, or signed in on another PC. Sign in again to continue.',
  );

/** The rate limit key: one lab shares one internet address, so students are counted separately. */
export const roomKey = (token: string | undefined, ip: string) =>
  token ? 't:' + createHash('sha256').update(token).digest('base64url') : 'i:' + ip;

async function roomOf(db: DbOrTx, token: string | undefined, lock = false): Promise<Room> {
  if (!token) throw signedOut();
  const q = db
    .select({
      c: examCandidates,
      e: exams,
      name: students.fullName,
      rollNo: students.rollNo,
      batchName: batches.name,
    })
    .from(examCandidates)
    .innerJoin(exams, eq(exams.id, examCandidates.examId))
    .innerJoin(students, eq(students.id, examCandidates.studentId))
    .innerJoin(batches, eq(batches.id, students.batchId))
    .where(
      and(
        eq(examCandidates.tokenHash, sha256(token)),
        sql`${examCandidates.tokenExpiresAt} > now()`,
        isNull(exams.deletedAt),
      ),
    );
  const [r] = await (lock ? q.for('update', { of: examCandidates }) : q);
  if (!r) throw signedOut();
  return r;
}

/* ------------------------------------------------------------------ sign in */

const loginSchema = z.object({
  rollNo: z.string().trim().min(1, 'Enter your roll number').max(40),
  pin: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'The PIN has 6 digits'),
  /** Set when the student chose a test from their list: the PIN must be of that test. */
  examId: z.string().optional(),
});

export async function login(db: Db, input: unknown) {
  const d = parse(loginSchema, input);
  const wrong = () =>
    new HttpError(422, 'INVALID_CREDENTIALS', 'Roll number or PIN is incorrect. Check your slip.');
  const rows = await db
    .select({ c: examCandidates })
    .from(examCandidates)
    .innerJoin(students, eq(students.id, examCandidates.studentId))
    .innerJoin(exams, eq(exams.id, examCandidates.examId))
    .where(
      and(
        sql`lower(${students.rollNo}) = lower(${d.rollNo})`,
        isNull(students.deletedAt),
        isNull(exams.deletedAt),
      ),
    );
  if (!rows.length) throw wrong();
  const mine = eq(examCandidates.studentId, rows[0]!.c.studentId);
  if (rows.some((r) => r.c.lockedUntil && r.c.lockedUntil > new Date()))
    throw new HttpError(429, 'LOCKED', 'Too many wrong PINs. Ask your teacher for a new PIN.');
  const hit = rows.find((r) => r.c.pin === d.pin)?.c;
  if (!hit) {
    const last = sql`${examCandidates.failedLogins} + 1 >= ${ROOM.maxFailures}`;
    await db
      .update(examCandidates)
      .set({
        failedLogins: sql`case when ${last} then 0 else ${examCandidates.failedLogins} + 1 end`,
        lockedUntil: sql`case when ${last}
          then now() + make_interval(mins => ${ROOM.lockMinutes}) else ${examCandidates.lockedUntil} end`,
      })
      .where(mine);
    throw wrong();
  }
  if (d.examId && hit.examId !== d.examId)
    throw unprocessable('This PIN is for another test. Use the slip of this test.');
  await db.update(examCandidates).set({ failedLogins: 0, lockedUntil: null }).where(mine);
  const token = randomBytes(32).toString('base64url');
  await db
    .update(examCandidates)
    .set({
      tokenHash: sha256(token),
      tokenExpiresAt: new Date(Date.now() + ROOM.hours * 3_600_000),
    })
    .where(eq(examCandidates.id, hit.id));
  return { token, state: await state(db, token) };
}

export async function logout(db: Db, token: string | undefined) {
  if (token)
    await db
      .update(examCandidates)
      .set({ tokenHash: null, tokenExpiresAt: null })
      .where(eq(examCandidates.tokenHash, sha256(token)));
}

/* ------------------------------------------------------------------ the exam */

function clockOf(r: Room) {
  const now = new Date();
  return {
    phase: phaseOf(r.e, r.c, now),
    resultsReleased: !!r.e.resultsReleasedAt,
    now: now.toISOString(),
    endsAt: deadlineOf(r.e, r.c)?.toISOString() ?? null,
  };
}

export async function state(db: DbOrTx, token: string | undefined): Promise<ExamRoomState> {
  const r = await roomOf(db, token);
  const counts = await db
    .select({
      subject: examQuestions.subject,
      mcq: sql<number>`(count(*) filter (where ${examQuestions.type} = 'mcq'))::int`,
      numerical: sql<number>`(count(*) filter (where ${examQuestions.type} = 'numerical'))::int`,
    })
    .from(examQuestions)
    .where(eq(examQuestions.examId, r.e.id))
    .groupBy(examQuestions.subject)
    .orderBy(sql`min(${examQuestions.no})`);
  return {
    student: { name: r.name, rollNo: r.rollNo, batchName: r.batchName },
    exam: {
      id: r.e.id,
      kind: r.e.kind,
      name: r.e.name,
      durationMin: r.e.durationMin,
      marksCorrect: r.e.marksCorrect,
      marksWrongMcq: r.e.marksWrongMcq,
      marksWrongNumerical: r.e.marksWrongNumerical,
      sections: counts,
    },
    ...clockOf(r),
  };
}

/** Starts this student's clock. Pressing it again, or on another PC, never restarts it. */
export async function begin(db: Db, token: string | undefined) {
  await db.transaction(async (tx) => {
    const r = await roomOf(tx, token, true);
    const { phase } = clockOf(r);
    if (phase === 'writing') return;
    if (phase !== 'ready')
      throw conflict(
        phase === 'waiting' ? 'The exam has not started yet.' : 'This exam is over for you.',
      );
    await tx
      .update(examCandidates)
      .set({ startedAt: new Date() })
      .where(eq(examCandidates.id, r.c.id));
  });
  return state(db, token);
}

export async function paper(db: DbOrTx, token: string | undefined): Promise<ExamPaper> {
  const r = await roomOf(db, token);
  if (clockOf(r).phase !== 'writing') throw forbidden('The question paper is closed.');
  const [questions, answers] = await Promise.all([
    loadQuestions(db, [r.e.id]),
    db.select().from(examAnswers).where(eq(examAnswers.candidateId, r.c.id)),
  ]);
  return {
    // Listed field by field, so an answer can never slip through.
    questions: questions.map((q) => ({
      id: q.id,
      no: q.no,
      subject: q.subject,
      type: q.type,
      text: q.text,
      imageId: q.imageId,
      options: q.options,
    })),
    answers: answers.map((a) => ({
      questionId: a.questionId,
      value: a.value,
      marked: a.marked,
      seconds: a.seconds,
    })),
    away: r.c.awayCount,
  };
}

export async function image(db: DbOrTx, token: string | undefined, imageId: string) {
  const r = await roomOf(db, token);
  if (!isUuid(imageId)) throw notFound('Picture');
  const [img] = await db
    .select({ examId: examQuestions.examId })
    .from(examImages)
    .innerJoin(examQuestions, eq(examQuestions.id, examImages.questionId))
    .where(eq(examImages.id, imageId));
  if (!img) throw notFound('Picture');
  const writing = img.examId === r.e.id && clockOf(r).phase === 'writing';
  if (
    !writing &&
    !(await testsOf(db, r.c.studentId)).some((s) => s.e.id === img.examId && isOut(s))
  )
    throw forbidden('The question paper is closed.');
  return imageOf(db, img.examId, imageId);
}

/** Saves answers; with `submit` also hands the paper in. Sent often, so it does one small write. */
export async function save(
  db: Db,
  token: string | undefined,
  input: RoomSaveInput,
  submit = false,
) {
  const data = parse(roomSaveSchema, input);
  return db.transaction(async (tx) => {
    const r = await roomOf(tx, token, true);
    const clock = clockOf(r);
    if (!r.c.startedAt) throw conflict('Start the exam first.');
    const inTime = !r.c.submittedAt && Date.now() < deadlineOf(r.e, r.c)!.getTime() + ROOM.graceMs;
    if (!inTime) {
      // Asking again after handing in (a lost reply) is fine when nothing new is sent.
      if (!data.answers.length || (submit && r.c.submittedAt)) return clock;
      throw new HttpError(409, 'TIME_UP', 'Your time has ended, so these answers were not saved.');
    }
    if (data.answers.length) {
      const types = new Map(
        (
          await tx
            .select({ id: examQuestions.id, type: examQuestions.type })
            .from(examQuestions)
            .where(eq(examQuestions.examId, r.e.id))
        ).map((q) => [q.id, q.type]),
      );
      const latest = new Map(data.answers.map((x) => [x.questionId, x]));
      for (const x of latest.values()) {
        const type = types.get(x.questionId);
        if (!type) throw unprocessable('This question is not in your paper.');
        if (x.value !== null && !isStudentAnswer(type, x.value))
          throw unprocessable('This answer is not valid.');
      }
      await tx
        .insert(examAnswers)
        .values([...latest.values()].map((x) => ({ candidateId: r.c.id, ...x })))
        .onConflictDoUpdate({
          target: [examAnswers.candidateId, examAnswers.questionId],
          set: {
            value: sql`excluded.value`,
            marked: sql`excluded.marked`,
            seconds: sql`greatest(${examAnswers.seconds}, excluded.seconds)`,
            updatedAt: sql`now()`,
          },
        });
    }
    if (submit || data.away > r.c.awayCount)
      await tx
        .update(examCandidates)
        .set({
          awayCount: Math.max(r.c.awayCount, data.away),
          ...(submit ? { submittedAt: new Date() } : {}),
        })
        .where(eq(examCandidates.id, r.c.id));
    if (submit) {
      await audit(tx, null, 'exam.submit', { type: 'exam_candidate', id: r.c.id });
      return { ...clock, phase: 'submitted' as const };
    }
    return clock;
  });
}

/* ------------------------------------------------------------------ after the exam */

type Sat = { c: typeof examCandidates.$inferSelect; e: typeof exams.$inferSelect };
const isOut = ({ c, e }: Sat, now = new Date()) =>
  !!e.resultsReleasedAt && phaseOf(e, c, now) === 'submitted';

/** Every test of this student, newest first. */
async function testsOf(db: DbOrTx, studentId: string): Promise<Sat[]> {
  return db
    .select({ c: examCandidates, e: exams })
    .from(examCandidates)
    .innerJoin(exams, eq(exams.id, examCandidates.examId))
    .where(and(eq(examCandidates.studentId, studentId), isNull(exams.deletedAt)))
    .orderBy(desc(exams.examDate), desc(exams.createdAt), desc(exams.id));
}

/** The questions of these finished tests with the student's answers and marks. */
async function reviewed(db: DbOrTx, studentId: string, sat: Sat[]) {
  if (!sat.length) return [];
  const [questions, answers, kept] = await Promise.all([
    loadQuestions(
      db,
      sat.map((s) => s.e.id),
    ),
    db
      .select()
      .from(examAnswers)
      .where(
        inArray(
          examAnswers.candidateId,
          sat.map((s) => s.c.id),
        ),
      ),
    db
      .select({ id: examBookmarks.questionId })
      .from(examBookmarks)
      .where(eq(examBookmarks.studentId, studentId)),
  ]);
  const given = new Map(answers.map((a) => [a.questionId, a]));
  const marked = new Set(kept.map((k) => k.id));
  const of = new Map(sat.map((s) => [s.e.id, s.e]));
  return questions.map((q): SavedQuestion & { examId: string } => {
    const e = of.get(q.examId)!;
    const a = given.get(q.id);
    const verdict = verdictOf(q, a?.value);
    return {
      ...q,
      examName: e.name,
      given: a?.value ?? null,
      verdict,
      marks: marksFor(e, q, verdict),
      seconds: a?.seconds ?? 0,
      bookmarked: marked.has(q.id),
    };
  });
}

function chapterStrengths(questions: ReviewQuestion[]) {
  const map = new Map<string, ChapterStrength>();
  for (const q of questions) {
    if (!q.chapter) continue;
    const key = `${q.subject}|${q.chapter}`.toLowerCase();
    const s = map.get(key) ?? {
      subject: q.subject,
      chapter: q.chapter,
      correct: 0,
      attempted: 0,
      asked: 0,
    };
    // Whether they knew it, so a bonus question counts only if they answered it.
    s.asked++;
    if (q.given) {
      s.attempted++;
      if (q.verdict === 'correct') s.correct++;
    }
    map.set(key, s);
  }
  return [...map.values()];
}

const percent = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);
const monthOf = (e: { examDate: string }) => e.examDate.slice(0, 7);
/** Full length tests with results out, also those this student was absent for. */
const forToppers = (all: Sat[]) => all.filter(({ e }) => e.resultsReleasedAt && e.kind === 'full');

export async function home(db: DbOrTx, token: string | undefined): Promise<RoomHome> {
  const r = await roomOf(db, token);
  // A paper still being made is shown only to a student who came in with its PIN.
  const all = (await testsOf(db, r.c.studentId)).filter(
    ({ e }) => e.status !== 'draft' || e.id === r.e.id,
  );
  const now = new Date();
  const done = all.filter((s) => isOut(s, now));
  const [questions, counts] = await Promise.all([
    reviewed(db, r.c.studentId, done),
    db
      .select({ examId: examQuestions.examId, n: sql<number>`count(*)::int` })
      .from(examQuestions)
      .where(
        inArray(
          examQuestions.examId,
          all.map((s) => s.e.id),
        ),
      )
      .groupBy(examQuestions.examId),
  ]);
  const byExam = new Map<string, typeof questions>();
  for (const q of questions) byExam.set(q.examId, [...(byExam.get(q.examId) ?? []), q]);
  const full = done.filter((s) => s.e.kind === 'full');
  const latest = forToppers(all)[0];
  const tried = questions.filter((q) => q.given !== null);
  return {
    tests: all.map((s) => {
      const count = counts.find((c) => c.examId === s.e.id)?.n ?? 0;
      return {
        id: s.e.id,
        name: s.e.name,
        kind: s.e.kind,
        date: s.e.examDate,
        durationMin: s.e.durationMin,
        questionCount: count,
        phase: phaseOf(s.e, s.c, now),
        resultsReleased: !!s.e.resultsReleasedAt,
        marks: byExam.get(s.e.id)?.reduce((n, q) => n + q.marks, 0) ?? null,
        maxMarks: count * s.e.marksCorrect,
      };
    }),
    taken: all.filter((s) => phaseOf(s.e, s.c, now) === 'submitted').length,
    accuracy: percent(tried.filter((q) => q.verdict === 'correct').length, tried.length),
    gain: gainOf(
      (full.length ? full : done).map((s) => ({
        durationMin: s.e.durationMin + s.c.extraMinutes,
        answers: byExam.get(s.e.id)!.map((q) => ({ ...q, value: q.given })),
      })),
    ),
    chapters: chapterStrengths(questions),
    bookmarks: questions.filter((q) => q.bookmarked).length,
    topperMonth: latest ? monthOf(latest.e) : null,
  };
}

const listSchema = z.union([
  z.object({ bookmarks: z.literal('1') }),
  z.object({ subject: z.string().max(100), chapter: z.string().min(1).max(100) }),
]);
/** Questions of one chapter, or the bookmarked ones, over all finished tests. */
export async function questionList(
  db: DbOrTx,
  token: string | undefined,
  query: unknown,
): Promise<SavedQuestion[]> {
  const r = await roomOf(db, token);
  const want = parse(listSchema, query);
  const all = await reviewed(
    db,
    r.c.studentId,
    (await testsOf(db, r.c.studentId)).filter((s) => isOut(s)),
  );
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  return all.filter((q) =>
    'bookmarks' in want
      ? q.bookmarked
      : same(q.subject, want.subject) && same(q.chapter, want.chapter),
  );
}

export async function bookmark(
  db: Db,
  token: string | undefined,
  questionId: string,
  input: unknown,
) {
  const r = await roomOf(db, token);
  const { on } = parse(z.object({ on: z.boolean() }), input);
  const [q] = isUuid(questionId)
    ? await db
        .select({ examId: examQuestions.examId })
        .from(examQuestions)
        .where(eq(examQuestions.id, questionId))
    : [];
  const mine = (await testsOf(db, r.c.studentId)).some((s) => s.e.id === q?.examId && isOut(s));
  if (!mine) throw notFound('Question');
  const row = { studentId: r.c.studentId, questionId };
  if (on) await db.insert(examBookmarks).values(row).onConflictDoNothing();
  else
    await db
      .delete(examBookmarks)
      .where(
        and(eq(examBookmarks.studentId, row.studentId), eq(examBookmarks.questionId, questionId)),
      );
  return { on };
}

/**
 * Best 50 of a month over the full length tests this student was given. Each student counts once,
 * with their best test. Papers can have different totals, so the percentage decides.
 */
export async function toppers(
  db: DbOrTx,
  token: string | undefined,
  month?: string,
): Promise<RoomToppers> {
  const r = await roomOf(db, token);
  const full = forToppers(await testsOf(db, r.c.studentId));
  const months = [...new Set(full.map((s) => monthOf(s.e)))];
  const chosen = month && months.includes(month) ? month : months[0];
  if (!chosen) return { month: '', months, rows: [] };
  const papers = await Promise.all(
    full
      .filter((s) => monthOf(s.e) === chosen)
      .map(async ({ e }) => {
        const [res, people] = await Promise.all([
          computeResults(db, e),
          db
            .select({ id: examCandidates.id, studentId: examCandidates.studentId })
            .from(examCandidates)
            .where(eq(examCandidates.examId, e.id)),
        ]);
        const student = new Map(people.map((p) => [p.id, p.studentId]));
        return res.rows.map((x) => ({
          ...x,
          studentId: student.get(x.candidateId)!,
          examName: e.name,
          score: x.marks,
          maxMarks: res.maxMarks,
          marks: x.marks / res.maxMarks,
        }));
      }),
  );
  const seen = new Set<string>();
  const best = withRanks(papers.flat()).filter((x) => {
    if (seen.has(x.studentId)) return false;
    seen.add(x.studentId);
    return true;
  });
  return {
    month: chosen,
    months,
    rows: withRanks(best)
      .slice(0, 50)
      .map((x) => ({
        rank: x.rank,
        name: x.name,
        examName: x.examName,
        marks: x.score,
        maxMarks: x.maxMarks,
        accuracy: percent(x.correct, x.correct + x.wrong),
        me: x.studentId === r.c.studentId,
      })),
  };
}

/** The result of the test the student signed in to, or of another finished test of theirs. */
export async function result(
  db: DbOrTx,
  token: string | undefined,
  examId?: string,
): Promise<RoomResult> {
  const r = await roomOf(db, token);
  const wanted = examId ?? r.e.id;
  const sat = (await testsOf(db, r.c.studentId)).find((s) => s.e.id === wanted);
  if (!sat) throw notFound('Test');
  if (!isOut(sat)) throw forbidden('Results are not out yet. Your teacher will announce them.');
  const { e } = sat;
  const [all, questions] = await Promise.all([
    computeResults(db, e),
    reviewed(db, r.c.studentId, [sat]),
  ]);
  const me = all.rows.find((x) => x.candidateId === sat.c.id)!;
  return {
    exam: { id: e.id, name: e.name, kind: e.kind, date: e.examDate, durationMin: e.durationMin },
    leaders: all.rows.slice(0, 10).map(({ rank, name, marks }) => ({ rank, name, marks })),
    marks: me.marks,
    maxMarks: all.maxMarks,
    rank: me.rank,
    of: all.rows.length,
    average: Math.round((all.rows.reduce((s, x) => s + x.marks, 0) / all.rows.length) * 10) / 10,
    correct: me.correct,
    wrong: me.wrong,
    skipped: me.skipped,
    subjects: me.subjects,
    questions,
  };
}
