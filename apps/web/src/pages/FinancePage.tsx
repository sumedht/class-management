import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Plus, TrendingUp, Users, Wallet } from 'lucide-react';
import {
  EXPENSE_CATEGORIES,
  type ExpenseInput,
  PAYMENT_MODES,
  expenseSchema,
  formatINR,
} from '@kc/shared';
import { api } from '../api/client';
import { Page } from '../components/AppShell';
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
  const q = useQuery({ queryKey: ['finance'], queryFn: api.finance.month });
  const [filter, setFilter] = useState<'all' | 'salary' | 'expense'>('all');
  const [adding, setAdding] = useState(false);
  const month = new Date().toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

  return (
    <Page
      title="Salary & expenses"
      subtitle="Fees collected minus everything you spend = what you actually keep"
      actions={
        <>
          <Input readOnly value={month} className="w-40" aria-label="Month" />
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
              sub={`${Math.round((q.data.profit / q.data.collected) * 100)}% margin`}
            />
          </div>
          <div className="grid gap-4 lg:grid-cols-[1fr_1.6fr]">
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
              {(() => {
                const rows = q.data.entries.filter(
                  (e) => filter === 'all' || (filter === 'salary') === (e.category === 'Salary'),
                );
                if (rows.length === 0) return <EmptyState title="No entries this month" />;
                return (
                  <ul className="divide-y divide-line">
                    {rows.map((e) => (
                      <li key={e.id} className="flex items-center gap-3 p-3 text-sm">
                        <span className="num w-14 text-xs text-muted">
                          {e.date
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
                        <Badge tone={e.paid ? 'ok' : 'warn'}>{e.paid ? 'Paid' : 'Unpaid'}</Badge>
                      </li>
                    ))}
                  </ul>
                );
              })()}
            </Card>
          </div>
        </>
      )}
      {adding && <AddExpenseModal onClose={() => setAdding(false)} />}
    </Page>
  );
}

function AddExpenseModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<ExpenseInput>({
    resolver: zodResolver(expenseSchema),
    defaultValues: {
      description: '',
      category: 'Misc',
      amount: '' as unknown as number,
      date: new Date().toLocaleDateString('en-CA'),
      mode: 'UPI',
    },
  });
  const m = useMutation({
    mutationFn: api.finance.addExpense,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['finance'] });
      toast('Expense added');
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
            Save expense
          </Button>
        </>
      }
    >
      <form noValidate className="grid grid-cols-2 gap-3" onSubmit={(e) => e.preventDefault()}>
        <div className="col-span-2">
          <Field label="Description *" htmlFor="description" error={errors.description?.message}>
            <Input
              id="description"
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
            type="number"
            inputMode="numeric"
            className="num"
            invalid={!!errors.amount}
            {...register('amount')}
          />
        </Field>
        <Field label="Date *" htmlFor="date" error={errors.date?.message}>
          <Input
            id="date"
            type="date"
            max={new Date().toLocaleDateString('en-CA')}
            invalid={!!errors.date}
            {...register('date')}
          />
        </Field>
        <Field label="Paid by" htmlFor="mode">
          <Select id="mode" {...register('mode')}>
            {PAYMENT_MODES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
        {formError && (
          <div role="alert" className="col-span-2 rounded-lg bg-bad-50 px-3 py-2 text-sm text-bad">
            {formError}
          </div>
        )}
      </form>
    </Modal>
  );
}
