import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import {
  NAME_MAX,
  splitName,
  TEXT_MAX,
  FEE_DIGITS,
  type StudentInput,
  studentSchema,
  nextRollNo,
} from '@kc/shared';
import { api } from '../../api/client';
import { Page } from '../../components/AppShell';
import {
  Button,
  Card,
  Field,
  Input,
  Select,
  applyFieldErrors,
  useToast,
} from '../../components/ui';

export function StudentFormPage() {
  const prefill = useSearch({ from: '/app/students/new' });
  // An enquiry carries full names; the form shows them split and they can be corrected.
  const own = splitName(prefill.name ?? '');
  const parent = splitName(prefill.parent ?? '');
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const batches = useQuery({ queryKey: ['batches'], queryFn: api.batches.list });

  const {
    register,
    handleSubmit,
    setError,
    setValue,
    getValues,
    formState: { errors, isDirty },
  } = useForm<StudentInput>({
    resolver: zodResolver(studentSchema),
    defaultValues: {
      firstName: own.first,
      surname: own.surname,
      batchId: '',
      rollNo: '',
      guardianFirstName: parent.first,
      guardianSurname: parent.surname,
      parentPhone: prefill.phone ?? '',
      totalFee: '',
      whatsappConsent: false,
    },
  });

  const allBatches = useQuery({ queryKey: ['batches', 'all'], queryFn: api.batches.all });
  const rollNos = useQuery({ queryKey: ['roll-numbers'], queryFn: api.students.rollNumbers });
  /** Fills the next free roll number for the batch, unless the owner typed their own. */
  const [suggested, setSuggested] = useState('');
  const suggestRoll = (batchId: string) => {
    const prefix = allBatches.data?.find((b) => b.id === batchId)?.rollPrefix;
    if (!prefix || !rollNos.data || (getValues('rollNo') && getValues('rollNo') !== suggested))
      return;
    const next = nextRollNo(prefix, rollNos.data);
    setSuggested(next);
    setValue('rollNo', next, { shouldValidate: !!errors.rollNo });
  };

  const save = useMutation({
    mutationFn: api.students.create,
    onSuccess: (s) => {
      qc.invalidateQueries();
      toast('Student added', { sub: `${s.name} · ${s.rollNo}` });
      navigate({ to: '/students/$studentId', params: { studentId: s.id } });
    },
    onError: (e) => setFormError(applyFieldErrors(e, setError as never)),
  });

  return (
    <Page
      title={prefill.name ? 'Convert enquiry to student' : 'Add student'}
      subtitle="Fields marked * are required"
      back="/students"
    >
      <Card className="max-w-2xl p-5">
        <form
          noValidate
          onSubmit={handleSubmit((v) => {
            setFormError(null);
            save.mutate(v);
          })}
          className="grid gap-4 sm:grid-cols-2"
        >
          <Field label="Student name *" htmlFor="firstName" error={errors.firstName?.message}>
            <Input
              id="firstName"
              limit={NAME_MAX}
              invalid={!!errors.firstName}
              {...register('firstName')}
            />
          </Field>
          <Field label="Student surname *" htmlFor="surname" error={errors.surname?.message}>
            <Input
              id="surname"
              limit={NAME_MAX}
              invalid={!!errors.surname}
              {...register('surname')}
            />
          </Field>
          <Field label="Batch *" htmlFor="batchId" error={errors.batchId?.message}>
            <Select
              id="batchId"
              invalid={!!errors.batchId}
              {...register('batchId', {
                onChange: (e: { target: { value: string } }) => suggestRoll(e.target.value),
              })}
            >
              <option value="">Pick a batch</option>
              {batches.data?.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} · {b.course}
                </option>
              ))}
            </Select>
            {batches.data?.length === 0 && (
              <p className="mt-1 text-xs text-warn">
                There are no batches yet.{' '}
                <Link to="/batches" className="font-semibold underline">
                  Add a batch first
                </Link>
              </p>
            )}
          </Field>
          <Field
            label="Roll number *"
            htmlFor="rollNo"
            error={errors.rollNo?.message}
            hint="e.g. KC11A-012"
          >
            <Input
              id="rollNo"
              limit={TEXT_MAX.rollNo}
              className="num uppercase"
              invalid={!!errors.rollNo}
              {...register('rollNo')}
            />
          </Field>
          <Field
            label="Parent name *"
            htmlFor="guardianFirstName"
            error={errors.guardianFirstName?.message}
          >
            <Input
              id="guardianFirstName"
              limit={NAME_MAX}
              invalid={!!errors.guardianFirstName}
              {...register('guardianFirstName')}
            />
          </Field>
          <Field
            label="Parent surname *"
            htmlFor="guardianSurname"
            error={errors.guardianSurname?.message}
          >
            <Input
              id="guardianSurname"
              limit={NAME_MAX}
              invalid={!!errors.guardianSurname}
              {...register('guardianSurname')}
            />
          </Field>
          <Field
            label="Total course fee (₹) *"
            htmlFor="totalFee"
            error={errors.totalFee?.message}
            hint="Split into 3 installments: today, then every 90 days. Change them in the ledger."
          >
            <Input
              id="totalFee"
              placeholder="90,000"
              money={FEE_DIGITS}
              className="num"
              invalid={!!errors.totalFee}
              {...register('totalFee')}
            />
          </Field>
          <Field
            label="Parent WhatsApp number *"
            htmlFor="parentPhone"
            error={errors.parentPhone?.message}
            hint="10 digits, we add +91"
          >
            <Input
              id="parentPhone"
              digits={10}
              className="num"
              invalid={!!errors.parentPhone}
              {...register('parentPhone')}
            />
          </Field>
          <label className="flex items-start gap-2 rounded-lg bg-brand-50 p-3 text-sm sm:col-span-2">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-brand"
              {...register('whatsappConsent')}
            />
            <span>
              Parent agrees to receive attendance, fee and result updates from Kshirsagar Classes on
              WhatsApp. They can reply STOP at any time.
            </span>
          </label>
          {formError && (
            <div
              role="alert"
              className="rounded-lg bg-bad-50 px-3 py-2 text-sm text-bad sm:col-span-2"
            >
              {formError}
            </div>
          )}
          <div className="flex gap-3 sm:col-span-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                if (!isDirty || confirm('Discard this student? Your changes will be lost.'))
                  navigate({ to: '/students' });
              }}
            >
              Cancel
            </Button>
            <Button type="submit" variant="accent" loading={save.isPending}>
              Save student
            </Button>
          </div>
        </form>
      </Card>
    </Page>
  );
}
