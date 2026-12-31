import { useEffect, useState } from 'react';
import type { RoomToppers } from '@kc/shared';
import { examRoom } from '../../api/examRoom';
import { Button, Skeleton, cx } from '../../components/ui';
import { Panel, Pill, Title } from './Shell';
import { BackTo } from './Solutions';
import { monthName } from './TestsTab';

export function Toppers({ onBack }: { onBack: () => void }) {
  const [month, setMonth] = useState<string>();
  const [t, setT] = useState<RoomToppers | null>(null);
  const [failed, setFailed] = useState(false);
  const [n, again] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    examRoom.toppers(month).then(
      (x) => live && setT(x),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [month, n]);
  return (
    <>
      <BackTo onClick={onBack}>Tests</BackTo>
      <Title sub="Each student's best full length test of the month. With equal marks, better accuracy and then less time comes first.">
        {t?.month ? `${monthName(t.month, true)} toppers` : 'Toppers'}
      </Title>
      {t && t.months.length > 1 && (
        <div className="flex gap-3 overflow-x-auto">
          {t.months.map((m) => (
            <Pill key={m} active={m === t.month} onClick={() => setMonth(m)}>
              {monthName(m, true)}
            </Pill>
          ))}
        </div>
      )}
      {failed ? (
        <Panel className="space-y-3 text-center text-sm">
          <p>Could not load the list.</p>
          <Button onClick={() => again((x) => x + 1)}>Try again</Button>
        </Panel>
      ) : !t ? (
        <Skeleton className="h-80" />
      ) : (
        <Panel>
          <ol className="divide-y divide-line">
            {t.rows.map((r, i) => (
              <li
                key={i}
                className={cx(
                  'flex items-center gap-4 px-2 py-3',
                  r.me && 'rounded-lg bg-brand-50',
                )}
              >
                <span
                  className={cx(
                    'num w-8 text-lg font-bold',
                    r.rank <= 3 ? 'text-warn' : 'text-muted',
                  )}
                >
                  {r.rank}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">
                    {r.name} {r.me && <span className="text-xs text-brand">You</span>}
                  </div>
                  <div className="truncate text-xs text-muted">
                    {r.examName} · {r.accuracy}% accuracy
                  </div>
                </div>
                <span className="num font-bold">
                  {r.marks} <span className="text-xs text-muted">/ {r.maxMarks}</span>
                </span>
              </li>
            ))}
          </ol>
        </Panel>
      )}
    </>
  );
}
