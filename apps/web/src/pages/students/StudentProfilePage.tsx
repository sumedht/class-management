import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { MessageCircle, Pencil, Phone, Wallet } from 'lucide-react';
import { REMINDERS_ENABLED, formatINR, hasFeeFields } from '@kc/shared';
import { api } from '../../api/client';
import { useSession } from '../../auth/useSession';
import { Page } from '../../components/AppShell';
import { Pager, usePaged } from '../../components/Paging';
import { Avatar, Badge, Button, Card, ErrorState, ListSkeleton } from '../../components/ui';

export function StudentProfilePage() {
  const { studentId } = useParams({ from: '/app/students/$studentId' });
  const user = useSession();
  const student = useQuery({
    queryKey: ['student', studentId],
    queryFn: () => api.students.get(studentId),
  });
  const [tests, setPage] = usePaged(['tests', 'student', studentId], (page) =>
    api.students.tests(studentId, page),
  );
  const back = user?.role === 'owner' ? '/students' : '/batches';

  if (student.isPending)
    return (
      <Page title="Student" back={back}>
        <Card>
          <ListSkeleton rows={4} />
        </Card>
      </Page>
    );
  if (student.isError)
    return (
      <Page title="Student" back={back}>
        <Card>
          <ErrorState error={student.error} onRetry={() => student.refetch()} />
        </Card>
      </Page>
    );

  const s = student.data;

  return (
    <Page
      title={s.name}
      subtitle={
        <span className="num">
          {s.rollNo} · {s.batchName}
        </span>
      }
      back={back}
      actions={
        hasFeeFields(s) && (
          <Link to="/students/$studentId/edit" params={{ studentId: s.id }}>
            <Button variant="secondary">
              <Pencil className="size-4" /> Edit student
            </Button>
          </Link>
        )
      }
    >
      {s.status === 'left' && (
        <p role="status" className="mb-4 rounded-lg bg-warn-50 px-3 py-2 text-sm text-warn">
          This student has left the classes.
        </p>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        <Card className="p-4">
          <div className="flex items-center gap-3">
            <Avatar name={s.name} />
            <div className="flex-1">
              <div className="font-semibold">Attendance</div>
              <div className="text-xs text-muted">Last 30 days</div>
            </div>
            <span
              className={`num text-xl font-semibold ${s.attendancePct < 75 ? 'text-bad' : 'text-ok'}`}
            >
              {s.attendancePct}%
            </span>
          </div>
          {s.attendancePct < 75 && (
            <div className="mt-3">
              <Badge tone="bad" dot>
                Below 75%
              </Badge>
            </div>
          )}
        </Card>

        {hasFeeFields(s) && (
          <Card className="p-4">
            <div className="flex items-center justify-between">
              <div className="font-semibold">Fees</div>
              <Link to="/fees/$studentId" params={{ studentId: s.id }}>
                <Button size="sm" variant="secondary">
                  <Wallet className="size-4" /> Open ledger
                </Button>
              </Link>
            </div>
            <div className="num mt-2 text-xl font-semibold">
              {formatINR(s.paid)}{' '}
              <span className="text-sm text-muted">of {formatINR(s.totalFee)}</span>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-subtle">
              <div className="h-full bg-ok" style={{ width: `${(s.paid / s.totalFee) * 100}%` }} />
            </div>
            <div className="mt-4 border-t border-line pt-3 text-sm">
              <div className="text-xs text-muted">Parent</div>
              <div className="flex items-center justify-between">
                <span>
                  {s.guardianName} · <span className="num">+91 {s.parentPhone}</span>
                </span>
                <span className="flex gap-2">
                  <a
                    href={`tel:+91${s.parentPhone}`}
                    aria-label="Call parent"
                    className="rounded-lg border border-line p-2 text-brand"
                  >
                    <Phone className="size-4" />
                  </a>
                  {REMINDERS_ENABLED && (
                    <Link
                      to="/whatsapp"
                      search={{ kind: 'fees', ids: s.id }}
                      aria-label="WhatsApp parent"
                      className="rounded-lg bg-wa p-2 text-wa-ink"
                    >
                      <MessageCircle className="size-4" />
                    </Link>
                  )}
                </span>
              </div>
              {!s.whatsappConsent && (
                <p className="mt-2 text-xs text-warn">
                  No WhatsApp consent recorded for this parent.
                </p>
              )}
            </div>
          </Card>
        )}

        <Card className="md:col-span-2">
          <div className="border-b border-line p-4 font-semibold">Test results</div>
          {tests.isPending ? (
            <ListSkeleton rows={3} />
          ) : tests.isError ? (
            <ErrorState error={tests.error} onRetry={() => tests.refetch()} />
          ) : tests.data.total === 0 ? (
            <p className="p-4 text-sm text-muted">No tests yet.</p>
          ) : (
            <ul className="divide-y divide-line">
              {tests.data.items.map((t) => (
                <li key={t.id} className="flex items-center justify-between p-4 text-sm">
                  <Link
                    to="/tests/$testId"
                    params={{ testId: t.id }}
                    className="font-medium hover:text-brand"
                  >
                    {t.name} <span className="text-muted">· {t.subject}</span>
                  </Link>
                  <span className="num font-semibold">
                    {t.marks !== null
                      ? `${t.marks} / ${t.maxMarks}`
                      : t.absent
                        ? 'Absent'
                        : 'Not entered'}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <Pager data={tests.data} onPage={setPage} />
        </Card>
      </div>
    </Page>
  );
}
