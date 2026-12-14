import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { formatINR } from '@kc/shared';
import { api } from '../../api/client';
import { Page } from '../../components/AppShell';
import { Badge, Button, Card, ErrorState, ListSkeleton, StatCard } from '../../components/ui';
import { RecordPaymentModal } from './RecordPaymentModal';

const fmtDate = (d: string) =>
  new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

export function LedgerPage() {
  const { studentId } = useParams({ from: '/app/fees/$studentId' });
  const ledger = useQuery({
    queryKey: ['ledger', studentId],
    queryFn: () => api.fees.ledger(studentId),
  });
  const [paying, setPaying] = useState(false);

  if (ledger.isPending)
    return (
      <Page title="Student ledger" back="/fees">
        <Card>
          <ListSkeleton />
        </Card>
      </Page>
    );
  if (ledger.isError)
    return (
      <Page title="Student ledger" back="/fees">
        <Card>
          <ErrorState error={ledger.error} onRetry={() => ledger.refetch()} />
        </Card>
      </Page>
    );

  const { student: s, installments, receipts } = ledger.data;
  const today = new Date().toLocaleDateString('en-CA');
  return (
    <Page
      title={s.name}
      subtitle={
        <span className="num">
          Fee ledger · {s.rollNo} · {s.batchName}
        </span>
      }
      back="/fees"
      actions={
        <Button variant="accent" disabled={s.paid >= s.totalFee} onClick={() => setPaying(true)}>
          <Plus className="size-4" /> Record payment
        </Button>
      }
    >
      <div className="mb-5 grid grid-cols-3 gap-3">
        <StatCard label="Total fee" value={formatINR(s.totalFee)} />
        <StatCard
          label="Paid"
          tone="ok"
          value={<span className="text-ok">{formatINR(s.paid)}</span>}
        />
        <StatCard label="Balance" tone="bad" value={formatINR(s.totalFee - s.paid)} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <div className="border-b border-line p-4">
            <div className="font-semibold">Installment plan</div>
            <div className="text-xs text-muted">{installments.length} installments</div>
          </div>
          <ul className="divide-y divide-line">
            {installments.map((i) => {
              const status =
                i.paid >= i.amount ? 'paid' : i.dueDate < today ? 'overdue' : 'upcoming';
              return (
                <li key={i.no} className="flex items-center gap-3 p-4 text-sm">
                  <span className="num font-semibold text-muted">#{i.no}</span>
                  <span className="flex-1">due {fmtDate(i.dueDate)}</span>
                  <span className="num">{formatINR(i.amount)}</span>
                  {status === 'paid' ? (
                    <Badge tone="ok">Paid</Badge>
                  ) : status === 'overdue' ? (
                    <Badge tone="bad" dot>
                      Overdue
                    </Badge>
                  ) : (
                    <Badge tone="warn">Upcoming</Badge>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
        <Card>
          <div className="border-b border-line p-4 font-semibold">Receipts</div>
          {receipts.length === 0 ? (
            <p className="p-4 text-sm text-muted">No payments recorded yet.</p>
          ) : (
            <ul className="divide-y divide-line">
              {receipts.map((r) => (
                <li key={r.no}>
                  <Link
                    to="/receipts/$receiptNo"
                    params={{ receiptNo: r.no }}
                    className="flex items-center gap-3 p-4 text-sm hover:bg-canvas"
                  >
                    <span className="num font-semibold text-brand">{r.no}</span>
                    <span className="flex-1 text-muted">
                      {fmtDate(r.date)} · {r.mode}
                    </span>
                    {r.voided && <Badge tone="bad">VOID</Badge>}
                    <span className="num">{formatINR(r.amount)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      {paying && <RecordPaymentModal studentId={s.id} onClose={() => setPaying(false)} />}
    </Page>
  );
}
