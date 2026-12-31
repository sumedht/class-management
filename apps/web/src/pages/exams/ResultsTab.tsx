import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Award, BarChart3, Download, Users } from 'lucide-react';
import type { ExamDetail, ExamResults, ReportFormat, ReportTable } from '@kc/shared';
import { api } from '../../api/client';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  ListSkeleton,
  StatCard,
  cx,
  useToast,
} from '../../components/ui';
import { downloadReport } from '../../lib/files';

function asReport(exam: ExamDetail, r: ExamResults): ReportTable {
  const subjects = r.rows[0]?.subjects.map((s) => s.subject) ?? [];
  const num = (key: string, label: string) => ({ key, label, type: 'number' as const });
  return {
    key: 'tests',
    title: exam.name,
    subtitle: `${exam.batchNames.join(', ')} · out of ${r.maxMarks}`,
    generatedAt: new Date().toISOString(),
    columns: [
      num('rank', 'Rank'),
      { key: 'rollNo', label: 'Roll no', type: 'text' },
      { key: 'name', label: 'Student', type: 'text' },
      { key: 'batch', label: 'Batch', type: 'text' },
      ...subjects.map((s, i) => num(`s${i}`, s)),
      num('marks', 'Total'),
      num('correct', 'Right'),
      num('wrong', 'Wrong'),
      num('skipped', 'Not answered'),
    ],
    rows: r.rows.map((x) => ({
      rank: x.rank,
      rollNo: x.rollNo,
      name: x.name,
      batch: x.batchName,
      ...Object.fromEntries(x.subjects.map((s, i) => [`s${i}`, s.marks])),
      marks: x.marks,
      correct: x.correct,
      wrong: x.wrong,
      skipped: x.skipped,
    })),
  };
}

export function ResultsTab({ exam }: { exam: ExamDetail }) {
  const toast = useToast();
  const [busy, setBusy] = useState<ReportFormat | null>(null);
  const res = useQuery({
    queryKey: ['exam-results', exam.id],
    queryFn: () => api.exams.results(exam.id),
    refetchInterval: exam.status === 'live' ? 20_000 : false,
    staleTime: 5_000,
  });
  if (res.isPending)
    return (
      <Card>
        <ListSkeleton />
      </Card>
    );
  if (res.isError)
    return (
      <Card>
        <ErrorState error={res.error} onRetry={() => res.refetch()} />
      </Card>
    );
  const { rows, maxMarks, pending, questions } = res.data;
  if (!rows.length)
    return (
      <Card>
        <EmptyState
          icon={<BarChart3 className="size-7" />}
          title="No results yet"
          body="Each student appears here as soon as they finish."
        />
      </Card>
    );
  const download = async (format: ReportFormat) => {
    setBusy(format);
    try {
      await downloadReport(asReport(exam, res.data), format);
    } catch {
      toast('Could not make the file. Please try again.', { tone: 'bad' });
    } finally {
      setBusy(null);
    }
  };
  const average = rows.reduce((a, r) => a + r.marks, 0) / rows.length;
  const hardest = [...questions]
    .sort((a, b) => a.correct - b.correct || b.wrong - a.wrong || a.no - b.no)
    .slice(0, 10);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <StatCard
          label="Average"
          icon={<BarChart3 className="size-4" />}
          value={`${average.toFixed(1)} / ${maxMarks}`}
        />
        <StatCard
          label="Highest"
          tone="ok"
          icon={<Award className="size-4" />}
          value={`${rows[0]!.marks} / ${maxMarks}`}
          sub={rows[0]!.name}
        />
        <StatCard
          label="Finished"
          tone="warn"
          icon={<Users className="size-4" />}
          value={`${rows.length} / ${rows.length + pending}`}
          sub="students"
        />
      </div>
      <div className="flex justify-end gap-2">
        {(['Excel', 'PDF'] as const).map((f) => (
          <Button
            key={f}
            size="sm"
            variant="secondary"
            loading={busy === f}
            onClick={() => download(f)}
          >
            <Download className="size-4" /> {f}
          </Button>
        ))}
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-line text-left text-xs text-muted">
            <tr>
              <th className="px-3 py-2.5">Rank</th>
              <th className="px-3 py-2.5">Student</th>
              {rows[0]!.subjects.map((s) => (
                <th key={s.subject} className="px-3 py-2.5 text-right">
                  {s.subject}
                </th>
              ))}
              <th className="px-3 py-2.5 text-right">Total</th>
              <th className="whitespace-nowrap px-3 py-2.5 text-right">Right / wrong / left</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((r) => (
              <tr key={r.candidateId}>
                <td className="num px-3 py-2 font-semibold">{r.rank}</td>
                <td className="px-3 py-2">
                  <div className="font-medium">{r.name}</div>
                  <div className="text-xs text-muted">
                    <span className="num">{r.rollNo}</span> · {r.batchName}
                  </div>
                </td>
                {r.subjects.map((s) => (
                  <td key={s.subject} className="num px-3 py-2 text-right">
                    {s.marks}
                  </td>
                ))}
                <td className="num px-3 py-2 text-right text-base font-bold">{r.marks}</td>
                <td className="num px-3 py-2 text-right text-xs">
                  <span className="text-ok">{r.correct}</span> /{' '}
                  <span className="text-bad">{r.wrong}</span> /{' '}
                  <span className="text-muted">{r.skipped}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card className="p-4">
        <h2 className="font-display font-bold">Hardest questions</h2>
        <p className="mb-3 text-xs text-muted">
          Fewest right answers first. If almost nobody got one right, check its answer key too.
        </p>
        <ul className="space-y-2 text-sm">
          {hardest.map((q) => (
            <li key={q.no} className="flex items-center gap-3">
              <span className="num w-10 font-semibold">Q{q.no}</span>
              <span className="w-28 truncate text-muted">{q.subject}</span>
              <span className="num w-20 text-xs">Ans {q.answer}</span>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-subtle">
                <div
                  className={cx('h-full', q.correct / rows.length < 0.4 ? 'bg-bad' : 'bg-ok')}
                  style={{ width: `${(q.correct / rows.length) * 100}%` }}
                />
              </div>
              <span className="num w-24 text-right text-xs">
                {q.correct} of {rows.length} right
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
