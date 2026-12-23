import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { CheckSquare, ClipboardPaste, Plus, Search, Square, Users } from 'lucide-react';
import { type StudentForOwner, formatINR, hasFeeFields } from '@kc/shared';
import { api } from '../../api/client';
import { Page } from '../../components/AppShell';
import {
  Avatar,
  Badge,
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorState,
  Input,
  ListSkeleton,
} from '../../components/ui';

type Filter = 'all' | 'overdue' | 'soon' | 'low' | 'left';

const feeBadge = (s: StudentForOwner) =>
  s.status === 'left' ? (
    s.paid < s.totalFee ? (
      <Badge tone="warn">Left · owes {formatINR(s.totalFee - s.paid)}</Badge>
    ) : (
      <Badge tone="muted">Left · fees paid</Badge>
    )
  ) : s.feeStatus === 'paid' ? (
    <Badge tone="ok">Paid</Badge>
  ) : s.feeStatus === 'overdue' ? (
    <Badge tone="bad">Overdue</Badge>
  ) : s.feeStatus === 'due-soon' ? (
    <Badge tone="warn">Due in 7 days</Badge>
  ) : (
    <Badge tone="brand">On track</Badge>
  );

export function StudentsPage() {
  const search = useSearch({ from: '/app/students' });
  const navigate = useNavigate({ from: '/students' });
  const [q, setQ] = useState(search.q ?? '');
  const [filter, setFilter] = useState<Filter>('all');
  const batches = useQuery({ queryKey: ['batches'], queryFn: api.batches.list });
  const students = useQuery({
    queryKey: ['students', search.batch, search.q, filter === 'left'],
    queryFn: () =>
      api.students.list({
        batchId: search.batch,
        q: search.q,
        status: filter === 'left' ? 'left' : undefined,
      }),
  });

  const all = (students.data ?? []).filter(hasFeeFields);
  // The other chips count active students, so they show no number while "Left" is open.
  const count = (n: number) => (filter === 'left' ? '' : ` · ${n}`);
  const rows = all.filter(
    (s) =>
      filter === 'all' ||
      filter === 'left' ||
      (filter === 'overdue' && s.feeStatus === 'overdue') ||
      (filter === 'soon' && s.feeStatus === 'due-soon') ||
      (filter === 'low' && s.attendancePct < 75),
  );
  const totalStudents = batches.data?.reduce((a, b) => a + b.studentCount, 0) ?? 0;
  const left = useQuery({
    queryKey: ['students', 'left-count'],
    queryFn: () => api.students.list({ status: 'left' }),
  });
  const isDayOne = batches.isSuccess && totalStudents === 0 && left.data?.length === 0;

  const actions = (
    <>
      <Link to="/students/import">
        <Button variant="secondary">
          <ClipboardPaste className="size-4" /> Bulk paste
        </Button>
      </Link>
      <Link to="/students/new">
        <Button variant="accent">
          <Plus className="size-4" /> Add student
        </Button>
      </Link>
    </>
  );

  if (isDayOne) return <DayOneEmpty batchCount={batches.data?.length ?? 0} />;

  return (
    <Page
      title="Students"
      subtitle={`${totalStudents} active · ${batches.data?.length ?? '–'} batches`}
      actions={actions}
    >
      <div className="mb-3 flex gap-2 overflow-x-auto pb-1">
        <Chip
          active={!search.batch}
          onClick={() => navigate({ search: (s) => ({ ...s, batch: undefined }) })}
        >
          All batches
        </Chip>
        {batches.data?.map((b) => (
          <Chip
            key={b.id}
            active={search.batch === b.id}
            onClick={() => navigate({ search: (s) => ({ ...s, batch: b.id }) })}
          >
            {b.name}
          </Chip>
        ))}
      </div>
      <form
        role="search"
        className="relative mb-3"
        onSubmit={(e) => {
          e.preventDefault();
          navigate({ search: (s) => ({ ...s, q: q.trim() || undefined }) });
        }}
      >
        <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          maxLength={50}
          placeholder="Search name, roll no or phone"
          className="pl-9"
        />
      </form>
      <div className="mb-4 flex gap-2 overflow-x-auto pb-1">
        <Chip active={filter === 'all'} onClick={() => setFilter('all')}>
          All
        </Chip>
        <Chip active={filter === 'overdue'} onClick={() => setFilter('overdue')}>
          Fees overdue{count(all.filter((s) => s.feeStatus === 'overdue').length)}
        </Chip>
        <Chip active={filter === 'soon'} onClick={() => setFilter('soon')}>
          Due 7 days{count(all.filter((s) => s.feeStatus === 'due-soon').length)}
        </Chip>
        <Chip active={filter === 'low'} onClick={() => setFilter('low')}>
          &lt; 75%{count(all.filter((s) => s.attendancePct < 75).length)}
        </Chip>
        <Chip active={filter === 'left'} onClick={() => setFilter('left')}>
          Left · {left.data?.length ?? 0}
        </Chip>
      </div>

      <Card>
        {students.isPending ? (
          <ListSkeleton />
        ) : students.isError ? (
          <ErrorState error={students.error} onRetry={() => students.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<Search className="size-7" />}
            title="No students match"
            body={
              search.q
                ? `Nothing found for "${search.q}". Check the spelling or search by roll number.`
                : 'Try another batch or filter.'
            }
            action={
              <Button
                variant="secondary"
                onClick={() => {
                  setQ('');
                  setFilter('all');
                  navigate({ search: {} });
                }}
              >
                Clear search and filters
              </Button>
            }
          />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((s) => (
              <li key={s.id}>
                <Link
                  to="/students/$studentId"
                  params={{ studentId: s.id }}
                  className="flex items-center gap-3 p-3 hover:bg-canvas"
                >
                  <Avatar name={s.name} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-semibold">{s.name}</span>
                    </div>
                    <div className="num text-xs text-muted">
                      {s.rollNo} ·{' '}
                      <span className={s.attendancePct < 75 ? 'text-bad' : ''}>
                        {s.attendancePct}% att.
                      </span>
                      <span className="hidden sm:inline"> · {s.batchName}</span>
                    </div>
                    <div className="mt-1.5 h-1 w-40 overflow-hidden rounded-full bg-subtle">
                      <div
                        className={
                          s.feeStatus === 'overdue'
                            ? 'h-full bg-bad'
                            : s.feeStatus === 'due-soon'
                              ? 'h-full bg-warn'
                              : 'h-full bg-ok'
                        }
                        style={{ width: `${(s.paid / s.totalFee) * 100}%` }}
                      />
                    </div>
                  </div>
                  <div className="text-right">
                    {feeBadge(s)}
                    <div className="num mt-1 text-xs text-muted">
                      {formatINR(s.paid)} / {formatINR(s.totalFee)}
                    </div>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </Page>
  );
}

/** Design M03d: first-day empty state with a getting-started checklist. */
function DayOneEmpty({ batchCount }: { batchCount: number }) {
  const steps = [
    { label: `Create batches (${batchCount} created)`, done: batchCount > 0, to: '/batches' },
    { label: 'Add students', done: false, to: '/students/new' },
    { label: 'Set fee plans', done: false, to: '/fees' },
    { label: 'Invite teachers', done: false, to: '/staff' },
  ];
  return (
    <Page title="Students" subtitle={`0 students · ${batchCount} batches`}>
      <Card>
        <EmptyState
          icon={<Users className="size-7" />}
          title="No students yet"
          body="Paste your list straight from Excel. Review and fix errors before saving."
          action={
            <>
              <Link to="/students/import">
                <Button variant="accent">
                  <ClipboardPaste className="size-4" /> Bulk paste from Excel
                </Button>
              </Link>
              <Link to="/students/new">
                <Button variant="secondary">
                  <Plus className="size-4" /> Add one student
                </Button>
              </Link>
            </>
          }
        />
        <div className="border-t border-line p-4">
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
            Getting started
          </div>
          {steps.map((s) => (
            <div key={s.label} className="flex items-center gap-2 py-1 text-sm">
              {s.done ? (
                <CheckSquare className="size-4 text-brand" />
              ) : (
                <Square className="size-4 text-line-2" />
              )}
              {s.to && !s.done ? (
                <Link to={s.to} className="font-semibold text-brand underline">
                  {s.label}
                </Link>
              ) : (
                <span className={s.done ? 'text-muted line-through' : ''}>{s.label}</span>
              )}
            </div>
          ))}
        </div>
      </Card>
    </Page>
  );
}
