/** The exam clock. Always the server's time: the clock on a lab PC is never trusted. */
import type { CandidatePhase, ExamStatus } from '@kc/shared';

interface ExamTimes {
  status: ExamStatus;
  durationMin: number;
  endedAt: Date | null;
}
interface CandidateTimes {
  startedAt: Date | null;
  submittedAt: Date | null;
  extraMinutes: number;
}

/** When this student's time ends: their own start + the exam's length, or when staff end it. */
export function deadlineOf(e: ExamTimes, c: CandidateTimes): Date | null {
  if (!c.startedAt) return null;
  const own = c.startedAt.getTime() + (e.durationMin + c.extraMinutes) * 60_000;
  return new Date(e.status === 'ended' && e.endedAt ? Math.min(own, e.endedAt.getTime()) : own);
}

export function phaseOf(e: ExamTimes, c: CandidateTimes, now: Date): CandidatePhase {
  if (c.startedAt) return c.submittedAt || now >= deadlineOf(e, c)! ? 'submitted' : 'writing';
  return e.status === 'live' ? 'ready' : e.status === 'draft' ? 'waiting' : 'missed';
}
