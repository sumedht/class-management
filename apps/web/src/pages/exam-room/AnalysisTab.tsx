import { useCallback, useEffect, useState } from 'react';
import { Clock, Download, FileDown, LayoutGrid, Lightbulb, Loader2 } from 'lucide-react';
import { type ExamRoomState, type RoomHome, type RoomResult, formatSeconds } from '@kc/shared';
import { ApiError } from '../../api/client';
import { examRoom } from '../../api/examRoom';
import { Button, Modal, Skeleton, cx } from '../../components/ui';
import { attemptStats, perMinute } from '../../lib/examStats';
import { downloadExamReport } from '../../lib/files';
import { Label, Panel, Title } from './Shell';
import { BackTo, Solutions, verdictLook } from './Solutions';

type View = 'overview' | 'solutions' | 'attempt' | 'score';

export function AnalysisTab({
  student,
  home,
  examId,
  onPick,
}: {
  student: ExamRoomState['student'];
  home: RoomHome;
  examId: string | null;
  onPick: (id: string) => void;
}) {
  const ready = home.tests.filter((t) => t.marks !== null);
  const id = (ready.find((t) => t.id === examId) ?? ready[0])?.id;
  const [r, setR] = useState<RoomResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>('overview');
  const [first, setFirst] = useState<string>();
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reportError, setReportError] = useState(false);

  const load = useCallback(() => {
    if (!id) return () => {};
    let live = true;
    setR(null);
    setError(null);
    setView('overview');
    examRoom.result(id).then(
      (x) => live && setR(x),
      (e: unknown) =>
        live && setError(e instanceof ApiError ? e.message : 'Could not load your result.'),
    );
    return () => {
      live = false;
    };
  }, [id]);
  useEffect(load, [load]);

  if (!id)
    return (
      <>
        <Title>Test analysis</Title>
        <Panel className="text-center text-sm text-muted">
          No results yet. Your teacher shows them after everyone has written the test.
        </Panel>
      </>
    );
  if (error)
    return (
      <Panel className="space-y-3 text-center text-sm">
        <p>{error}</p>
        <Button onClick={load}>Try again</Button>
      </Panel>
    );
  if (!r) return <Skeleton className="h-96" />;

  const st = attemptStats(r);
  const toOverview = () => {
    setView('overview');
    // Bookmarks may have changed in the solutions.
    void examRoom.result(id).then(setR, () => {});
  };
  if (view === 'solutions')
    return (
      <Solutions
        title={`${r.exam.name}: solutions`}
        questions={r.questions}
        start={first}
        back="Analysis"
        onBack={toOverview}
      />
    );
  if (view === 'attempt')
    return (
      <>
        <BackTo onClick={() => setView('overview')}>Analysis</BackTo>
        <Title
          sub={`In time means within ${formatSeconds(st.ideal)}, the average time for one question.`}
        >
          How you attempted the test
        </Title>
        <Panel>
          <dl className="divide-y divide-line">
            {st.rows.map(([label, n]) => (
              <div key={label} className="flex justify-between py-3">
                <dt>{label}</dt>
                <dd className="num font-bold">{n}</dd>
              </div>
            ))}
          </dl>
        </Panel>
      </>
    );
  if (view === 'score')
    return (
      <>
        <BackTo onClick={() => setView('overview')}>Analysis</BackTo>
        <Title sub={`Rank ${r.rank} of ${r.of}. Class average ${r.average}.`}>Score & time</Title>
        <Panel className="overflow-x-auto">
          <table className="w-full min-w-150 text-right text-sm">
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
                  <td className="py-3 text-left font-sans font-semibold">{s.subject}</td>
                  <td>
                    {s.marks} / {s.maxMarks}
                  </td>
                  <td className="text-ok">{s.correct}</td>
                  <td className="text-bad">{s.wrong}</td>
                  <td className="text-muted">{s.skipped}</td>
                  <td>{formatSeconds(s.seconds)}</td>
                  <td>{perMinute(s)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
        <Panel>
          <h2 className="mb-2 font-display font-bold">Top 10 in this test</h2>
          <ol className="divide-y divide-line text-sm">
            {r.leaders.map((l, i) => (
              <li key={i} className="flex gap-4 py-2.5">
                <span className="num w-6 font-bold text-brand">{l.rank}</span>
                <span className="flex-1 truncate">{l.name}</span>
                <span className="num font-bold">{l.marks}</span>
              </li>
            ))}
          </ol>
        </Panel>
      </>
    );

  const openQuestion = (qid?: string) => {
    setFirst(qid);
    setView('solutions');
  };
  const n = `${r.correct} right · ${r.wrong} wrong · ${r.skipped} not attempted`;
  return (
    <>
      <Title sub="Choose a test to see its full report">Test analysis</Title>
      <Panel className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <Label className="text-muted">Selected test</Label>
          <h2 className="mt-1.5 truncate font-display text-xl font-bold">{r.exam.name}</h2>
          <p className="text-sm text-muted">
            {r.exam.kind === 'full' ? 'Full length' : 'Chapter test'} · {r.questions.length}{' '}
            questions · {r.exam.durationMin} min
          </p>
        </div>
        <Button
          variant="secondary"
          className="h-12 rounded-xl px-5"
          disabled={ready.length < 2}
          onClick={() => setPicking(true)}
        >
          Change test
        </Button>
      </Panel>
      <div className="grid gap-6 lg:grid-cols-[4fr_3fr]">
        <Panel>
          <h2 className="font-display font-bold">Overview</h2>
          <dl className="mt-4 grid grid-cols-2 gap-5 sm:grid-cols-3">
            {(
              [
                ['Score', `${r.marks} / ${r.maxMarks}`],
                ['Accuracy', `${st.accuracy}%`],
                ['Rank', `${r.rank} of ${r.of}`],
                ['Time taken', formatSeconds(st.seconds)],
                ['Questions', r.questions.length],
                ['Class average', r.average],
              ] as const
            ).map(([label, v]) => (
              <div key={label} className="flex flex-col-reverse">
                <dt className="mt-1 text-xs font-bold uppercase tracking-wide text-muted">
                  {label}
                </dt>
                <dd className="num whitespace-nowrap text-2xl font-bold">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-6 rounded-xl bg-brand-50 px-5 py-4 text-sm text-brand">{st.advice}</p>
        </Panel>
        <Panel>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-display font-bold">Question palette</h2>
            <span className="text-xs text-muted">{n}</span>
          </div>
          <div className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(2.5rem,1fr))] gap-2">
            {r.questions.map((q) => (
              <button
                key={q.id}
                aria-label={`Question ${q.no}`}
                onClick={() => openQuestion(q.id)}
                className={cx(
                  'num h-10 rounded-lg text-xs font-bold hover:brightness-125',
                  verdictLook[q.verdict],
                )}
              >
                {q.no}
              </button>
            ))}
          </div>
        </Panel>
      </div>
      <section className="space-y-4">
        <h2 className="font-display text-lg font-bold">Detailed analysis</h2>
        <div className="grid gap-4 lg:grid-cols-3">
          {(
            [
              ['Question-wise solutions', n, LayoutGrid, 'bg-ok-50 text-ok', () => openQuestion()],
              [
                'How you attempted the test',
                'How well you attempted, and your speed',
                Lightbulb,
                'bg-warn-50 text-warn',
                () => setView('attempt'),
              ],
              [
                'Score & time',
                'Subject-wise score and time',
                Clock,
                'bg-brand-50 text-brand',
                () => setView('score'),
              ],
            ] as const
          ).map(([title, sub, Icon, tone, onClick]) => (
            <button
              key={title}
              onClick={onClick}
              className="flex items-center gap-4 rounded-2xl border border-line bg-white p-5 text-left hover:border-line-2"
            >
              <span className={cx('grid size-12 shrink-0 place-items-center rounded-xl', tone)}>
                <Icon className="size-5" />
              </span>
              <span>
                <b className="block font-display">{title}</b>
                <span className="text-xs text-muted">{sub}</span>
              </span>
            </button>
          ))}
        </div>
      </section>
      <section className="space-y-3">
        <h2 className="font-display text-lg font-bold">Mentor report</h2>
        <p className="text-sm text-muted">
          The full report as a PDF. Share it with your parents, or read it without internet.
        </p>
        <button
          disabled={saving}
          onClick={async () => {
            setSaving(true);
            setReportError(false);
            await downloadExamReport(r, student).catch(() => setReportError(true));
            setSaving(false);
          }}
          className="flex w-full items-center gap-4 rounded-2xl border border-line bg-white p-5 text-left hover:border-line-2"
        >
          <span className="grid size-13 shrink-0 place-items-center rounded-xl bg-bad-50 text-bad">
            <FileDown className="size-6" />
          </span>
          <span className="min-w-0 flex-1">
            <b className="block font-display">Download analysis report</b>
            <span className="text-sm text-muted">{r.exam.name} · PDF</span>
          </span>
          {saving ? (
            <Loader2 className="size-6 animate-spin text-brand" />
          ) : (
            <Download className="size-6 text-brand" />
          )}
        </button>
        {reportError && (
          <p role="alert" className="text-sm text-bad">
            The PDF could not be made. Check the internet and try again.
          </p>
        )}
      </section>
      <Modal open={picking} onClose={() => setPicking(false)} title="Change test">
        <ul className="space-y-2">
          {ready.map((t) => (
            <li key={t.id}>
              <button
                onClick={() => {
                  setPicking(false);
                  onPick(t.id);
                }}
                className={cx(
                  'flex w-full justify-between gap-3 rounded-xl border px-4 py-3 text-left text-sm',
                  t.id === id ? 'border-brand-200 bg-brand-50' : 'border-line hover:bg-subtle',
                )}
              >
                <b className="truncate">{t.name}</b>
                <span className="num shrink-0 text-muted">
                  {t.marks} / {t.maxMarks}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Modal>
    </>
  );
}
