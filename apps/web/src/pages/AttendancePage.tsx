import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { Check, Download, MessageCircle } from 'lucide-react';
import { REMINDERS_ENABLED, type AttendanceMark } from '@kc/shared';
import { ApiError, api } from '../api/client';
import { useSession } from '../auth/useSession';
import { exportReport } from '../lib/exportReport';
import { Page } from '../components/AppShell';
import { DateInput } from '../components/DateInput';
import {
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Input,
  ListSkeleton,
  Select,
  Tabs,
  cx,
  useToast,
} from '../components/ui';

const todayIso = () => new Date().toLocaleDateString('en-CA');
const shiftIso = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
};

const markColors: Record<AttendanceMark, string> = {
  P: 'bg-ok text-white',
  A: 'bg-bad text-white',
  L: 'bg-warn text-white',
};

export function AttendancePage() {
  const { tab } = useSearch({ from: '/app/attendance' });
  const navigate = useNavigate({ from: '/attendance' });
  const batches = useQuery({ queryKey: ['batches'], queryFn: api.batches.list });
  const [batchId, setBatchId] = useState('');
  useEffect(() => {
    if (!batchId && batches.data?.[0]) setBatchId(batches.data[0].id);
  }, [batches.data, batchId]);
  const batch = batches.data?.find((b) => b.id === batchId);

  return (
    <Page
      title={tab === 'monthly' ? 'Monthly attendance' : 'Mark attendance'}
      subtitle={batch ? `${batch.name} · ${batch.studentCount} students` : undefined}
    >
      <Tabs
        value={tab ?? 'mark'}
        onChange={(v) => navigate({ search: { tab: v === 'monthly' ? 'monthly' : undefined } })}
        items={[
          { value: 'mark', label: 'Mark today' },
          { value: 'monthly', label: 'Monthly report' },
        ]}
      />
      {batches.isError ? (
        <Card className="mt-4">
          <ErrorState error={batches.error} onRetry={() => batches.refetch()} />
        </Card>
      ) : batches.data?.length === 0 ? (
        <Card className="mt-4">
          <EmptyState title="No batches yet" body="Batches you can mark will appear here." />
        </Card>
      ) : tab === 'monthly' ? (
        <MonthlyReport batchId={batchId} setBatchId={setBatchId} batches={batches.data ?? []} />
      ) : (
        <MarkToday
          batchId={batchId}
          setBatchId={setBatchId}
          batches={batches.data ?? []}
          batchName={batch?.name ?? ''}
        />
      )}
    </Page>
  );
}

type BatchProps = {
  batchId: string;
  setBatchId: (v: string) => void;
  batches: { id: string; name: string }[];
};

function BatchSelect({ batchId, setBatchId, batches }: BatchProps) {
  return (
    <Field label="Batch" htmlFor="batch">
      <Select id="batch" value={batchId} onChange={(e) => setBatchId(e.target.value)}>
        {batches.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </Select>
    </Field>
  );
}

function MarkToday(props: BatchProps & { batchName: string }) {
  const { batchId, batchName } = props;
  const user = useSession();
  const isOwner = user?.role === 'owner';
  const toast = useToast();
  const navigate = useNavigate();
  const [date, setDate] = useState(todayIso());
  const [marks, setMarks] = useState<Record<string, AttendanceMark>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const minDate = isOwner ? undefined : shiftIso(-2);

  const list = useQuery({
    queryKey: ['attendance', batchId, date],
    queryFn: () => api.attendance.get(batchId, date),
    enabled: !!batchId,
  });
  useEffect(() => {
    if (list.data) setMarks(Object.fromEntries(list.data.map((r) => [r.student.id, r.mark])));
  }, [list.data]);

  const counts = useMemo(() => {
    const v = Object.values(marks);
    return {
      P: v.filter((m) => m === 'P').length,
      A: v.filter((m) => m === 'A').length,
      L: v.filter((m) => m === 'L').length,
    };
  }, [marks]);

  const save = useMutation({
    mutationFn: (notify: boolean) =>
      api.attendance.save(batchId, date, marks).then((r) => ({ ...r, notify })),
    onSuccess: (r) => {
      setSaveError(null);
      toast('Attendance saved ✓', {
        sub: `${batchName} · ${r.present} present, ${r.absent} absent, ${r.late} late`,
      });
      if (r.notify && r.absentIds.length)
        navigate({ to: '/whatsapp', search: { kind: 'absent', ids: r.absentIds.join(',') } });
    },
    onError: (e) =>
      setSaveError(
        e instanceof ApiError ? e.message : 'Could not save. Your marks are kept; try again.',
      ),
  });

  const dateError =
    date > todayIso()
      ? 'Attendance cannot be marked for a future date.'
      : minDate && date < minDate
        ? 'Teachers can edit only up to 2 days back.'
        : null;

  return (
    <div className="mt-4">
      <div className="mb-4 grid grid-cols-2 items-end gap-3 md:flex">
        <div className="md:w-56">
          <BatchSelect {...props} />
        </div>
        <div className="md:w-48">
          <Field label="Date" htmlFor="date" error={dateError ?? undefined}>
            <DateInput
              id="date"
              value={date}
              max={todayIso()}
              min={minDate}
              invalid={!!dateError}
              onChange={setDate}
            />
          </Field>
        </div>
        <div className="col-span-2 flex gap-2 md:mb-2">
          <Badge tone="ok" dot>
            {counts.P} Present
          </Badge>
          <Badge tone="bad" dot>
            {counts.A} Absent
          </Badge>
          <Badge tone="warn" dot>
            {counts.L} Late
          </Badge>
        </div>
        <div className="col-span-2 md:ml-auto">
          <Button
            className="w-full"
            onClick={() =>
              setMarks((m) => Object.fromEntries(Object.keys(m).map((k) => [k, 'P' as const])))
            }
          >
            <Check className="size-4" /> Mark all present
          </Button>
        </div>
      </div>

      <Card>
        {list.isPending ? (
          <ListSkeleton rows={8} />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : list.data.length === 0 ? (
          <EmptyState
            title="No students in this batch"
            body={isOwner ? 'Add students to this batch first.' : 'Ask the owner to add students.'}
          />
        ) : (
          <ul className="divide-y divide-line">
            {list.data.map((r) => (
              <li key={r.student.id} className="flex items-center gap-3 p-3">
                <span className="num hidden w-24 text-xs text-muted md:block">
                  {r.student.rollNo}
                </span>
                <Avatar name={r.student.name} />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{r.student.name}</div>
                  <div className="num text-xs text-muted md:hidden">{r.student.rollNo}</div>
                </div>
                <div className="hidden gap-0.5 lg:flex" aria-label="Last 7 classes">
                  {r.last7.map((m, i) => (
                    <span
                      key={i}
                      className={cx(
                        'grid size-5 place-items-center rounded text-[10px] font-bold',
                        markColors[m],
                      )}
                    >
                      {m}
                    </span>
                  ))}
                </div>
                <div className="flex gap-1" role="radiogroup" aria-label={`Mark ${r.student.name}`}>
                  {(['P', 'A', 'L'] as const).map((m) => (
                    <button
                      key={m}
                      role="radio"
                      aria-checked={marks[r.student.id] === m}
                      onClick={() => setMarks((s) => ({ ...s, [r.student.id]: m }))}
                      className={cx(
                        'size-10 rounded-lg border text-sm font-bold transition',
                        marks[r.student.id] === m
                          ? markColors[m] + ' border-transparent'
                          : 'border-line-2 bg-white text-muted',
                      )}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {list.data && list.data.length > 0 && (
        <div className="sticky bottom-16 z-20 mt-4 rounded-xl border border-line bg-white p-3 shadow-lg md:bottom-4">
          {saveError && (
            <div role="alert" className="mb-2 rounded-lg bg-bad-50 px-3 py-2 text-sm text-bad">
              {saveError}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex-1 text-sm">
              <div className="font-semibold">
                {Object.keys(marks).length} of {list.data.length} marked
              </div>
              {REMINDERS_ENABLED && isOwner && counts.A > 0 && (
                <div className="text-xs text-muted">
                  {counts.A} absent · their parents get a WhatsApp alert next
                </div>
              )}
            </div>
            <Button
              variant={REMINDERS_ENABLED ? 'secondary' : 'accent'}
              disabled={!!dateError}
              loading={save.isPending && save.variables === false}
              onClick={() => save.mutate(false)}
            >
              {REMINDERS_ENABLED && isOwner ? 'Save only' : 'Save attendance'}
            </Button>
            {REMINDERS_ENABLED && isOwner && (
              <Button
                variant="accent"
                disabled={!!dateError}
                loading={save.isPending && save.variables === true}
                onClick={() => save.mutate(true)}
              >
                <MessageCircle className="size-4" /> Save & notify {counts.A || ''} parents
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function MonthlyReport(props: BatchProps) {
  const { batchId } = props;
  const isOwner = useSession()?.role === 'owner';
  const toast = useToast();
  const report = useQuery({
    queryKey: ['attendance-monthly', batchId],
    queryFn: () => api.attendance.monthly(batchId),
    enabled: !!batchId,
  });
  const rows = report.data ?? [];
  const avg = rows.length ? rows.reduce((a, r) => a + r.pct, 0) / rows.length : 0;
  const below = rows.filter((r) => r.pct < 75);
  const perfect = rows.filter((r) => r.pct === 100).length;
  const month = new Date().toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

  return (
    <div className="mt-4">
      <div className="mb-4 grid grid-cols-2 items-end gap-3 md:grid-cols-5">
        <BatchSelect {...props} />
        <Field label="Month">
          <Input value={month} readOnly />
        </Field>
        <Card className="px-3 py-2">
          <div className="text-xs text-muted">Batch average</div>
          <div className="num font-semibold">{avg.toFixed(1)}%</div>
        </Card>
        <Card className="px-3 py-2">
          <div className="text-xs text-muted">Below 75%</div>
          <div className="num font-semibold text-bad">{below.length} students</div>
        </Card>
        <Card className="hidden px-3 py-2 md:block">
          <div className="text-xs text-muted">Perfect attendance</div>
          <div className="num font-semibold">{perfect} students</div>
        </Card>
      </div>
      {isOwner && (
        <div className="mb-3 flex gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              exportReport('attendance', 'Excel', { batchId })
                .then(({ file }) =>
                  toast(`Saved ${file.name}`, { sub: 'In your Downloads folder' }),
                )
                .catch(() => toast('Could not make the file. Try again.', { tone: 'bad' }))
            }
          >
            <Download className="size-4" /> Export to Excel
          </Button>
          {REMINDERS_ENABLED && below.length > 0 && (
            <Link
              to="/whatsapp"
              search={{ kind: 'attendance', ids: below.map((r) => r.student.id).join(',') }}
            >
              <Button variant="whatsapp" size="sm">
                <MessageCircle className="size-4" /> Remind all &lt; 75%
              </Button>
            </Link>
          )}
        </div>
      )}
      <Card>
        {report.isPending ? (
          <ListSkeleton />
        ) : report.isError ? (
          <ErrorState error={report.error} onRetry={() => report.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState title="No classes recorded this month" />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li
                key={r.student.id}
                className={cx('flex items-center gap-3 p-3', r.pct < 75 && 'bg-bad-50/50')}
              >
                <span className="num hidden w-24 text-xs text-muted md:block">
                  {r.student.rollNo}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{r.student.name}</div>
                  <div className="num text-xs text-muted">
                    {r.present} of {r.held} classes
                  </div>
                </div>
                <div className="hidden h-1.5 w-40 overflow-hidden rounded-full bg-subtle sm:block">
                  <div
                    className={r.pct < 75 ? 'h-full bg-bad' : 'h-full bg-ok'}
                    style={{ width: `${r.pct}%` }}
                  />
                </div>
                <span className={cx('num w-12 text-right font-semibold', r.pct < 75 && 'text-bad')}>
                  {r.pct}%
                </span>
                <span className="hidden w-24 md:block">
                  {r.pct < 75 ? (
                    <Badge tone="bad" dot>
                      Below 75%
                    </Badge>
                  ) : (
                    <Badge tone="ok">OK</Badge>
                  )}
                </span>
                {REMINDERS_ENABLED && isOwner && r.pct < 75 && (
                  <Link
                    to="/whatsapp"
                    search={{ kind: 'attendance', ids: r.student.id }}
                    aria-label={`Remind ${r.student.name}'s parent`}
                  >
                    <Button variant="whatsapp" size="sm">
                      <MessageCircle className="size-4" />
                      <span className="hidden md:inline">Remind parent</span>
                    </Button>
                  </Link>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
