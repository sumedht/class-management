import { useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { FileText, IndianRupee } from 'lucide-react';
import {
  TEXT_MAX,
  FEE_DIGITS,
  PAYMENT_MODES,
  type PaymentInput,
  formatINR,
  paymentSchema,
  rupees,
} from '@kc/shared';
import { DateInput } from '../../components/DateInput';
import { api } from '../../api/client';
import {
  Button,
  Field,
  Input,
  ListSkeleton,
  Modal,
  applyFieldErrors,
  cx,
  useToast,
} from '../../components/ui';

/** Design 06b / M06b: record a payment; applies to the earliest unpaid installments. */
export function RecordPaymentModal({
  studentId,
  onClose,
}: {
  studentId: string;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const [formError, setFormError] = useState<string | null>(null);
  // One key per opened form, so a double tap or a retry records the payment only once.
  const [requestKey] = useState(
    () =>
      globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  const ledger = useQuery({
    queryKey: ['ledger', studentId],
    queryFn: () => api.fees.ledger(studentId),
  });

  const {
    register,
    handleSubmit,
    setValue,
    setError,
    control,
    formState: { errors },
  } = useForm<PaymentInput>({
    resolver: zodResolver(paymentSchema),
    defaultValues: {
      amount: '',
      mode: 'UPI',
      date: new Date().toLocaleDateString('en-CA'), // YYYY-MM-DD in local time
      reference: '',
    },
  });
  const mode = useWatch({ control, name: 'mode' });
  const typed = rupees.safeParse(useWatch({ control, name: 'amount' }));
  const amount = typed.success ? typed.data : 0;
  const date = useWatch({ control, name: 'date' });
  // Late entries are allowed, but a date months back is more often a slip.
  const oldDate = !!date && Date.now() - Date.parse(date) > 60 * 86_400_000;

  const save = useMutation({
    mutationFn: (v: PaymentInput) => api.fees.recordPayment(studentId, v, requestKey),
    onSuccess: (r) => {
      // A payment changes totals on almost every screen, so refresh them all.
      qc.invalidateQueries();
      toast('Payment recorded ✓', { sub: `Receipt ${r.no} created · ${formatINR(r.amount)}` });
      onClose();
      navigate({ to: '/receipts/$receiptNo', params: { receiptNo: r.no } });
    },
    onError: (e) => setFormError(applyFieldErrors(e, setError as never)),
  });

  // Preview how the amount will be applied to unpaid installments.
  let left = amount;
  const allocation = (ledger.data?.installments ?? [])
    .filter((i) => i.paid < i.amount)
    .map((i) => {
      const apply = Math.min(left, i.amount - i.paid);
      left -= apply;
      return { ...i, apply, due: i.amount - i.paid };
    });
  const balance = ledger.data ? ledger.data.student.totalFee - ledger.data.student.paid : 0;

  return (
    <Modal
      open
      onClose={onClose}
      title="Record payment"
      subtitle={
        ledger.data
          ? `${ledger.data.student.name} · ${ledger.data.student.rollNo} · balance ${formatINR(balance)}`
          : undefined
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="accent"
            className="flex-1"
            loading={save.isPending}
            disabled={!ledger.data || balance === 0}
            onClick={handleSubmit((v) => {
              setFormError(null);
              save.mutate(v);
            })}
          >
            <FileText className="size-4" /> Save & generate receipt
          </Button>
        </>
      }
    >
      {ledger.isPending ? (
        <ListSkeleton rows={3} />
      ) : balance === 0 ? (
        <p className="rounded-lg bg-ok-50 p-3 text-sm text-ok-dark">
          This student has paid the full fee. Nothing is due.
        </p>
      ) : (
        <form noValidate className="space-y-4" onSubmit={(e) => e.preventDefault()}>
          <Field label="Amount received" htmlFor="amount" error={errors.amount?.message}>
            <div className="relative">
              <IndianRupee className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
              <Input
                id="amount"
                money={FEE_DIGITS}
                autoComplete="off"
                autoFocus
                className="num pl-9"
                invalid={!!errors.amount}
                {...register('amount')}
              />
            </div>
          </Field>
          <Field label="Payment mode">
            <div className="flex flex-wrap gap-2">
              {PAYMENT_MODES.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    // A cheque number is digits only, so nothing typed for another mode is kept.
                    if ((m === 'Cheque') !== (mode === 'Cheque')) setValue('reference', '');
                    setValue('mode', m, { shouldValidate: !!errors.reference });
                  }}
                  className={cx(
                    'h-9 rounded-full border px-4 text-sm',
                    mode === m ? 'border-brand bg-brand text-white' : 'border-line-2',
                  )}
                >
                  {m}
                </button>
              ))}
            </div>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Payment date" htmlFor="date" error={errors.date?.message}>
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
            <Field
              label={
                mode === 'Cheque'
                  ? 'Cheque number'
                  : mode === 'Cash'
                    ? 'Note (optional)'
                    : `${mode} reference${mode === 'UPI' ? ' (optional)' : ''}`
              }
              htmlFor="reference"
              error={errors.reference?.message}
            >
              <Input
                id="reference"
                key={mode === 'Cheque' ? 'cheque' : 'reference'}
                {...(mode === 'Cheque' ? { digits: 6 } : { limit: TEXT_MAX.reference })}
                className="num"
                invalid={!!errors.reference}
                {...register('reference')}
              />
            </Field>
          </div>
          {oldDate && (
            <p role="status" className="rounded-lg bg-warn-50 px-3 py-2 text-xs text-warn">
              This date is more than 2 months ago. Check it before saving.
            </p>
          )}
          {amount > balance && (
            <p role="alert" className="text-xs text-bad">
              This is {formatINR(amount - balance)} more than the balance of {formatINR(balance)}.
            </p>
          )}
          {amount > 0 && amount <= balance && (
            <div className="rounded-xl bg-brand-50 p-3 text-sm">
              <div className="mb-2 text-xs font-semibold text-brand">
                Applied automatically to the earliest unpaid installment
              </div>
              {allocation.map((a) => (
                <div key={a.no} className="flex justify-between py-0.5">
                  <span>
                    Inst {a.no} · due{' '}
                    {new Date(a.dueDate).toLocaleDateString('en-IN', {
                      day: 'numeric',
                      month: 'short',
                    })}
                  </span>
                  <span className="num">
                    {formatINR(a.due)}{' '}
                    <span className={a.apply >= a.due ? 'text-ok' : 'text-muted'}>
                      →{' '}
                      {a.apply >= a.due
                        ? 'Paid in full'
                        : a.apply > 0
                          ? `${formatINR(a.apply)} part`
                          : 'unchanged'}
                    </span>
                  </span>
                </div>
              ))}
              <div className="mt-2 flex justify-between border-t border-brand-100 pt-2 font-semibold">
                <span>Balance after this payment</span>
                <span className="num">{formatINR(balance - amount)}</span>
              </div>
            </div>
          )}
          {formError && (
            <div role="alert" className="rounded-lg bg-bad-50 px-3 py-2 text-sm text-bad">
              {formError}
            </div>
          )}
        </form>
      )}
    </Modal>
  );
}
