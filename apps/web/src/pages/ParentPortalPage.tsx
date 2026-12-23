import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { CalendarCheck, Clock, EyeOff, FileText, LogOut, Phone, Wallet } from 'lucide-react';
import { formatINR } from '@kc/shared';
import { api } from '../api/client';
import { useSession } from '../auth/useSession';
import { Badge, Card, ErrorState, Skeleton, cx } from '../components/ui';

const OFFICE_PHONE = '+910000000000'; // TODO: real office number from the owner

const markCls = {
  P: 'bg-ok-50 text-ok-dark',
  A: 'bg-bad-50 text-bad',
  L: 'bg-warn-50 text-warn',
} as const;

/** Design 11 / M11: read-only view for a parent. */
export function ParentPortalPage() {
  const user = useSession();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['parent'], queryFn: api.parent.overview });

  const logout = async () => {
    await api.auth.logout();
    qc.clear();
    navigate({ to: '/login' });
  };

  return (
    <div className="min-h-full">
      <header className="flex items-center gap-4 border-b border-line bg-white px-4 py-3 md:px-8">
        <img src="/logo.png" alt="Kshirsagar Classes" className="h-8" />
        <div className="flex-1" />
        <Badge tone="warn">Coming soon</Badge>
        <span className="hidden sm:inline">
          <Badge tone="muted">● Read-only</Badge>
        </span>
        <div className="hidden text-right text-sm sm:block">
          <div className="font-semibold">{user?.name}</div>
          <div className="text-xs text-muted">Parent</div>
        </div>
        <button
          onClick={logout}
          aria-label="Sign out"
          className="rounded-full p-2 text-muted hover:bg-subtle"
        >
          <LogOut className="size-4" />
        </button>
      </header>
      <main className="mx-auto max-w-5xl space-y-4 p-4 md:p-8">
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-warn/30 bg-warn-50 p-4 text-sm text-warn"
        >
          <Clock className="mt-0.5 size-5 shrink-0" />
          <div>
            <div className="font-semibold">Parent portal · coming soon</div>
            <div className="text-warn/90">
              This is a preview. Parent sign-in opens after the first release; until then the office
              shares updates on WhatsApp.
            </div>
          </div>
        </div>
        {q.isPending ? (
          <>
            <Skeleton className="h-28" />
            <div className="grid gap-3 md:grid-cols-3">
              <Skeleton className="h-28" />
              <Skeleton className="h-28" />
              <Skeleton className="h-28" />
            </div>
          </>
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : (
          (() => {
            const { student: s, history, installments, tests } = q.data;
            const present = history.filter((m) => m !== 'A').length;
            const pct = history.length ? Math.round((present / history.length) * 100) : 0;
            const next = installments.find((i) => i.paid < i.amount);
            const latest = tests[0];
            return (
              <>
                <div className="flex items-center gap-2 rounded-lg bg-subtle px-3 py-2 text-xs text-muted">
                  <EyeOff className="size-4" /> View only · contact the office to change anything
                </div>
                <div className="flex flex-wrap items-center gap-4 rounded-2xl bg-brand p-5 text-white">
                  <span className="grid size-14 place-items-center rounded-full bg-white/15 font-bold">
                    {s.name
                      .split(' ')
                      .map((p) => p[0])
                      .join('')}
                  </span>
                  <div className="flex-1">
                    <div className="font-display text-2xl font-bold">{s.name}</div>
                    <div className="num text-sm text-white/80">
                      {s.rollNo} · {s.batchName}
                    </div>
                  </div>
                  <a
                    href={`tel:${OFFICE_PHONE}`}
                    className="flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-brand"
                  >
                    <Phone className="size-4" /> Call the office
                  </a>
                </div>
                <div className="grid gap-3 md:grid-cols-3">
                  <Card className="p-4">
                    <div className="flex justify-between text-xs text-muted">
                      Attendance <CalendarCheck className="size-4" />
                    </div>
                    <div className={cx('num mt-1 text-2xl font-semibold', pct < 75 && 'text-bad')}>
                      {pct}%
                    </div>
                    <div className="text-xs text-muted">
                      {present} of {history.length} classes {pct < 75 && '· below 75%'}
                    </div>
                  </Card>
                  <Card className="p-4">
                    <div className="flex justify-between text-xs text-muted">
                      Fees <Wallet className="size-4" />
                    </div>
                    <div className="num mt-1 text-2xl font-semibold">
                      {next ? `${formatINR(next.amount - next.paid)} due` : 'Fully paid'}
                    </div>
                    {next && (
                      <div className="text-xs text-muted">
                        Next: #{next.no} on{' '}
                        {new Date(next.dueDate).toLocaleDateString('en-IN', {
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                        })}
                      </div>
                    )}
                  </Card>
                  <Card className="p-4">
                    <div className="flex justify-between text-xs text-muted">
                      Latest test <FileText className="size-4" />
                    </div>
                    <div className="num mt-1 text-2xl font-semibold">
                      {latest
                        ? latest.marks === null
                          ? latest.absent
                            ? 'Absent'
                            : '–'
                          : `${latest.marks} / ${latest.maxMarks}`
                        : '–'}
                    </div>
                    {latest && (
                      <div className="text-xs text-muted">
                        {latest.name} {latest.rank && `· rank ${latest.rank} of ${latest.of}`}
                      </div>
                    )}
                  </Card>
                </div>
                <div className="grid gap-4 md:grid-cols-2">
                  <Card className="p-4">
                    <div className="mb-3 font-semibold">Last {history.length} classes</div>
                    <div className="grid grid-cols-7 gap-2">
                      {history.map((m, i) => (
                        <span
                          key={i}
                          className={cx(
                            'grid h-10 place-items-center rounded-lg text-sm font-bold',
                            markCls[m],
                          )}
                        >
                          {m}
                        </span>
                      ))}
                    </div>
                    <p className="mt-3 text-xs text-muted">
                      Absent alerts were sent to you on WhatsApp each day.
                    </p>
                  </Card>
                  <Card className="p-4">
                    <div className="mb-3 font-semibold">Fee schedule</div>
                    {installments.map((i) => (
                      <div
                        key={i.no}
                        className="flex items-center justify-between border-b border-line py-2 text-sm last:border-0"
                      >
                        <span>
                          Installment #{i.no} · due{' '}
                          {new Date(i.dueDate).toLocaleDateString('en-IN', {
                            day: 'numeric',
                            month: 'short',
                          })}
                        </span>
                        <span className="flex items-center gap-2">
                          <span className="num">{formatINR(i.amount)}</span>
                          {i.paid >= i.amount ? (
                            <Badge tone="ok">Paid</Badge>
                          ) : i.dueDate < new Date().toLocaleDateString('en-CA') ? (
                            <Badge tone="bad">Overdue</Badge>
                          ) : (
                            <Badge tone="warn">Upcoming</Badge>
                          )}
                        </span>
                      </div>
                    ))}
                    <p className="mt-3 text-xs text-muted">
                      Pay at the office by cash, UPI, bank transfer or cheque.
                    </p>
                  </Card>
                </div>
                <Card>
                  <div className="border-b border-line p-4 font-semibold">Test results</div>
                  {tests.length === 0 ? (
                    <p className="p-4 text-sm text-muted">No tests yet.</p>
                  ) : (
                    <ul className="divide-y divide-line">
                      {tests.map((t) => (
                        <li key={t.id} className="flex items-center gap-3 p-4 text-sm">
                          <span className="flex-1">{t.name}</span>
                          <span className="hidden text-muted sm:block">{t.subject}</span>
                          <span className="num font-semibold">
                            {t.marks === null
                              ? t.absent
                                ? 'Absent'
                                : '–'
                              : `${t.marks} / ${t.maxMarks}`}
                          </span>
                          <span className="num w-16 text-right text-muted">
                            {t.rank ? `${t.rank} / ${t.of}` : ''}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </>
            );
          })()
        )}
      </main>
    </div>
  );
}
