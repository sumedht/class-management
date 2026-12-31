import { useEffect, useState } from 'react';
import { Printer } from 'lucide-react';
import {
  BONUS,
  type ExamRoomState,
  OPTION_LETTERS,
  type ReviewQuestion,
  type RoomResult,
  formatSeconds,
  strengthOf,
} from '@kc/shared';
import { ApiError } from '../../api/client';
import { examRoom } from '../../api/examRoom';
import { Badge, Button, Card, Chip, Skeleton, StatCard, cx } from '../../components/ui';
import { QuestionBody } from './QuestionView';

/** Quick replies: answered faster than anyone can read a question. */
const QUICK_S = 15;
const GROUPS = ['Good', 'Needs improvement', 'Weak', 'Not yet tested'] as const;
const groupTone = {
  Good: 'ok',
  'Needs improvement': 'warn',
  Weak: 'bad',
  'Not yet tested': 'muted',
} as const;

export function ResultView({ state }: { state: ExamRoomState }) {
  const [r, setR] = useState<RoomResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [no, setNo] = useState<number | null>(null);
  const [only, setOnly] = useState<'all' | 'correct' | 'wrong' | 'skipped'>('all');
  const load = () => {
    setError(null);
    examRoom
      .result()
      .then(setR, (e: unknown) =>
        setError(e instanceof ApiError ? e.message : 'Could not load your result.'),
      );
  };
  useEffect(load, []);
  if (error)
    return (
      <Card className="p-6 text-center text-sm">
        <p className="mb-3">{error}</p>
        <Button onClick={load}>Try again</Button>
      </Card>
    );
  if (!r) return <Skeleton className="h-64" />;

  const attempted = r.questions.filter((q) => q.given !== null);
  const right = attempted.filter((q) => q.verdict === 'correct');
  const accuracy = attempted.length ? Math.round((right.length / attempted.length) * 100) : 0;
  const ideal = Math.round((state.exam.durationMin * 60) / r.questions.length);
  const group = (verdict: 'correct' | 'wrong', late: boolean) =>
    attempted.filter((q) => q.verdict === verdict && q.seconds > ideal === late).length;
  const list = r.questions.filter((q) => only === 'all' || q.verdict === only);
  const open = r.questions.find((q) => q.no === no);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="font-display text-2xl font-bold">Your result</h1>
        <Button
          size="sm"
          variant="secondary"
          className="print:hidden"
          onClick={() => window.print()}
        >
          <Printer className="size-4" /> Print or save as PDF
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Marks" value={`${r.marks} / ${r.maxMarks}`} sub={`Average ${r.average}`} />
        <StatCard label="Rank" value={`${r.rank} of ${r.of}`} />
        <StatCard
          label="Strike rate"
          value={`${accuracy}%`}
          sub={`${right.length} right of ${attempted.length} attempted`}
        />
        <StatCard label="Wrong / left" value={`${r.wrong} / ${r.skipped}`} />
      </div>

      <Card className="p-5">
        <h2 className="mb-3 font-display font-bold">Score & time</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead className="text-xs text-muted">
              <tr>
                <th className="py-1 text-left">Subject</th>
                <th>Marks</th>
                <th>Right</th>
                <th>Wrong</th>
                <th>Left</th>
                <th>Time</th>
                <th>Marks per minute</th>
              </tr>
            </thead>
            <tbody className="num divide-y divide-line">
              {r.subjects.map((s) => (
                <tr key={s.subject}>
                  <td className="py-2 text-left font-sans font-medium">{s.subject}</td>
                  <td>
                    {s.marks} / {s.maxMarks}
                  </td>
                  <td className="text-ok">{s.correct}</td>
                  <td className="text-bad">{s.wrong}</td>
                  <td className="text-muted">{s.skipped}</td>
                  <td>{formatSeconds(s.seconds)}</td>
                  <td>{s.seconds ? (s.marks / (s.seconds / 60)).toFixed(1) : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid gap-5 md:grid-cols-2">
        <Card className="p-5">
          <h2 className="font-display font-bold">How you attempted the test</h2>
          <p className="mb-3 text-xs text-muted">
            In time means within {formatSeconds(ideal)}, the average time for one question.
          </p>
          <dl className="space-y-1.5 text-sm">
            {(
              [
                ['Right, in time', group('correct', false)],
                ['Right, overtime', group('correct', true)],
                ['Wrong, in time', group('wrong', false)],
                ['Wrong, overtime', group('wrong', true)],
                ['Not attempted', r.questions.length - attempted.length],
                ['More than 2 minutes on it', r.questions.filter((q) => q.seconds > 120).length],
                [
                  `Quick replies, under ${QUICK_S} seconds`,
                  attempted.filter((q) => q.seconds < QUICK_S).length,
                ],
              ] as const
            ).map(([label, n]) => (
              <div key={label} className="flex justify-between border-b border-line pb-1.5">
                <dt>{label}</dt>
                <dd className="num font-semibold">{n}</dd>
              </div>
            ))}
          </dl>
        </Card>
        <Card className="p-5">
          <h2 className="mb-3 font-display font-bold">Top 10</h2>
          <ol className="space-y-1.5 text-sm">
            {r.leaders.map((l, i) => (
              <li key={i} className="flex gap-3 border-b border-line pb-1.5">
                <span className="num w-6 font-semibold text-brand">{l.rank}</span>
                <span className="flex-1 truncate">{l.name}</span>
                <span className="num font-semibold">{l.marks}</span>
              </li>
            ))}
          </ol>
        </Card>
      </div>

      {r.chapters.length > 0 && (
        <Card className="p-5">
          <h2 className="font-display font-bold">Chapter strengths</h2>
          <p className="mb-3 text-xs text-muted">
            From {r.tests === 1 ? 'this test' : `your ${r.tests} tests here`}. Right answers out of
            the ones you attempted.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            {GROUPS.map((g) => {
              const own = r.chapters.filter((c) => strengthOf(c) === g);
              return (
                own.length > 0 && (
                  <div key={g}>
                    <Badge tone={groupTone[g]}>{g}</Badge>
                    <ul className="mt-2 space-y-1 text-sm">
                      {own.map((c) => (
                        <li key={c.subject + c.chapter} className="flex justify-between gap-3">
                          <span className="truncate">
                            {c.chapter} <span className="text-xs text-muted">{c.subject}</span>
                          </span>
                          <span className="num text-xs">
                            {c.attempted ? `${c.correct} / ${c.attempted}` : '–'}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )
              );
            })}
          </div>
        </Card>
      )}

      <Card className="p-5 print:hidden">
        <h2 className="mb-3 font-display font-bold">Question-wise solutions</h2>
        <div className="mb-3 flex flex-wrap gap-2">
          {(
            [
              ['all', 'All'],
              ['correct', 'Right'],
              ['wrong', 'Wrong'],
              ['skipped', 'Left'],
            ] as const
          ).map(([k, label]) => (
            <Chip key={k} active={only === k} onClick={() => setOnly(k)}>
              {label}
            </Chip>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {list.map((q) => (
            <button
              key={q.id}
              aria-label={`Question ${q.no}`}
              onClick={() => setNo(q.no)}
              className={cx(
                'num size-9 rounded-md text-xs font-semibold',
                q.verdict === 'correct'
                  ? 'bg-ok-50 text-ok-dark'
                  : q.verdict === 'wrong'
                    ? 'bg-bad-50 text-bad'
                    : 'bg-subtle text-muted',
                q.no === no && 'ring-2 ring-brand',
              )}
            >
              {q.no}
            </button>
          ))}
        </div>
        {open && <Review key={open.id} q={open} />}
      </Card>
    </div>
  );
}

function Review({ q }: { q: ReviewQuestion }) {
  const right = q.answer.split(',');
  return (
    <div className="mt-5 space-y-4 border-t border-line pt-5">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <b>Question {q.no}</b>
        <span className="text-muted">{[q.subject, q.chapter].filter(Boolean).join(' · ')}</span>
        <Badge tone={q.verdict === 'correct' ? 'ok' : q.verdict === 'wrong' ? 'bad' : 'muted'}>
          {q.marks > 0 ? `+${q.marks}` : q.marks} marks
        </Badge>
        <span className="text-xs text-muted">{formatSeconds(q.seconds)}</span>
      </div>
      <QuestionBody q={q} />
      {q.options.length > 0 && (
        <ul className="space-y-1.5 text-sm">
          {OPTION_LETTERS.map((l, i) => (
            <li
              key={l}
              className={cx(
                'rounded-lg border px-3 py-2',
                right.includes(l)
                  ? 'border-ok bg-ok-50'
                  : q.given === l
                    ? 'border-bad bg-bad-50'
                    : 'border-line',
              )}
            >
              <b>({l})</b> {q.options[i]}
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm">
        Your answer: <b className="num">{q.given ?? 'none'}</b> · Right answer:{' '}
        <b className="num text-ok-dark">
          {q.answer === BONUS ? 'full marks to everyone' : right.join(' or ')}
        </b>
      </p>
      {q.solution && (
        <div className="whitespace-pre-wrap rounded-lg bg-brand-50 p-4 text-sm">
          <b className="block text-brand">Solution</b>
          {q.solution}
        </div>
      )}
    </div>
  );
}
