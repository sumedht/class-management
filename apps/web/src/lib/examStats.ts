import type { RoomResult } from '@kc/shared';

/** Quick replies: answered faster than anyone can read a question. */
const QUICK_S = 15;

/** How a test was attempted, for the analysis page and its PDF. */
export function attemptStats(r: RoomResult) {
  const tried = r.questions.filter((q) => q.given !== null);
  const right = tried.filter((q) => q.verdict === 'correct').length;
  /** The time each question gets when the test is shared out equally. */
  const ideal = Math.round((r.exam.durationMin * 60) / r.questions.length);
  const group = (verdict: 'correct' | 'wrong', late: boolean) =>
    tried.filter((q) => q.verdict === verdict && q.seconds > ideal === late).length;
  const accuracy = tried.length ? Math.round((right / tried.length) * 100) : 0;
  return {
    tried: tried.length,
    right,
    accuracy,
    ideal,
    seconds: r.subjects.reduce((n, s) => n + s.seconds, 0),
    advice: !tried.length
      ? 'You did not answer any question. Start with the ones you find easy.'
      : accuracy < 50
        ? 'Less than half of your answers were right. Revise your weak chapters before you attempt more questions.'
        : accuracy < 75
          ? 'Your base is good. Look at each wrong answer below and find out why it went wrong.'
          : r.skipped > r.questions.length / 4
            ? 'Most of your answers were right, but many questions were left. Try to attempt more of them.'
            : 'Very good accuracy. Keep it, and work on your speed.',
    rows: [
      ['Right, in time', group('correct', false)],
      ['Right, overtime', group('correct', true)],
      ['Wrong, in time', group('wrong', false)],
      ['Wrong, overtime', group('wrong', true)],
      ['Not attempted', r.questions.length - tried.length],
      ['More than 2 minutes on it', r.questions.filter((q) => q.seconds > 120).length],
      [`Quick replies, under ${QUICK_S} seconds`, tried.filter((q) => q.seconds < QUICK_S).length],
    ] as [string, number][],
  };
}
export const perMinute = (s: { marks: number; seconds: number }) =>
  s.seconds ? (s.marks / (s.seconds / 60)).toFixed(1) : '–';
