import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { Award, BarChart3, CheckCircle2, EyeOff, MessageCircle, TriangleAlert } from 'lucide-react';
import { ApiError, api } from '../../api/client';
import { useSession } from '../../auth/useSession';
import { Page } from '../../components/AppShell';
import {
  Avatar,
  Badge,
  Button,
  Card,
  ErrorState,
  ListSkeleton,
  StatCard,
  cx,
  useToast,
} from '../../components/ui';

/** Design 08 / M08. Type marks; "AB" or blank-then-absent marks a student absent. */
export function MarksEntryPage() {
  const { testId } = useParams({ from: '/app/tests/$testId' });
  const isTeacher = useSession()?.role === 'teacher';
  const qc = useQueryClient();
  const toast = useToast();
  const test = useQuery({ queryKey: ['test', testId], queryFn: () => api.tests.get(testId) });
  const [values, setValues] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (test.data)
      setValues(
        Object.fromEntries(
          test.data.rows.map((r) => [
            r.studentId,
            r.absent ? 'AB' : r.marks === null ? '' : String(r.marks),
          ]),
        ),
      );
  }, [test.data]);

  const max = test.data?.maxMarks ?? 0;
  const cellError = (v: string) => {
    if (v === '' || v.toUpperCase() === 'AB') return null;
    if (!/^\d+(\.\d)?$/.test(v)) return 'Numbers only';
    if (Number(v) > max) return `Max ${max}`;
    return null;
  };

  const stats = useMemo(() => {
    const rows = (test.data?.rows ?? []).map((r) => {
      const v = values[r.studentId] ?? '';
      const n = v === '' || v.toUpperCase() === 'AB' || cellError(v) ? null : Number(v);
      return { ...r, v, n };
    });
    const scored = rows.filter((r) => r.n !== null) as ((typeof rows)[number] & { n: number })[];
    const sorted = [...scored].sort((a, b) => b.n - a.n);
    const rank = new Map(
      sorted.map((r) => [r.studentId, sorted.findIndex((x) => x.n === r.n) + 1]),
    );
    const avg = scored.length ? scored.reduce((a, r) => a + r.n, 0) / scored.length : 0;
    const hi = sorted[0];
    const lo = sorted.at(-1);
    return {
      rows,
      rank,
      avg,
      hi,
      lo,
      entered: scored.length,
      absent: rows.filter((r) => r.v.toUpperCase() === 'AB').length,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values, test.data]);

  const hasErrors = stats.rows.some((r) => cellError(r.v));
  const save = useMutation({
    mutationFn: () =>
      api.tests.saveMarks(
        testId,
        Object.fromEntries(stats.rows.filter((r) => r.v !== '').map((r) => [r.studentId, r.n])),
        // Emptied boxes that had something saved: remove it.
        stats.rows
          .filter((r) => r.v === '' && (r.marks !== null || r.absent))
          .map((r) => r.studentId),
      ),
    onSuccess: (saved) => {
      setSaveError(null);
      qc.setQueryData(['test', testId], saved);
      qc.invalidateQueries({ queryKey: ['tests'] });
      toast('Marks saved');
    },
    onError: (e) =>
      setSaveError(e instanceof ApiError ? e.message : 'Could not save marks. Try again.'),
  });

  if (test.isPending)
    return (
      <Page title="Test" back="/tests">
        <Card>
          <ListSkeleton rows={8} />
        </Card>
      </Page>
    );
  if (test.isError)
    return (
      <Page title="Test" back="/tests">
        <Card>
          <ErrorState error={test.error} onRetry={() => test.refetch()} />
        </Card>
      </Page>
    );

  const t = test.data;
  const pct = (n: number) => Math.round((n / t.maxMarks) * 100);
  const shareText = () => {
    const lines = [...stats.rows]
      .filter((r) => r.n !== null)
      .sort((a, b) => (b.n ?? 0) - (a.n ?? 0))
      .map((r) => `${stats.rank.get(r.studentId)}. ${r.name} – ${r.n}/${t.maxMarks}`);
    return `${t.name} (${t.subject})\nClass average ${stats.avg.toFixed(1)} / ${t.maxMarks}\n\n${lines.join('\n')}\n\nKshirsagar Classes`;
  };

  return (
    <Page
      title={t.name}
      subtitle={`${t.subject} · out of ${t.maxMarks} · ${new Date(t.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`}
      back="/tests"
      actions={
        <>
          <Button
            variant="secondary"
            disabled={hasErrors}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            Save draft
          </Button>
          <Button
            variant="whatsapp"
            disabled={hasErrors || stats.entered === 0}
            onClick={() => {
              save.mutate();
              window.open(
                `https://wa.me/?text=${encodeURIComponent(shareText())}`,
                '_blank',
                'noopener',
              );
            }}
          >
            <MessageCircle className="size-4" /> Share result to parents group
          </Button>
        </>
      }
    >
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Class average"
          icon={<BarChart3 className="size-4" />}
          value={`${stats.avg.toFixed(1)} / ${t.maxMarks}`}
          sub={`${pct(stats.avg)}%`}
        />
        <StatCard
          label="Highest"
          tone="ok"
          icon={<Award className="size-4" />}
          value={stats.hi ? `${stats.hi.n} / ${t.maxMarks}` : '–'}
          sub={stats.hi?.name}
        />
        <StatCard
          label="Lowest"
          tone="bad"
          icon={<TriangleAlert className="size-4" />}
          value={stats.lo ? `${stats.lo.n} / ${t.maxMarks}` : '–'}
          sub={`${stats.rows.filter((r) => r.n !== null && pct(r.n) < 40).length} students below 40%`}
        />
        <StatCard
          label="Marks entered"
          tone="warn"
          icon={<CheckCircle2 className="size-4" />}
          value={`${stats.entered} / ${t.rows.length}`}
          sub={`${stats.absent} absent for test`}
        />
      </div>
      <div className="mb-2 text-xs text-muted">
        Marks grid · Tab moves to the next student · type AB for absent · empty a box to remove its
        mark
      </div>
      <Card>
        <ul className="divide-y divide-line">
          {stats.rows.map((r) => {
            const err = cellError(r.v);
            const p = r.n !== null ? pct(r.n) : null;
            return (
              <li key={r.studentId} className="flex items-center gap-3 p-3">
                <span
                  className={cx(
                    'grid size-6 place-items-center rounded-full text-xs font-semibold',
                    (stats.rank.get(r.studentId) ?? 99) <= 3
                      ? 'bg-warn-50 text-warn'
                      : 'text-muted',
                  )}
                >
                  {stats.rank.get(r.studentId) ?? '–'}
                </span>
                <span className="num hidden w-24 text-xs text-muted md:block">{r.rollNo}</span>
                <Avatar name={r.name} />
                <span className="min-w-0 flex-1 truncate font-medium">{r.name}</span>
                <div className="w-20">
                  <input
                    aria-label={`Marks for ${r.name}`}
                    aria-invalid={!!err || undefined}
                    inputMode="decimal"
                    value={r.v}
                    placeholder="–"
                    onChange={(e) => {
                      // Marks such as 41.5, or AB. Any other key is ignored.
                      const v = e.target.value.trim();
                      if (/^(ab?|\d{0,4}(\.\d?)?)$/i.test(v))
                        setValues((s) => ({ ...s, [r.studentId]: v }));
                    }}
                    className={cx(
                      'num h-10 w-full rounded-lg border px-2 text-center outline-none focus:ring-2',
                      err
                        ? 'border-bad focus:ring-bad-50'
                        : 'border-line-2 focus:border-brand focus:ring-brand-100',
                    )}
                  />
                  {err && <div className="mt-0.5 text-center text-[10px] text-bad">{err}</div>}
                </div>
                <span className="num hidden w-12 text-right text-sm sm:block">
                  {p !== null ? `${p}%` : ''}
                </span>
                <div className="hidden w-32 md:block">
                  {r.v.toUpperCase() === 'AB' ? (
                    <span className="text-xs text-muted">Not counted in average</span>
                  ) : p !== null ? (
                    <div className="h-1.5 overflow-hidden rounded-full bg-subtle">
                      <div
                        className={p < 50 ? 'h-full bg-bad' : 'h-full bg-ok'}
                        style={{ width: `${p}%` }}
                      />
                    </div>
                  ) : null}
                </div>
                <span className="hidden w-20 lg:block">
                  {stats.rank.get(r.studentId) === 1 && <Badge tone="warn">Topper</Badge>}
                  {p !== null && p < 50 && <Badge tone="bad">Below 50%</Badge>}
                </span>
              </li>
            );
          })}
        </ul>
      </Card>
      {saveError && (
        <div role="alert" className="mt-3 rounded-lg bg-bad-50 px-3 py-2 text-sm text-bad">
          {saveError}
        </div>
      )}
      {hasErrors && (
        <p className="mt-3 text-sm text-bad">Fix the highlighted marks before saving.</p>
      )}
      {isTeacher && (
        <div className="mt-4 flex items-center gap-2 rounded-lg bg-brand-50 px-3 py-2 text-xs text-brand">
          <EyeOff className="size-4" /> Teacher view: parent phone numbers and fee details are
          hidden. Sharing goes through the class parents group.
        </div>
      )}
    </Page>
  );
}
