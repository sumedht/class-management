import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Plus, TrendingUp, Users, Wallet } from 'lucide-react';
import {
  TEXT_MAX,
  EXPENSE_DIGITS,
  EXPENSE_CATEGORIES,
  type Expense,
  type ExpenseFilter,
  type ExpenseInput,
  PAYMENT_MODES,
  type PaymentMode,
  expenseSchema,
  formatINR,
} from '@kc/shared';
import { ApiError, api } from '../api/client';
import { Page } from '../components/AppShell';
import { Pager, usePaged } from '../components/Paging';
import { DateInput } from '../components/DateInput';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Input,
  ListSkeleton,
  Modal,
  Segmented,
  Select,
  StatCard,
  applyFieldErrors,
  useToast,
} from '../components/ui';

export function FinancePage() {
  const q = useQuery({ queryKey: ['finance', 'month'], queryFn: api.finance.month });
  const [filter, setFilter] = useState<'all' | ExpenseFilter>('all');
  const [entries, setPage] = usePaged(['finance', 'entries', filter], (page) =>
    api.finance.entries({ filter: filter === 'all' ? undefined : filter, page }),
  );
  const [adding, setAdding] = useState(false);
  const [paying, setPaying] = useState<Expense | null>(null);
  const month = new Date().toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

  return (
    <Page
      title="Salary & expenses"
      subtitle="Fees collected minus everything you spend = what you actually keep"
      actions={
        <>
          <div className="w-44">
            <Input readOnly value={month} aria-label="Month" />
          </div>
          <Button variant="accent" onClick={() => setAdding(true)}>
            <Plus className="size-4" /> Add expense
          </Button>
        </>
      }
    >
      {q.isPending ? (
        <Card>
          <ListSkeleton />
        </Card>
      ) : q.isError ? (
        <Card>
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        </Card>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard
              label="Fees collected"
              tone="ok"
              icon={<Wallet className="size-4" />}
              value={formatINR(q.data.collected)}
            />
            <StatCard
              label="Salaries"
              icon={<Users className="size-4" />}
              value={formatINR(q.data.salaries)}
              sub={
                q.data.unpaid > 0 ? (
                  <span className="text-warn">{formatINR(q.data.unpaid)} still to pay</span>
                ) : (
                  'All paid'
                )
              }
            />
            <StatCard
              label="Other expenses"
              tone="warn"
              icon={<FileText className="size-4" />}
              value={formatINR(q.data.other)}
              sub="Rent, ads, printing…"
            />
            <StatCard
              label="Net profit"
              tone={q.data.profit >= 0 ? 'ok' : 'bad'}
              icon={<TrendingUp className="size-4" />}
              value={
                <span className={q.data.profit >= 0 ? 'text-ok' : 'text-bad'}>
                  {formatINR(q.data.profit)}
                </span>
              }
              sub={
                q.data.collected
                  ? `${Math.round((q.data.profit / q.data.collected) * 100)}% margin`
                  : undefined
              }
            />
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_1.6fr]">
            <Card className="p-4">
              <div className="font-semibold">Where the money went</div>
              <div className="mb-3 text-xs text-muted">
                Salaries + expenses · {formatINR(q.data.salaries + q.data.other)}
              </div>
              {q.data.byCategory.map((c) => (
                <div key={c.category} className="py-2">
                  <div className="flex justify-between text-sm">
                    <span>{c.category}</span>
                    <span className="num">{formatINR(c.amount)}</span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-subtle">
                    <div
                      className={
                        c.category === 'Salary' ? 'h-full bg-brand' : 'h-full bg-accent-light'
                      }
                      style={{
                        width: `${(c.amount / (q.data.byCategory[0]?.amount || 1)) * 100}%`,
                      }}
                    />
                  </div>
                </div>
              ))}
            </Card>
            <Card>
              <div className="flex items-center justify-between border-b border-line p-4">
                <span className="font-semibold">Entries</span>
                <Segmented
                  className="w-64"
                  value={filter}
                  onChange={setFilter}
                  items={[
                    { value: 'all', label: 'All' },
                    { value: 'salary', label: 'Salary' },
                    { value: 'expense', label: 'Expense' },
                  ]}
                />
              </div>
              {entries.isPending ? (
                <ListSkeleton />
              ) : entries.isError ? (
                <ErrorState error={entries.error} onRetry={() => entries.refetch()} />
              ) : entries.data.total === 0 ? (
                <EmptyState title="No entries this month" />
              ) : (
                <ul className="divide-y divide-line">
                  {entries.data.items.map((e) => (
                    <li key={e.id} className="flex items-center gap-3 p-3 text-sm">
                      <span className="num w-14 text-xs text-muted">
                        {e.paid && e.date
                          ? new Date(e.date).toLocaleDateString('en-IN', {
                              day: 'numeric',
                              month: 'short',
                            })
                          : '–'}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate">{e.description}</div>
                        <div className="text-xs text-muted">
                          {e.category} · {e.paid ? e.mode : '—'}
                        </div>
                      </div>
                      <span className="num">{formatINR(e.amount)}</span>
                      {e.paid ? (
                        <Badge tone="ok">Paid</Badge>
                      ) : (
                        <>
                          <Badge tone="warn">Unpaid</Badge>
                          <Button size="sm" variant="secondary" onClick={() => setPaying(e)}>
                            Mark paid
                          </Button>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <Pager data={entries.data} onPage={setPage} />
            </Card>
          </div>
        </>
      )}
      {adding && <AddExpenseModal onAdded={() => setPage(1)} onClose={() => setAdding(false)} />}
      {paying && <MarkPaidModal entry={paying} onClose={() => setPaying(null)} />}
    </Page>
  );
}

function AddExpenseModal({ onAdded, onClose }: { onAdded: () => void; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    control,
    setError,
    watch,
    setValue,
    formState: { errors },
  } = useForm<ExpenseInput>({
    resolver: zodResolver(expenseSchema),
    defaultValues: {
      description: '',
      category: 'Misc',
      amount: '',
      date: new Date().toLocaleDateString('en-CA'),
      mode: 'UPI',
      paid: true,
    },
  });
  const unpaid = watch('paid') === false;
  const m = useMutation({
    mutationFn: api.finance.addExpense,
    onSuccess: (e) => {
      qc.invalidateQueries({ queryKey: ['finance'] });
      toast(e.paid ? 'Expense added' : 'Added as unpaid', {
        sub: e.paid ? undefined : 'Mark it paid from the list when you pay',
      });
      onAdded();
      onClose();
    },
    onError: (e) => setFormError(applyFieldErrors(e, setError as never)),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title="Add expense"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="accent"
            className="flex-1"
            loading={m.isPending}
            onClick={handleSubmit((v) => m.mutate(v))}
          >
            {unpaid ? 'Save as unpaid' : 'Save expense'}
          </Button>
        </>
      }
    >
      <form noValidate className="grid grid-cols-2 gap-3" onSubmit={(e) => e.preventDefault()}>
        <div className="col-span-2">
          <Field label="Description *" htmlFor="description" error={errors.description?.message}>
            <Input
              id="description"
              limit={TEXT_MAX.description}
              placeholder="Electricity bill"
              invalid={!!errors.description}
              {...register('description')}
            />
          </Field>
        </div>
        <Field label="Category" htmlFor="category">
          <Select id="category" {...register('category')}>
            {EXPENSE_CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
        <Field label="Amount (₹) *" htmlFor="amount" error={errors.amount?.message}>
          <Input
            id="amount"
            money={EXPENSE_DIGITS}
            className="num"
            invalid={!!errors.amount}
            {...register('amount')}
          />
        </Field>
        <label className="col-span-2 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-brand"
            checked={unpaid}
            onChange={(e) => setValue('paid', !e.target.checked)}
          />
          Not paid yet (for example a salary due at month end)
        </label>
        <Field
          label={unpaid ? 'Entry date *' : 'Date *'}
          htmlFor="date"
          error={errors.date?.message}
        >
          <Controller
            control={control}
            name="date"
            render={({ field }) => (
              <DateInput
                id="date"
                max={new Date().toLocaleDateString('en-CA')}
                invalid={!!errors.date}
                value={field.value}
                onChange={field.onChange}
              />
            )}
          />
        </Field>
        {!unpaid && (
          <Field label="Paid by" htmlFor="mode">
            <Select id="mode" {...register('mode')}>
              {PAYMENT_MODES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
          </Field>
        )}
        {formError && (
          <div role="alert" className="col-span-2 rounded-lg bg-bad-50 px-3 py-2 text-sm text-bad">
            {formError}
          </div>
        )}
      </form>
    </Modal>
  );
}

/** Pay a pending salary or bill: pick the day and how it was paid. */
function MarkPaidModal({ entry, onClose }: { entry: Expense; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const today = new Date().toLocaleDateString('en-CA');
  const [date, setDate] = useState(today);
  const [mode, setMode] = useState<PaymentMode>(entry.mode);
  const [err, setErr] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: () => api.finance.payExpense(entry.id, { date, mode }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['finance'] });
      toast('Marked paid', { sub: `${entry.description} · ${formatINR(entry.amount)}` });
      onClose();
    },
    onError: (e) =>
      setErr(
        e instanceof ApiError
          ? (Object.values(e.fieldErrors ?? {})[0] ?? e.message)
          : 'Could not save. Try again.',
      ),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title="Mark as paid"
      subtitle={`${entry.description} · ${formatINR(entry.amount)}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="accent"
            className="flex-1"
            loading={m.isPending}
            disabled={!date}
            onClick={() => m.mutate()}
          >
            Mark paid
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Paid on" htmlFor="paid-on">
          <DateInput id="paid-on" max={today} value={date} onChange={setDate} />
        </Field>
        <Field label="Paid by" htmlFor="paid-mode">
          <Select
            id="paid-mode"
            value={mode}
            onChange={(e) => setMode(e.target.value as PaymentMode)}
          >
            {PAYMENT_MODES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
      </div>
      {err && (
        <div role="alert" className="mt-3 rounded-lg bg-bad-50 px-3 py-2 text-sm text-bad">
          {err}
        </div>
      )}
    </Modal>
  );
}
