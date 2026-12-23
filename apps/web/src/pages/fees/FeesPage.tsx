import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  AlertTriangle,
  CalendarClock,
  Download,
  IndianRupee,
  MessageCircle,
  Plus,
  Search,
  Wallet,
} from 'lucide-react';
import { REMINDERS_ENABLED, formatINR } from '@kc/shared';
import { api } from '../../api/client';
import { Page } from '../../components/AppShell';
import { Pager, usePaged } from '../../components/Paging';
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
  StatCard,
  Tabs,
  useToast,
} from '../../components/ui';
import { exportReport } from '../../lib/exportReport';
import { RecordPaymentModal } from './RecordPaymentModal';
import { StudentPicker } from './StudentPicker';

type Tab = 'overdue' | 'soon' | 'paid';

export function FeesPage() {
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('overdue');
  const [batchId, setBatchId] = useState<string>();
  const [q, setQ] = useState('');
  const [paying, setPaying] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const summary = useQuery({ queryKey: ['fees', 'summary'], queryFn: api.fees.summary });
  const batches = useQuery({ queryKey: ['batches'], queryFn: api.batches.list });
  const [dues, setPage] = usePaged(['fees', 'dues', tab, batchId, q], (page) =>
    api.fees.dues(tab, { batchId, q, page }),
  );
  const s = summary.data;

  return (
    <Page
      title="Fees & dues"
      subtitle={`Every unpaid installment across ${batches.data?.length ?? '–'} batches`}
      actions={
        <>
          <Button
            variant="secondary"
            onClick={() =>
              exportReport('dues', 'Excel', { range: 'fy', batchId })
                .then(({ file }) =>
                  toast(`Saved ${file.name}`, { sub: 'In your Downloads folder' }),
                )
                .catch(() => toast('Could not make the file. Try again.', { tone: 'bad' }))
            }
          >
            <Download className="size-4" /> Export
          </Button>
          <Button variant="accent" onClick={() => setPicking(true)}>
            <Plus className="size-4" /> Record payment
          </Button>
        </>
      }
    >
      {summary.isError ? (
        <ErrorState error={summary.error} onRetry={() => summary.refetch()} />
      ) : (
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard
            label="Overdue"
            tone="bad"
            icon={<AlertTriangle className="size-4" />}
            value={s ? formatINR(s.overdueTotal) : '…'}
            sub={s && `${s.overdueCount} installments · ${s.overdueStudents} students`}
          />
          <StatCard
            label="Due in next 7 days"
            tone="warn"
            icon={<CalendarClock className="size-4" />}
            value={s ? formatINR(s.dueSoonTotal) : '…'}
            sub={s && `${s.dueSoonCount} installments`}
          />
          <StatCard
            label="Collected · this month"
            tone="ok"
            icon={<Wallet className="size-4" />}
            value={s ? formatINR(s.collectedMonth) : '…'}
            sub={s && `${s.paymentsMonth} payments`}
          />
          <StatCard
            label="Total still to collect"
            icon={<IndianRupee className="size-4" />}
            value={s ? formatINR(s.outstanding) : '…'}
            sub={
              s && s.leftOwing > 0
                ? `plus ${formatINR(s.leftOwing)} from ${s.leftOwingStudents} who left`
                : undefined
            }
          />
        </div>
      )}

      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { value: 'overdue', label: 'Overdue installments', count: s?.overdueCount },
          { value: 'soon', label: 'Due in next 7 days', count: s?.dueSoonCount },
          { value: 'paid', label: 'Paid this month', count: s?.paymentsMonth },
        ]}
      />
      <div className="my-4 flex flex-col gap-3 md:flex-row md:items-center">
        <div className="relative md:w-72">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            maxLength={50}
            placeholder="Search student, roll no or phone"
            className="pl-9"
          />
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1">
          <Chip active={!batchId} onClick={() => setBatchId(undefined)}>
            All batches
          </Chip>
          {batches.data?.map((b) => (
            <Chip key={b.id} active={batchId === b.id} onClick={() => setBatchId(b.id)}>
              {b.name}
            </Chip>
          ))}
        </div>
      </div>

      <Card>
        {dues.isPending ? (
          <ListSkeleton />
        ) : dues.isError ? (
          <ErrorState error={dues.error} onRetry={() => dues.refetch()} />
        ) : dues.data.total === 0 ? (
          <EmptyState
            title={
              q
                ? 'No students match'
                : tab === 'overdue'
                  ? 'Nothing overdue'
                  : tab === 'soon'
                    ? 'Nothing due this week'
                    : 'No payments yet this month'
            }
            body={q ? `Nothing found for "${q}".` : undefined}
          />
        ) : (
          <ul className="divide-y divide-line">
            {dues.data.items.map((d, n) => (
              <li
                key={`${d.studentId}-${d.installment}-${d.dueDate}-${n}`}
                className="flex flex-wrap items-center gap-3 p-3"
              >
                <Avatar name={d.studentName} tone="accent" />
                <Link
                  to="/fees/$studentId"
                  params={{ studentId: d.studentId }}
                  className="min-w-40 flex-1"
                >
                  <div className="truncate font-semibold">{d.studentName}</div>
                  <div className="text-xs text-muted">
                    {d.batchName} · {d.installment} · {tab === 'paid' ? 'paid' : 'due'}{' '}
                    {new Date(d.dueDate).toLocaleDateString('en-IN', {
                      day: 'numeric',
                      month: 'short',
                    })}
                  </div>
                </Link>
                <div className="text-right">
                  <div className={`num font-semibold ${tab === 'overdue' ? 'text-bad' : ''}`}>
                    {formatINR(d.amount)}
                  </div>
                  {tab === 'overdue' && (
                    <Badge tone={d.daysOverdue > 7 ? 'bad' : 'warn'} dot>
                      {d.daysOverdue} days
                    </Badge>
                  )}
                  {tab === 'soon' && (
                    <Badge tone="warn">
                      {d.daysOverdue === 0 ? 'due today' : `in ${-d.daysOverdue} days`}
                    </Badge>
                  )}
                </div>
                {tab !== 'paid' && (
                  <div className="flex gap-2">
                    {REMINDERS_ENABLED && (
                      <Link to="/whatsapp" search={{ kind: 'fees', ids: d.studentId }}>
                        <Button variant="whatsapp" size="sm">
                          <MessageCircle className="size-4" /> Remind
                        </Button>
                      </Link>
                    )}
                    <Button variant="secondary" size="sm" onClick={() => setPaying(d.studentId)}>
                      <Plus className="size-4" /> Record
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <Pager data={dues.data} onPage={setPage} />
      </Card>
      {REMINDERS_ENABLED && tab === 'overdue' && (dues.data?.total ?? 0) > 0 && (
        <div className="mt-3 flex justify-end">
          <Link to="/whatsapp" search={{ kind: 'fees' }}>
            <Button variant="whatsapp">
              <MessageCircle className="size-4" /> Send reminders to all {dues.data?.total}
            </Button>
          </Link>
        </div>
      )}
      {paying && <RecordPaymentModal studentId={paying} onClose={() => setPaying(null)} />}
      {picking && (
        <StudentPicker
          onClose={() => setPicking(false)}
          onPick={(id) => {
            setPicking(false);
            setPaying(id);
          }}
        />
      )}
    </Page>
  );
}
