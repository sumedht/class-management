/** Online exams, staff side: making the paper, running the exam, results. */
import { randomInt } from 'node:crypto';
import {
  examQuestionSchema,
  examSchema,
  examUpdateSchema,
  parseAnswerKey,
  questionProblem,
  type ExamCandidate,
  type ExamDetail,
  type ExamInput,
  type ExamQuestion,
  type ExamQuestionInput,
  type ExamResults,
  type ExamSummary,
  type ExamUpdateInput,
  type Paged,
} from '@kc/shared';
import { and, asc, desc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { schema, type Db, type DbOrTx } from '../db/client';
import { audit } from '../lib/audit';
import { canSeeBatch, requireStaff, type Actor } from '../lib/auth';
import { conflict, forbidden, invalid, notFound, parse, unprocessable } from '../lib/errors';
import { scoreOf, verdictOf, withRanks, type GivenAnswer } from '../lib/examScore';
import { paged } from '../lib/paging';
import { deadlineOf, phaseOf } from './examClock';
import { isUuid } from './common';

const { exams, examBatches, examQuestions, examImages, examCandidates, examAnswers } = schema;
const { students, batches } = schema;

type Exam = typeof exams.$inferSelect;

/* ------------------------------------------------------------------ access */

/** Teachers work with an exam only when every batch sitting it is theirs. */
const examScope = (a: Actor) =>
  a.role === 'owner'
    ? undefined
    : and(
        sql`exists (select 1 from exam_batches eb where eb.exam_id = ${exams.id})`,
        sql`not exists (select 1 from exam_batches eb where eb.exam_id = ${exams.id}
          and ${a.batchIds.length ? notInArray(sql`eb.batch_id`, a.batchIds) : sql`true`})`,
      );

async function visibleExam(db: DbOrTx, a: Actor, id: string, lock = false): Promise<Exam> {
  if (!isUuid(id)) throw notFound('Exam');
  const find = (scope?: ReturnType<typeof examScope>) => {
    const q = db
      .select()
      .from(exams)
      .where(and(eq(exams.id, id), isNull(exams.deletedAt), scope));
    return lock ? q.for('update') : q;
  };
  const [e] = await find(examScope(a));
  if (e) return e;
  if ((await find()).length) throw forbidden('This exam is not for your batches.');
  throw notFound('Exam');
}

async function checkBatches(db: DbOrTx, a: Actor, ids: string[], keep: string[] = []) {
  const unique = [...new Set(ids)];
  if (!unique.every((b) => canSeeBatch(a, b)))
    throw forbidden('One of these batches is not assigned to you.');
  const found = await db
    .select({ id: batches.id, isActive: batches.isActive })
    .from(batches)
    .where(and(inArray(batches.id, unique), isNull(batches.deletedAt)));
  const usable = found.filter((b) => b.isActive || keep.includes(b.id));
  if (usable.length !== unique.length) throw invalid({ batchIds: 'Pick from the open batches' });
  return unique;
}

/* ------------------------------------------------------------------ reading */

const questionCols = {
  id: examQuestions.id,
  examId: examQuestions.examId,
  no: examQuestions.no,
  subject: examQuestions.subject,
  type: examQuestions.type,
  chapter: examQuestions.chapter,
  text: examQuestions.text,
  imageId: examImages.id,
  options: examQuestions.options,
  answer: examQuestions.answer,
  solution: examQuestions.solution,
};
export async function loadQuestions(
  db: DbOrTx,
  examIds: string[],
): Promise<(ExamQuestion & { examId: string })[]> {
  if (!examIds.length) return [];
  return db
    .select(questionCols)
    .from(examQuestions)
    .leftJoin(examImages, eq(examImages.questionId, examQuestions.id))
    .where(inArray(examQuestions.examId, examIds))
    .orderBy(asc(examQuestions.no));
}

async function summaries(db: DbOrTx, list: Exam[]): Promise<ExamSummary[]> {
  if (!list.length) return [];
  const ids = list.map((e) => e.id);
  const [bs, qs, cs] = await Promise.all([
    db
      .select({ examId: examBatches.examId, id: batches.id, name: batches.name })
      .from(examBatches)
      .innerJoin(batches, eq(batches.id, examBatches.batchId))
      .where(inArray(examBatches.examId, ids))
      .orderBy(batches.name),
    loadQuestions(db, ids),
    db
      .select({ examId: examCandidates.examId, n: sql<number>`count(*)::int` })
      .from(examCandidates)
      .where(inArray(examCandidates.examId, ids))
      .groupBy(examCandidates.examId),
  ]);
  return list.map((e) => {
    const own = bs.filter((b) => b.examId === e.id);
    const questions = qs.filter((q) => q.examId === e.id);
    return {
      id: e.id,
      name: e.name,
      kind: e.kind,
      date: e.examDate,
      durationMin: e.durationMin,
      status: e.status,
      resultsReleased: !!e.resultsReleasedAt,
      batchIds: own.map((b) => b.id),
      batchNames: own.map((b) => b.name),
      questionCount: questions.length,
      readyCount: questions.filter((q) => !questionProblem(q)).length,
      students: cs.find((c) => c.examId === e.id)?.n ?? 0,
    };
  });
}

export async function listExams(
  db: DbOrTx,
  actor: Actor | null,
  page?: string,
): Promise<Paged<ExamSummary>> {
  const a = requireStaff(actor);
  const where = and(isNull(exams.deletedAt), examScope(a));
  return paged(page, db.$count(exams, where), async (limit, offset) =>
    summaries(
      db,
      await db
        .select()
        .from(exams)
        .where(where)
        .orderBy(desc(exams.examDate), desc(exams.createdAt), desc(exams.id))
        .limit(limit)
        .offset(offset),
    ),
  );
}

async function detail(db: DbOrTx, e: Exam): Promise<ExamDetail> {
  const [[summary], questions] = await Promise.all([summaries(db, [e]), loadQuestions(db, [e.id])]);
  return {
    ...summary!,
    marksCorrect: e.marksCorrect,
    marksWrongMcq: e.marksWrongMcq,
    marksWrongNumerical: e.marksWrongNumerical,
    questions: questions.map(({ examId: _, ...q }) => q),
  };
}

export async function getExam(db: DbOrTx, actor: Actor | null, id: string) {
  return detail(db, await visibleExam(db, requireStaff(actor), id));
}

/* ------------------------------------------------------------------ students and PINs */

/** 6 digits, first digit not 0, so a slip is never misread as a shorter number. */
const newExamPin = () => String(randomInt(100_000, 1_000_000));

/** Gives every active student of the exam's batches a PIN, and drops those no longer in them. */
export async function syncCandidates(db: DbOrTx, examId: string) {
  const should = await db
    .select({ id: students.id })
    .from(students)
    .innerJoin(examBatches, eq(examBatches.batchId, students.batchId))
    .where(
      and(
        eq(examBatches.examId, examId),
        eq(students.status, 'active'),
        isNull(students.deletedAt),
      ),
    );
  const have = await db
    .select({ studentId: examCandidates.studentId, startedAt: examCandidates.startedAt })
    .from(examCandidates)
    .where(eq(examCandidates.examId, examId));
  const shouldIds = new Set(should.map((s) => s.id));
  const haveIds = new Set(have.map((h) => h.studentId));
  const gone = have.filter((h) => !h.startedAt && !shouldIds.has(h.studentId));
  if (gone.length)
    await db.delete(examCandidates).where(
      and(
        eq(examCandidates.examId, examId),
        isNull(examCandidates.startedAt),
        inArray(
          examCandidates.studentId,
          gone.map((g) => g.studentId),
        ),
      ),
    );
  const fresh = should.filter((s) => !haveIds.has(s.id));
  // A PIN this student already has in another exam is skipped here and made again next time.
  if (fresh.length)
    await db
      .insert(examCandidates)
      .values(fresh.map((s) => ({ examId, studentId: s.id, pin: newExamPin() })))
      .onConflictDoNothing();
}

export async function listCandidates(
  db: DbOrTx,
  actor: Actor | null,
  id: string,
): Promise<ExamCandidate[]> {
  const a = requireStaff(actor);
  const e = await visibleExam(db, a, id);
  if (e.status !== 'ended') await syncCandidates(db, e.id);
  const rows = await db
    .select({
      c: examCandidates,
      name: students.fullName,
      rollNo: students.rollNo,
      batchName: batches.name,
      answered: sql<number>`(select count(*)::int from exam_answers ea
        where ea.candidate_id = ${examCandidates.id} and ea.value is not null)`,
    })
    .from(examCandidates)
    .innerJoin(students, eq(students.id, examCandidates.studentId))
    .innerJoin(batches, eq(batches.id, students.batchId))
    .where(eq(examCandidates.examId, e.id))
    .orderBy(batches.name, students.rollNo);
  const now = new Date();
  return rows.map(({ c, ...r }) => {
    const phase = phaseOf(e, c, now);
    return {
      id: c.id,
      ...r,
      pin: c.pin,
      phase,
      signedIn: !!c.tokenHash && !!c.tokenExpiresAt && c.tokenExpiresAt > now,
      locked: !!c.lockedUntil && c.lockedUntil > now,
      endsAt: phase === 'writing' ? deadlineOf(e, c)!.toISOString() : null,
      away: c.awayCount,
    };
  });
}

/* ------------------------------------------------------------------ making the paper */

export async function createExam(db: Db, actor: Actor | null, input: ExamInput) {
  const a = requireStaff(actor);
  const { sections, batchIds, date, ...data } = parse(examSchema, input);
  return db.transaction(async (tx) => {
    const ids = await checkBatches(tx, a, batchIds);
    const [e] = await tx
      .insert(exams)
      .values({ ...data, examDate: date, createdBy: a.id })
      .returning();
    await tx.insert(examBatches).values(ids.map((batchId) => ({ examId: e!.id, batchId })));
    let no = 0;
    await tx.insert(examQuestions).values(
      sections.flatMap((s) => [
        ...Array.from({ length: s.mcq }, () => ({
          examId: e!.id,
          no: ++no,
          subject: s.subject,
          type: 'mcq' as const,
        })),
        ...Array.from({ length: s.numerical }, () => ({
          examId: e!.id,
          no: ++no,
          subject: s.subject,
          type: 'numerical' as const,
        })),
      ]),
    );
    await syncCandidates(tx, e!.id);
    await audit(tx, a, 'exam.create', { type: 'exam', id: e!.id }, { after: { ...data, date } });
    return detail(tx, e!);
  });
}

export async function updateExam(db: Db, actor: Actor | null, id: string, input: ExamUpdateInput) {
  const a = requireStaff(actor);
  return db.transaction(async (tx) => {
    const e = await visibleExam(tx, a, id, true);
    if (e.status !== 'draft') throw conflict('The exam has started, so it cannot be changed.');
    const { batchIds, date, ...data } = parse(examUpdateSchema, input);
    const old = await tx.select().from(examBatches).where(eq(examBatches.examId, e.id));
    const ids = await checkBatches(
      tx,
      a,
      batchIds,
      old.map((b) => b.batchId),
    );
    const [next] = await tx
      .update(exams)
      .set({ ...data, examDate: date })
      .where(eq(exams.id, e.id))
      .returning();
    await tx.delete(examBatches).where(eq(examBatches.examId, e.id));
    await tx.insert(examBatches).values(ids.map((batchId) => ({ examId: e.id, batchId })));
    await syncCandidates(tx, e.id);
    await audit(tx, a, 'exam.update', { type: 'exam', id: e.id }, { after: { ...data, date } });
    return detail(tx, next!);
  });
}

/** An exam nobody wrote is removed. One with answers is only hidden, and only by the owner. */
export async function deleteExam(db: Db, actor: Actor | null, id: string) {
  const a = requireStaff(actor);
  return db.transaction(async (tx) => {
    const e = await visibleExam(tx, a, id, true);
    if (e.status === 'live') throw conflict('End the exam before deleting it.');
    const written = await tx.$count(
      examCandidates,
      and(eq(examCandidates.examId, e.id), sql`${examCandidates.startedAt} is not null`),
    );
    if (written && a.role !== 'owner')
      throw forbidden('Students have written this exam. Only the owner can delete it.');
    if (written) await tx.update(exams).set({ deletedAt: new Date() }).where(eq(exams.id, e.id));
    else await tx.delete(exams).where(eq(exams.id, e.id));
    await audit(
      tx,
      a,
      'exam.delete',
      { type: 'exam', id: e.id },
      { before: { name: e.name, written } },
    );
    return { ok: true };
  });
}

async function questionOf(tx: DbOrTx, examId: string, qid: string) {
  const q = isUuid(qid) ? (await loadQuestions(tx, [examId])).find((x) => x.id === qid) : undefined;
  if (!q) throw notFound('Question');
  return q;
}

const keyProblem = (type: ExamQuestion['type']) =>
  type === 'mcq'
    ? 'Write A, B, C or D. If two are right: A,C'
    : 'Write a number such as 45 or -2.5, or a range such as 2.4 to 2.6';

/** After the exam starts only the answer and the solution can be corrected. */
export async function updateQuestion(
  db: Db,
  actor: Actor | null,
  id: string,
  qid: string,
  input: ExamQuestionInput,
): Promise<ExamQuestion> {
  const a = requireStaff(actor);
  const data = parse(examQuestionSchema, input);
  return db.transaction(async (tx) => {
    const e = await visibleExam(tx, a, id, true);
    const q = await questionOf(tx, e.id, qid);
    const answer = data.answer ? parseAnswerKey(q.type, data.answer) : '';
    if (answer === null) throw invalid({ answer: keyProblem(q.type) });
    const options = q.type === 'mcq' && data.options.some(Boolean) ? data.options : [];
    if (e.status !== 'draft') {
      if (data.text !== q.text || options.join('\n') !== q.options.join('\n'))
        throw conflict('The exam has started. Only the answer and the solution can be changed.');
      if (!answer) throw invalid({ answer: 'An answer is needed once the exam has started' });
    }
    await tx
      .update(examQuestions)
      .set({ text: data.text, chapter: data.chapter, options, answer, solution: data.solution })
      .where(eq(examQuestions.id, q.id));
    if (e.status !== 'draft' && answer !== q.answer)
      await audit(
        tx,
        a,
        'exam.key_change',
        { type: 'exam', id: e.id },
        { before: { no: q.no, answer: q.answer }, after: { no: q.no, answer } },
      );
    const { examId: _, ...saved } = await questionOf(tx, e.id, qid);
    return saved;
  });
}

const keySchema = z.object({
  answers: z
    .array(z.object({ no: z.number().int().min(1).max(200), answer: z.string().max(60) }))
    .min(1)
    .max(200),
});
/** The whole pasted answer key: saved completely, or not at all. */
export async function setAnswerKey(db: Db, actor: Actor | null, id: string, input: unknown) {
  const a = requireStaff(actor);
  const { answers } = parse(keySchema, input);
  return db.transaction(async (tx) => {
    const e = await visibleExam(tx, a, id, true);
    const byNo = new Map((await loadQuestions(tx, [e.id])).map((q) => [q.no, q]));
    const changes: { no: number; from: string; to: string }[] = [];
    for (const { no, answer } of answers) {
      const q = byNo.get(no);
      const key = q && parseAnswerKey(q.type, answer);
      if (!q || !key) throw unprocessable(`The answer for question ${no} can't be read.`);
      if (key === q.answer) continue;
      changes.push({ no, from: q.answer, to: key });
      await tx.update(examQuestions).set({ answer: key }).where(eq(examQuestions.id, q.id));
    }
    if (changes.length)
      await audit(tx, a, 'exam.key_change', { type: 'exam', id: e.id }, { after: { changes } });
    return detail(tx, e);
  });
}

/* ------------------------------------------------------------------ question pictures */

const IMAGE_MAX = 600_000;
/** The type is read from the file itself. SVG is refused because it can carry scripts. */
function imageMime(b: Buffer) {
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP')
    return 'image/webp';
  return null;
}

export async function setImage(
  db: Db,
  actor: Actor | null,
  id: string,
  qid: string,
  base64: unknown,
): Promise<ExamQuestion> {
  const a = requireStaff(actor);
  return db.transaction(async (tx) => {
    const e = await visibleExam(tx, a, id, true);
    if (e.status !== 'draft') throw conflict('The exam has started, so pictures cannot change.');
    const q = await questionOf(tx, e.id, qid);
    await tx.delete(examImages).where(eq(examImages.questionId, q.id));
    if (base64 !== null) {
      const data = Buffer.from(typeof base64 === 'string' ? base64 : '', 'base64');
      const mime = imageMime(data);
      if (!mime) throw unprocessable('Use a PNG, JPG or WebP picture.');
      if (data.length > IMAGE_MAX) throw unprocessable('This picture is too large.');
      await tx.insert(examImages).values({ questionId: q.id, mime, data });
    }
    const { examId: _, ...saved } = await questionOf(tx, e.id, qid);
    return saved;
  });
}

export async function getImage(db: DbOrTx, actor: Actor | null, id: string, imageId: string) {
  const e = await visibleExam(db, requireStaff(actor), id);
  return imageOf(db, e.id, imageId);
}

export async function imageOf(db: DbOrTx, examId: string, imageId: string) {
  if (!isUuid(imageId)) throw notFound('Picture');
  const [img] = await db
    .select({ mime: examImages.mime, data: examImages.data })
    .from(examImages)
    .innerJoin(examQuestions, eq(examQuestions.id, examImages.questionId))
    .where(and(eq(examImages.id, imageId), eq(examQuestions.examId, examId)));
  if (!img) throw notFound('Picture');
  return img;
}

/* ------------------------------------------------------------------ running the exam */

/** Opens the exam, or opens an ended one again for students who still have to write it. */
export async function startExam(db: Db, actor: Actor | null, id: string) {
  const a = requireStaff(actor);
  return db.transaction(async (tx) => {
    const e = await visibleExam(tx, a, id, true);
    if (e.status === 'live') return detail(tx, e);
    if (e.resultsReleasedAt)
      throw conflict('Students can already see the answers, so this exam cannot open again.');
    const bad = (await loadQuestions(tx, [e.id])).filter(questionProblem);
    if (bad.length)
      throw conflict(
        `${bad.length} question${bad.length > 1 ? 's are' : ' is'} not ready. First: question ${bad[0]!.no} (${questionProblem(bad[0]!)}).`,
      );
    await syncCandidates(tx, e.id);
    const [next] = await tx
      .update(exams)
      .set({ status: 'live', endedAt: null })
      .where(eq(exams.id, e.id))
      .returning();
    await audit(tx, a, 'exam.start', { type: 'exam', id: e.id });
    return detail(tx, next!);
  });
}

/** Closes the exam for everyone. Whatever students saved until now is marked. */
export async function endExam(db: Db, actor: Actor | null, id: string) {
  const a = requireStaff(actor);
  return db.transaction(async (tx) => {
    const e = await visibleExam(tx, a, id, true);
    if (e.status !== 'live') throw conflict('This exam is not running.');
    const [next] = await tx
      .update(exams)
      .set({ status: 'ended', endedAt: new Date() })
      .where(eq(exams.id, e.id))
      .returning();
    await audit(tx, a, 'exam.end', { type: 'exam', id: e.id });
    return detail(tx, next!);
  });
}

/** Lets students see their marks and the answers. Only after the exam has ended for all. */
export async function releaseResults(db: Db, actor: Actor | null, id: string, released: unknown) {
  const a = requireStaff(actor);
  const on = parse(z.boolean(), released);
  return db.transaction(async (tx) => {
    const e = await visibleExam(tx, a, id, true);
    if (e.status !== 'ended') throw conflict('End the exam first. Results include the answers.');
    const [next] = await tx
      .update(exams)
      .set({ resultsReleasedAt: on ? new Date() : null })
      .where(eq(exams.id, e.id))
      .returning();
    await audit(tx, a, 'exam.release', { type: 'exam', id: e.id }, { after: { released: on } });
    return detail(tx, next!);
  });
}

const timeSchema = z.object({
  minutes: z.number().int().min(1).max(180),
  /** Absent: everyone who is writing now. */
  candidateId: z.string().uuid().optional(),
});
/**
 * Extra time after a power cut or a stuck PC. For one student it also reopens a paper that was
 * submitted or ran out of time: they get exactly these minutes from now.
 */
export async function addTime(db: Db, actor: Actor | null, id: string, input: unknown) {
  const a = requireStaff(actor);
  const { minutes, candidateId } = parse(timeSchema, input);
  return db.transaction(async (tx) => {
    const e = await visibleExam(tx, a, id, true);
    if (e.status !== 'live') throw conflict('This exam is not running.');
    const now = new Date();
    const rows = await tx
      .select()
      .from(examCandidates)
      .where(
        and(
          eq(examCandidates.examId, e.id),
          candidateId ? eq(examCandidates.id, candidateId) : undefined,
        ),
      )
      .for('update');
    if (candidateId && !rows.length) throw notFound('Student');
    let changed = 0;
    for (const c of rows) {
      const phase = phaseOf(e, c, now);
      if (phase !== 'writing' && !(candidateId && phase === 'submitted')) continue;
      const over = now.getTime() - deadlineOf(e, c)!.getTime();
      const extra =
        phase === 'writing'
          ? c.extraMinutes + minutes
          : // Counted from now, also when they submitted early and had time left.
            c.extraMinutes + Math.ceil(over / 60_000) + minutes;
      await tx
        .update(examCandidates)
        .set({ extraMinutes: extra, submittedAt: null })
        .where(eq(examCandidates.id, c.id));
      changed++;
    }
    if (!changed)
      throw conflict(
        candidateId ? 'This student has not started yet.' : 'Nobody is writing right now.',
      );
    await audit(
      tx,
      a,
      'exam.add_time',
      { type: 'exam', id: e.id },
      { after: { minutes, candidateId, changed } },
    );
    return { changed };
  });
}

/** New PIN for one student. Also unlocks them and signs them out of the PC they are on. */
export async function resetPin(db: Db, actor: Actor | null, id: string, candidateId: string) {
  const a = requireStaff(actor);
  const e = await visibleExam(db, a, id);
  if (!isUuid(candidateId)) throw notFound('Student');
  const pin = newExamPin();
  const [c] = await db
    .update(examCandidates)
    .set({ pin, failedLogins: 0, lockedUntil: null, tokenHash: null, tokenExpiresAt: null })
    .where(and(eq(examCandidates.id, candidateId), eq(examCandidates.examId, e.id)))
    .returning({ id: examCandidates.id });
  if (!c) throw notFound('Student');
  await audit(db, a, 'exam.reset_pin', { type: 'exam_candidate', id: c.id });
  return { pin };
}

/* ------------------------------------------------------------------ results */

export async function answersOf(db: DbOrTx, examId: string) {
  const rows = await db
    .select({
      candidateId: examAnswers.candidateId,
      questionId: examAnswers.questionId,
      value: examAnswers.value,
      seconds: examAnswers.seconds,
    })
    .from(examAnswers)
    .innerJoin(examCandidates, eq(examCandidates.id, examAnswers.candidateId))
    .where(eq(examCandidates.examId, examId));
  const map = new Map<string, Map<string, GivenAnswer>>();
  for (const r of rows) {
    if (!map.has(r.candidateId)) map.set(r.candidateId, new Map());
    map.get(r.candidateId)!.set(r.questionId, r);
  }
  return map;
}

/** Marks of everyone who has finished, best first. */
export async function computeResults(db: DbOrTx, e: Exam): Promise<ExamResults> {
  const [questions, answers, people] = await Promise.all([
    loadQuestions(db, [e.id]),
    answersOf(db, e.id),
    db
      .select({
        c: examCandidates,
        name: students.fullName,
        rollNo: students.rollNo,
        batchName: batches.name,
      })
      .from(examCandidates)
      .innerJoin(students, eq(students.id, examCandidates.studentId))
      .innerJoin(batches, eq(batches.id, students.batchId))
      .where(eq(examCandidates.examId, e.id))
      .orderBy(students.rollNo),
  ]);
  const now = new Date();
  const done = people.filter((p) => phaseOf(e, p.c, now) === 'submitted');
  const none = new Map<string, GivenAnswer>();
  const rows = withRanks(
    done.map((p) => ({
      candidateId: p.c.id,
      name: p.name,
      rollNo: p.rollNo,
      batchName: p.batchName,
      ...scoreOf(e, questions, answers.get(p.c.id) ?? none),
    })),
  );
  return {
    maxMarks: questions.length * e.marksCorrect,
    rows,
    pending: people.length - done.length,
    questions: questions.map((q) => {
      const n = { correct: 0, wrong: 0, skipped: 0 };
      for (const p of done) n[verdictOf(q, answers.get(p.c.id)?.get(q.id)?.value)]++;
      return { no: q.no, subject: q.subject, answer: q.answer, ...n };
    }),
  };
}

export async function getResults(db: DbOrTx, actor: Actor | null, id: string) {
  return computeResults(db, await visibleExam(db, requireStaff(actor), id));
}
