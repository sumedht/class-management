import type { RoomAnswer, RoomQuestion } from '@kc/shared';
import { cx } from '../../components/ui';

export type QStatus = 'new' | 'empty' | 'answered' | 'marked' | 'both';
export const statusOf = (a: RoomAnswer | undefined): QStatus =>
  !a
    ? 'new'
    : a.marked
      ? a.value !== null
        ? 'both'
        : 'marked'
      : a.value !== null
        ? 'answered'
        : 'empty';

export const STATUSES: { key: QStatus; label: string }[] = [
  { key: 'new', label: 'Not visited' },
  { key: 'empty', label: 'Not answered' },
  { key: 'answered', label: 'Answered' },
  { key: 'marked', label: 'Marked for review' },
  { key: 'both', label: 'Answered & marked for review (will be counted)' },
];
const look: Record<QStatus, string> = {
  new: 'rounded border border-line-2 bg-subtle text-ink',
  empty: 'rounded-b-2xl rounded-t bg-bad text-white',
  answered: 'rounded-t-2xl rounded-b bg-ok text-white',
  marked: 'rounded-full bg-violet-700 text-white',
  both: 'rounded-full bg-violet-700 text-white',
};

/** The number box of the real exam: shape and colour both tell the status. */
export const Bubble = ({ status, children }: { status: QStatus; children: React.ReactNode }) => (
  <span
    className={cx(
      'num relative grid h-9 w-10 shrink-0 place-items-center text-sm font-semibold',
      look[status],
    )}
  >
    {children}
    {status === 'both' && (
      <span className="absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-white bg-ok" />
    )}
  </span>
);

export const countOf = (
  qs: RoomQuestion[],
  answers: Map<string, RoomAnswer>,
): Record<QStatus, number> => {
  const n = { new: 0, empty: 0, answered: 0, marked: 0, both: 0 };
  for (const q of qs) n[statusOf(answers.get(q.id))]++;
  return n;
};
