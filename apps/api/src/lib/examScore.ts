/**
 * Marking an exam. Scores are worked out from the saved answers every time they are shown, so
 * correcting the answer key corrects every result at once.
 */
import {
  BONUS,
  type ExamGain,
  type QuestionType,
  type SubjectScore,
  type Verdict,
} from '@kc/shared';

export interface MarkingScheme {
  marksCorrect: number;
  marksWrongMcq: number;
  marksWrongNumerical: number;
}
export interface KeyedQuestion {
  id: string;
  subject: string;
  type: QuestionType;
  answer: string;
}
export interface GivenAnswer {
  value: string | null;
  seconds: number;
}

export function verdictOf(q: KeyedQuestion, given: string | null | undefined): Verdict {
  if (q.answer === BONUS) return 'correct'; // also for students who left it empty
  if (given === null || given === undefined || given === '') return 'skipped';
  if (q.type === 'mcq') return q.answer.split(',').includes(given) ? 'correct' : 'wrong';
  const [lo, hi = lo] = q.answer.split(' to ').map(Number);
  const n = Number(given);
  return n >= lo! && n <= hi! ? 'correct' : 'wrong';
}

export function marksFor(m: MarkingScheme, q: KeyedQuestion, v: Verdict) {
  if (v === 'correct') return m.marksCorrect;
  if (v === 'skipped') return 0;
  const minus = q.type === 'mcq' ? m.marksWrongMcq : m.marksWrongNumerical;
  return minus ? -minus : 0;
}

export function scoreOf(
  m: MarkingScheme,
  questions: KeyedQuestion[],
  answers: Map<string, GivenAnswer>,
) {
  const subjects = new Map<string, SubjectScore>();
  const total = { marks: 0, correct: 0, wrong: 0, skipped: 0 };
  for (const q of questions) {
    const a = answers.get(q.id);
    const v = verdictOf(q, a?.value);
    const marks = marksFor(m, q, v);
    const s = subjects.get(q.subject) ?? {
      subject: q.subject,
      marks: 0,
      maxMarks: 0,
      correct: 0,
      wrong: 0,
      skipped: 0,
      seconds: 0,
    };
    s.marks += marks;
    s.maxMarks += m.marksCorrect;
    s.seconds += a?.seconds ?? 0;
    s[v]++;
    subjects.set(q.subject, s);
    total.marks += marks;
    total[v]++;
  }
  return { ...total, subjects: [...subjects.values()] };
}

interface Ranked {
  marks: number;
  correct: number;
  wrong: number;
  subjects: { seconds: number }[];
}
/** Highest marks first. Same marks: higher accuracy first, then less time used. */
function better(a: Ranked, b: Ranked) {
  const accuracy = (x: Ranked) => (x.correct + x.wrong ? x.correct / (x.correct + x.wrong) : 0);
  const time = (x: Ranked) => x.subjects.reduce((n, s) => n + s.seconds, 0);
  return b.marks - a.marks || accuracy(b) - accuracy(a) || time(a) - time(b);
}
/** Students who are equal in everything share a rank: 1, 2, 2, 4. */
export function withRanks<T extends Ranked>(rows: T[]): (T & { rank: number })[] {
  const sorted = [...rows].sort(better);
  let rank = 0;
  return sorted.map((r, i) => {
    if (!i || better(sorted[i - 1]!, r) !== 0) rank = i + 1;
    return { ...r, rank };
  });
}

/** One finished test of one student, for the advice below. */
export interface SatTest {
  durationMin: number;
  answers: { value: string | null; verdict: Verdict; marks: number; seconds: number }[];
}
/**
 * What costs this student the most in an average test: questions left empty while there was time,
 * or wrong answers. Empty questions are valued at the student's own marks per answer so far.
 */
export function gainOf(tests: SatTest[]): ExamGain | null {
  const all = tests.flatMap((t) => t.answers);
  if (!all.length) return null;
  const tried = all.filter((a) => a.value !== null);
  const wrong = tried.filter((a) => a.verdict === 'wrong');
  const sum = (list: { marks: number; seconds: number }[], k: 'marks' | 'seconds') =>
    list.reduce((n, a) => n + a[k], 0);
  const blank = (all.length - tried.length) / tests.length;
  const spare =
    tests.reduce((n, t) => n + Math.max(0, t.durationMin * 60 - sum(t.answers, 'seconds')), 0) /
    tests.length;
  const perAnswer = tried.length ? Math.max(1, sum(tried, 'seconds') / tried.length) : 0;
  const more = perAnswer ? Math.min(blank, spare / perAnswer) : 0;
  const gain = tried.length ? Math.max(0, more * (sum(tried, 'marks') / tried.length)) : 0;
  const loss = -sum(wrong, 'marks') / tests.length;
  const base = {
    spareMinutes: Math.round(spare / 60),
    answeredPercent: Math.round((tried.length / all.length) * 100),
  };
  if (wrong.length && loss > gain)
    return {
      kind: 'wrong',
      questions: Math.max(1, Math.round(wrong.length / tests.length)),
      marks: Math.round(loss),
      ...base,
    };
  const questions = Math.round(blank);
  return questions ? { kind: 'blank', questions, marks: Math.round(gain), ...base } : null;
}
