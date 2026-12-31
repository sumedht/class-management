import type { RoomAnswer, RoomQuestion } from '@kc/shared';
import { cx } from '../../components/ui';

/** `both`: marked for review with an answer. It is shown as marked, with a dot, and is counted. */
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

export const LABEL: Record<QStatus, string> = {
  answered: 'Answered',
  empty: 'Not answered',
  marked: 'Marked',
  new: 'Not visited',
  both: 'Marked, with an answer',
};
const look: Record<QStatus, string> = {
  new: 'border border-line bg-subtle text-ink',
  empty: 'bg-bad text-white',
  answered: 'bg-ok text-white',
  marked: 'bg-[#8f5fe0] text-white',
  both: 'bg-[#8f5fe0] text-white',
};

export function Tile({
  status,
  no,
  current,
  onClick,
}: {
  status: QStatus;
  no: number;
  current: boolean;
  onClick: () => void;
}) {
  return (
    <button
      aria-label={`Question ${no}: ${LABEL[status]}`}
      aria-current={current || undefined}
      onClick={onClick}
      className={cx(
        'num relative grid h-11 place-items-center rounded-lg text-sm font-semibold lg:h-12',
        look[status],
        current && 'ring-2 ring-brand-200 ring-offset-2 ring-offset-[#17181d]',
      )}
    >
      {no}
      {status === 'both' && (
        <span className="absolute -bottom-1 -right-1 size-3 rounded-full border-2 border-[#17181d] bg-ok-dark" />
      )}
    </button>
  );
}

/** The four kinds, in the order of the palette's legend. */
export const Legend = ({ counts }: { counts: Record<QStatus, number> }) => (
  <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs text-ink-2">
    {(
      [
        ['answered', counts.answered],
        ['empty', counts.empty],
        ['marked', counts.marked + counts.both],
        ['new', counts.new],
      ] as const
    ).map(([k, n]) => (
      <div key={k} className="flex items-center gap-2">
        <span className={cx('size-4 rounded', look[k])} />
        <dt>{LABEL[k]}</dt>
        <dd className="num font-bold text-ink">{n}</dd>
      </div>
    ))}
  </dl>
);

export const countOf = (
  qs: RoomQuestion[],
  answers: Map<string, RoomAnswer>,
): Record<QStatus, number> => {
  const n = { new: 0, empty: 0, answered: 0, marked: 0, both: 0 };
  for (const q of qs) n[statusOf(answers.get(q.id))]++;
  return n;
};
