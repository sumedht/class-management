import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { AlertTriangle, CalendarCheck, MessageCircle, Users, Wallet } from 'lucide-react';
import { REMINDERS_ENABLED, formatINR } from '@kc/shared';
import { api } from '../api/client';
import { Page } from '../components/AppShell';
import { Pager, usePaged } from '../components/Paging';
import {
  Avatar,
  Card,
  EmptyState,
  ErrorState,
  ListSkeleton,
  Segmented,
  Skeleton,
  StatCard,
} from '../components/ui';

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};
const today = new Date().toLocaleDateString('en-IN', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});

export function DashboardPage() {
  const q = useQuery({ queryKey: ['dashboard'], queryFn: api.dashboard });
  const [tab, setTab] = useState<'overdue' | 'attendance'>('overdue');

  return (
    <Page title={greeting()} subtitle={`${today} · 2026–27`}>
      {q.isPending ? (
        <DashboardSkeleton />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <div className="grid gap-5 lg:grid-cols-3">
          <div className="grid grid-cols-2 gap-3 lg:col-span-3 lg:grid-cols-4">
            <StatCard
              label="Attendance · 30 days"
              value={`${q.data.attendancePct}%`}
              icon={<CalendarCheck className="size-4" />}
              tone="ok"
            />
            <StatCard
              label="Active students"
              value={q.data.activeStudents}
              icon={<Users className="size-4" />}
            />
            <StatCard
              label="Collected · this month"
              value={formatINR(q.data.collectedMonth)}
              icon={<Wallet className="size-4" />}
              tone="ok"
            />
            <StatCard
              label="Overdue fees"
              value={formatINR(q.data.overdueTotal)}
              icon={<AlertTriangle className="size-4" />}
              tone="bad"
            />
          </div>

          <Card className="p-4 lg:col-span-1">
            <div className="font-semibold">Fee collection</div>
            <div className="text-xs text-muted">Last 6 months · ₹ lakh</div>
            <FeeChart data={q.data.feeChart} />
          </Card>

          <div className="lg:col-span-2">
            <h2 className="mb-2 font-display text-lg font-bold">Needs attention</h2>
            <Segmented
              value={tab}
              onChange={setTab}
              items={[
                { value: 'overdue', label: `Overdue · ${q.data.overdueCount}` },
                { value: 'attendance', label: `Attendance < 75% · ${q.data.lowAttendanceCount}` },
              ]}
            />
            {tab === 'overdue' ? <OverdueList /> : <LowAttendanceList />}
          </div>
        </div>
      )}
      <BuiltBy />
    </Page>
  );
}

function BuiltBy() {
  return (
    <footer className="mt-12 flex items-center justify-center gap-4 pb-2 text-sm text-muted">
      <span aria-hidden className="h-px w-10 bg-linear-to-r from-transparent to-line-2 sm:w-24" />
      <span>
        Built with{' '}
        <span role="img" aria-label="love" className="text-[10px] text-bad">
          ❤
        </span>{' '}
        by{' '}
        <span className="bg-linear-to-r from-brand to-accent bg-clip-text font-display text-base font-bold text-transparent">
          Sumedh
        </span>
      </span>
      <span aria-hidden className="h-px w-10 bg-linear-to-l from-transparent to-line-2 sm:w-24" />
    </footer>
  );
}

function OverdueList() {
  const [list, setPage] = usePaged(['fees', 'dues', 'overdue', 'dashboard'], (page) =>
    api.fees.dues('overdue', { page }),
  );
  return (
    <Card className="mt-3 divide-y divide-line">
      {list.isPending ? (
        <ListSkeleton rows={4} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.data.total === 0 ? (
        <EmptyState title="No overdue fees" body="Every installment due so far has been paid." />
      ) : (
        list.data.items.map((d) => (
          <div key={d.studentId + d.installment} className="flex items-center gap-3 p-3">
            <Avatar name={d.studentName} tone="accent" />
            <Link
              to="/fees/$studentId"
              params={{ studentId: d.studentId }}
              className="min-w-0 flex-1"
            >
              <div className="truncate font-semibold">{d.studentName}</div>
              <div className="text-xs text-muted">
                {d.batchName} · {d.installment}
              </div>
            </Link>
            <div className="text-right">
              <div className="num font-semibold text-bad">{formatINR(d.amount)}</div>
              <div className="text-xs text-bad">{d.daysOverdue}d overdue</div>
            </div>
            {REMINDERS_ENABLED && (
              <Link
                to="/whatsapp"
                search={{ kind: 'fees', ids: d.studentId }}
                aria-label={`Remind ${d.studentName}'s parent on WhatsApp`}
                className="grid size-10 place-items-center rounded-lg bg-wa text-wa-ink"
              >
                <MessageCircle className="size-5" />
              </Link>
            )}
          </div>
        ))
      )}
      <Pager data={list.data} onPage={setPage} className="border-t-0" />
    </Card>
  );
}

function LowAttendanceList() {
  const [list, setPage] = usePaged(['students', 'low', 'dashboard'], (page) =>
    api.students.list({ filter: 'low', page }),
  );
  return (
    <Card className="mt-3 divide-y divide-line">
      {list.isPending ? (
        <ListSkeleton rows={4} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.data.total === 0 ? (
        <EmptyState title="Everyone is above 75%" />
      ) : (
        list.data.items.map((s) => (
          <div key={s.id} className="flex items-center gap-3 p-3">
            <Avatar name={s.name} />
            <Link to="/students/$studentId" params={{ studentId: s.id }} className="min-w-0 flex-1">
              <div className="truncate font-semibold">{s.name}</div>
              <div className="text-xs text-muted">{s.batchName}</div>
            </Link>
            <div className="num font-semibold text-bad">{s.attendancePct}%</div>
            {REMINDERS_ENABLED && (
              <Link
                to="/whatsapp"
                search={{ kind: 'attendance', ids: s.id }}
                aria-label={`Message ${s.name}'s parent`}
                className="grid size-10 place-items-center rounded-lg bg-wa text-wa-ink"
              >
                <MessageCircle className="size-5" />
              </Link>
            )}
          </div>
        ))
      )}
      <Pager data={list.data} onPage={setPage} className="border-t-0" />
    </Card>
  );
}

function FeeChart({ data }: { data: { month: string; lakh: number; current?: boolean }[] }) {
  const max = Math.max(...data.map((d) => d.lakh), 1);
  return (
    <div
      className="mt-4 flex h-40 items-end gap-3"
      role="img"
      aria-label="Fee collection for the last 6 months"
    >
      {data.map((d) => (
        <div key={d.month} className="flex flex-1 flex-col items-center gap-1">
          <div
            title={`₹${d.lakh} lakh`}
            className={
              d.current ? 'w-full rounded-t-md bg-brand-100' : 'w-full rounded-t-md bg-brand'
            }
            style={{ height: `${(d.lakh / max) * 120}px` }}
          />
          <div className="text-xs font-semibold text-ink-2">{d.month}</div>
        </div>
      ))}
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading dashboard">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-24" />
        ))}
      </div>
      <Skeleton className="h-52" />
      <Skeleton className="h-16" />
    </div>
  );
}
