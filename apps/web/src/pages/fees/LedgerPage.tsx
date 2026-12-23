import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { FEE_DIGITS, planLimitError, type Installment, formatINR, rupees } from '@kc/shared';
import { ApiError, api } from '../../api/client';
import { Page } from '../../components/AppShell';
import { Pager, usePaged } from '../../components/Paging';
import { DateInput } from '../../components/DateInput';
import {
  Badge,
  Button,
  Card,
  ErrorState,
  Input,
  ListSkeleton,
  StatCard,
  useToast,
} from '../../components/ui';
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
  const [editing, setEditing] = useState(false);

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

  const { student: s, installments } = ledger.data;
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
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatCard label="Total fee" value={formatINR(s.totalFee)} />
        <StatCard
          label="Paid"
          tone="ok"
          value={<span className="text-ok">{formatINR(s.paid)}</span>}
        />
        <StatCard
          label="Balance"
          tone={s.paid < s.totalFee ? 'bad' : 'ok'}
          value={formatINR(s.totalFee - s.paid)}
        />
      </div>
      {s.status === 'left' && (
        <p role="status" className="mb-4 rounded-lg bg-warn-50 px-3 py-2 text-sm text-warn">
          This student has left. What they still owe is not in the overdue lists, but you can still
          record a payment here.
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {editing ? (
          <PlanEditor
            studentId={s.id}
            paid={s.paid}
            installments={installments}
            onDone={() => setEditing(false)}
          />
        ) : (
          <Card>
            <div className="flex items-center justify-between border-b border-line p-4">
              <div>
                <div className="font-semibold">Installment plan</div>
                <div className="text-xs text-muted">{installments.length} installments</div>
              </div>
              <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
                <Pencil className="size-4" /> Edit plan
              </Button>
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
                    ) : i.paid > 0 ? (
                      <Badge tone="warn">{formatINR(i.paid)} paid</Badge>
                    ) : (
                      <Badge tone="warn">Upcoming</Badge>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>
        )}
        <StudentReceipts studentId={s.id} />
      </div>
      {paying && <RecordPaymentModal studentId={s.id} onClose={() => setPaying(false)} />}
    </Page>
  );
}

function StudentReceipts({ studentId }: { studentId: string }) {
  const [list, setPage] = usePaged(['receipts', 'student', studentId], (page) =>
    api.receipts.list({ studentId, page }),
  );
  return (
    <Card>
      <div className="border-b border-line p-4 font-semibold">Receipts</div>
      {list.isPending ? (
        <ListSkeleton rows={3} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.data.total === 0 ? (
        <p className="p-4 text-sm text-muted">No payments recorded yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {list.data.items.map((r) => (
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
      <Pager data={list.data} onPage={setPage} />
    </Card>
  );
}

type Row = { key: number; dueDate: string; amount: string; paidFull: boolean };

/** Design 06b: change due dates and amounts, add or remove installments, then save the plan. */
function PlanEditor({
  studentId,
  paid,
  installments,
  onDone,
}: {
  studentId: string;
  paid: number;
  installments: Installment[];
  onDone: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [rows, setRows] = useState<Row[]>(() =>
    installments.map((i) => ({
      key: i.no,
      dueDate: i.dueDate,
      amount: String(i.amount),
      paidFull: i.paid >= i.amount,
    })),
  );
  const [error, setError] = useState<string | null>(null);
  const amountOf = (r: Row) => {
    const v = rupees.safeParse(r.amount);
    return v.success ? v.data : 0;
  };
  const total = rows.reduce((s, r) => s + amountOf(r), 0);
  const oldTotal = installments.reduce((s, i) => s + i.amount, 0);
  const rowError = (r: Row) =>
    !r.dueDate ? 'Pick a date' : !amountOf(r) ? 'Enter whole rupees' : null;
  const problem =
    rows.length === 0
      ? 'Keep at least one installment'
      : rows.some(rowError)
        ? 'Fix the highlighted rows'
        : total < paid
          ? `The plan totals less than the ${formatINR(paid)} already paid`
          : planLimitError(
              rows.map(amountOf),
              installments.map((i) => i.amount),
            );

  const set = (key: number, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const add = () => {
    const last = rows.at(-1)?.dueDate ?? new Date().toLocaleDateString('en-CA');
    const d = new Date(last + 'T00:00:00');
    d.setMonth(d.getMonth() + 1);
    setRows((rs) => [
      ...rs,
      {
        key: Math.max(0, ...rs.map((r) => r.key)) + 1,
        dueDate: d.toLocaleDateString('en-CA'),
        amount: '',
        paidFull: false,
      },
    ]);
  };

  const m = useMutation({
    mutationFn: () =>
      api.fees.updatePlan(studentId, {
        installments: rows.map((r) => ({ dueDate: r.dueDate, amount: amountOf(r) })),
      }),
    onSuccess: (ledger) => {
      // Totals and dues change everywhere (ledger, fees, dashboard), so refresh it all.
      qc.invalidateQueries();
      toast('Installment plan saved', { sub: `Total fee ${formatINR(ledger.student.totalFee)}` });
      onDone();
    },
    onError: (e) =>
      setError(
        e instanceof ApiError
          ? (Object.values(e.fieldErrors ?? {})[0] ?? e.message)
          : 'Could not save. Try again.',
      ),
  });

  return (
    <Card>
      <div className="flex items-center justify-between border-b border-line p-4">
        <div>
          <div className="font-semibold">Edit installment plan</div>
          <div className="text-xs text-muted">
            Payments already made are re-applied to the earliest installments
          </div>
        </div>
        <Button
          size="sm"
          variant="ghost"
          className="shrink-0"
          onClick={add}
          disabled={rows.length >= 24}
        >
          <Plus className="size-4" /> Add installment
        </Button>
      </div>
      <ul className="divide-y divide-line">
        {rows.map((r, n) => {
          const err = rowError(r);
          return (
            <li
              key={r.key}
              className="flex flex-wrap items-center gap-2 p-3 text-sm sm:flex-nowrap"
            >
              <span className="num w-7 font-semibold text-muted">#{n + 1}</span>
              <div className="min-w-36 flex-1 sm:w-44 sm:flex-none">
                <DateInput
                  aria-label={`Installment ${n + 1} due date`}
                  value={r.dueDate}
                  invalid={!r.dueDate}
                  onChange={(v) => set(r.key, { dueDate: v })}
                />
              </div>
              <div className="relative order-last ml-9 w-full sm:order-none sm:ml-0 sm:w-auto sm:flex-1">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted">₹</span>
                <Input
                  money={FEE_DIGITS}
                  aria-label={`Installment ${n + 1} amount`}
                  value={r.amount}
                  invalid={!!err && !!r.dueDate}
                  onChange={(e) => set(r.key, { amount: e.target.value })}
                  className="num pl-7"
                />
              </div>
              <button
                type="button"
                aria-label={`Remove installment ${n + 1}`}
                title={r.paidFull ? 'Already paid' : 'Remove'}
                disabled={r.paidFull || rows.length === 1}
                onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                className="rounded-lg p-2 text-muted hover:bg-bad-50 hover:text-bad disabled:opacity-30 disabled:hover:bg-transparent"
              >
                <Trash2 className="size-4" />
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center gap-3 border-t border-line bg-canvas p-3 text-sm">
        <span className="flex-1">
          Total <span className="num font-semibold">{formatINR(total)}</span>
          <span className="text-muted"> · paid so far {formatINR(paid)}</span>
          {total !== oldTotal && !problem && (
            <span role="status" className="block text-xs font-semibold text-warn">
              This changes the total fee from {formatINR(oldTotal)} to {formatINR(total)}
            </span>
          )}
          {(error || problem) && (
            <span role="alert" className="block text-xs text-bad">
              {error ?? problem}
            </span>
          )}
        </span>
        <Button variant="secondary" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button
          size="sm"
          loading={m.isPending}
          disabled={!!problem}
          onClick={() => {
            setError(null);
            m.mutate();
          }}
        >
          Save plan
        </Button>
      </div>
    </Card>
  );
}
