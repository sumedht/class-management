/**
 * Online exams, student side. Students sign in with roll number + the PIN on their slip. This
 * sign-in is separate from staff sessions and opens nothing except that one exam.
 */
import { createHash, randomBytes } from 'node:crypto';
import {
  isStudentAnswer,
  roomSaveSchema,
  type ChapterStrength,
  type ExamPaper,
  type ExamRoomState,
  type RoomResult,
  type RoomSaveInput,
} from '@kc/shared';
import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { schema, type Db, type DbOrTx } from '../db/client';
import { audit } from '../lib/audit';
import { sha256 } from '../lib/auth';
import { HttpError, conflict, forbidden, parse, unprocessable } from '../lib/errors';
import { marksFor, verdictOf } from '../lib/examScore';
import { deadlineOf, phaseOf } from './examClock';
import { computeResults, imageOf, loadQuestions } from './exams';

const { exams, examCandidates, examAnswers, examQuestions, students } = schema;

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
    .select({ c: examCandidates, e: exams, name: students.fullName, rollNo: students.rollNo })
    .from(examCandidates)
    .innerJoin(exams, eq(exams.id, examCandidates.examId))
    .innerJoin(students, eq(students.id, examCandidates.studentId))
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
    student: { name: r.name, rollNo: r.rollNo },
    exam: {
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
  const { phase, resultsReleased } = clockOf(r);
  if (phase !== 'writing' && !(phase === 'submitted' && resultsReleased))
    throw forbidden('The question paper is closed.');
  return imageOf(db, r.e.id, imageId);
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

/** Chapters over all of this student's exams that are finished and have results out. */
async function chapterStrengths(db: DbOrTx, studentId: string) {
  const now = new Date();
  const sat = (
    await db
      .select({ c: examCandidates, e: exams })
      .from(examCandidates)
      .innerJoin(exams, eq(exams.id, examCandidates.examId))
      .where(
        and(
          eq(examCandidates.studentId, studentId),
          isNull(exams.deletedAt),
          isNotNull(exams.resultsReleasedAt),
        ),
      )
  ).filter(({ c, e }) => phaseOf(e, c, now) === 'submitted');
  const [questions, answers] = await Promise.all([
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
  ]);
  const given = new Map(answers.map((a) => [a.questionId, a.value]));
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
    const value = given.get(q.id);
    s.asked++;
    if (value) {
      s.attempted++;
      if (verdictOf(q, value) === 'correct') s.correct++;
    }
    map.set(key, s);
  }
  return { tests: sat.length, chapters: [...map.values()] };
}

export async function result(db: DbOrTx, token: string | undefined): Promise<RoomResult> {
  const r = await roomOf(db, token);
  const { phase, resultsReleased } = clockOf(r);
  if (phase !== 'submitted' || !resultsReleased)
    throw forbidden('Results are not out yet. Your teacher will announce them.');
  const [all, questions, answers, strengths] = await Promise.all([
    computeResults(db, r.e),
    loadQuestions(db, [r.e.id]),
    db.select().from(examAnswers).where(eq(examAnswers.candidateId, r.c.id)),
    chapterStrengths(db, r.c.studentId),
  ]);
  const me = all.rows.find((x) => x.candidateId === r.c.id)!;
  const given = new Map(answers.map((a) => [a.questionId, a]));
  return {
    ...strengths,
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
    questions: questions.map(({ examId: _, ...q }) => {
      const a = given.get(q.id);
      const verdict = verdictOf(q, a?.value);
      return {
        ...q,
        given: a?.value ?? null,
        verdict,
        marks: marksFor(r.e, q, verdict),
        seconds: a?.seconds ?? 0,
      };
    }),
  };
}
