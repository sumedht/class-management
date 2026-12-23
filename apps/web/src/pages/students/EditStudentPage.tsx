import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import {
  NAME_MAX,
  splitName,
  TEXT_MAX,
  type StudentForOwner,
  type StudentUpdateInput,
  formatINR,
  hasFeeFields,
  studentUpdateSchema,
} from '@kc/shared';
import { ApiError, api } from '../../api/client';
import { Page } from '../../components/AppShell';
import {
  Button,
  Card,
  ErrorState,
  Field,
  Input,
  ListSkeleton,
  Modal,
  Select,
  applyFieldErrors,
  useToast,
} from '../../components/ui';

export function EditStudentPage() {
  const { studentId } = useParams({ from: '/app/students/$studentId/edit' });
  const q = useQuery({
    queryKey: ['student', studentId],
    queryFn: () => api.students.get(studentId),
  });
  return (
    <Page title="Edit student" subtitle={q.data?.name} back={`/students/${studentId}`}>
      {q.isPending ? (
        <Card>
          <ListSkeleton rows={4} />
        </Card>
      ) : q.isError ? (
        <Card>
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        </Card>
      ) : hasFeeFields(q.data) ? (
        <>
          <EditForm key={q.data.id} student={q.data} />
          <LeaveOrDelete student={q.data} />
        </>
      ) : null}
    </Page>
  );
}

function EditForm({ student: s }: { student: StudentForOwner }) {
  const own = splitName(s.name, s.surname);
  const parent = splitName(s.guardianName, s.guardianSurname);
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const batches = useQuery({ queryKey: ['batches'], queryFn: api.batches.list });
  // A student who left may be in a closed batch, which the normal list leaves out.
  const options = [
    ...(batches.data ?? []),
    ...(batches.data && !batches.data.some((b) => b.id === s.batchId)
      ? [{ id: s.batchId, name: `${s.batchName} (closed)`, course: '' }]
      : []),
  ];
  const {
    register,
    handleSubmit,
    setError,
    watch,
    formState: { errors },
  } = useForm<StudentUpdateInput>({
    resolver: zodResolver(studentUpdateSchema(s)),
    defaultValues: {
      firstName: own.first,
      surname: own.surname,
      batchId: s.batchId,
      rollNo: s.rollNo,
      guardianFirstName: parent.first,
      guardianSurname: parent.surname,
      parentPhone: s.parentPhone,
    },
  });
  const save = useMutation({
    mutationFn: (v: StudentUpdateInput) => api.students.update(s.id, v),
    onSuccess: (r) => {
      qc.invalidateQueries();
      toast('Student saved', { sub: `${r.name} · ${r.batchName}` });
      navigate({ to: '/students/$studentId', params: { studentId: r.id } });
    },
    onError: (e) => setFormError(applyFieldErrors(e, setError as never)),
  });

  if (!batches.data)
    return (
      <Card className="max-w-2xl">
        {batches.isError ? (
          <ErrorState error={batches.error} onRetry={() => batches.refetch()} />
        ) : (
          <ListSkeleton rows={4} />
        )}
      </Card>
    );
  return (
    <Card className="max-w-2xl p-5">
      <form
        noValidate
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={handleSubmit((v) => {
          setFormError(null);
          save.mutate(v);
        })}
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
        <Field
          label="Batch *"
          htmlFor="batchId"
          error={errors.batchId?.message}
          hint={
            watch('batchId') !== s.batchId
              ? 'Fees, receipts, attendance and marks so far are kept. The roll number stays unless you change it.'
              : undefined
          }
        >
          <Select id="batchId" invalid={!!errors.batchId} {...register('batchId')}>
            {options.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Roll number *" htmlFor="rollNo" error={errors.rollNo?.message}>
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
        <Field label="Total course fee">
          <div className="flex h-10 items-center justify-between text-sm">
            <span className="num">{formatINR(s.totalFee)}</span>
            <Link
              to="/fees/$studentId"
              params={{ studentId: s.id }}
              className="font-semibold text-brand"
            >
              Change in the ledger
            </Link>
          </div>
        </Field>
        <Field
          label="Parent mobile number *"
          htmlFor="parentPhone"
          error={errors.parentPhone?.message}
          hint="A parent with two children here has one name per number."
        >
          <Input
            id="parentPhone"
            digits={10}
            className="num"
            invalid={!!errors.parentPhone}
            {...register('parentPhone')}
          />
        </Field>
        {formError && (
          <div
            role="alert"
            className="rounded-lg bg-bad-50 px-3 py-2 text-sm text-bad sm:col-span-2"
          >
            {formError}
          </div>
        )}
        <div className="flex gap-3 sm:col-span-2">
          <Link to="/students/$studentId" params={{ studentId: s.id }}>
            <Button type="button" variant="secondary">
              Cancel
            </Button>
          </Link>
          <Button type="submit" variant="accent" loading={save.isPending}>
            Save changes
          </Button>
        </div>
      </form>
    </Card>
  );
}

function LeaveOrDelete({ student: s }: { student: StudentForOwner }) {
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const [asking, setAsking] = useState<'left' | 'delete' | null>(null);
  const balance = s.totalFee - s.paid;
  const m = useMutation({
    mutationFn: async (what: 'left' | 'active' | 'delete') => {
      if (what === 'delete') await api.students.remove(s.id);
      else await api.students.setStatus(s.id, what);
      return what;
    },
    onSuccess: async (what) => {
      setAsking(null);
      if (what === 'delete') {
        // Leave first: this page would otherwise reload a student who no longer exists.
        await navigate({ to: '/students' });
        qc.removeQueries({ queryKey: ['student', s.id] });
      }
      qc.invalidateQueries();
      toast(
        what === 'delete'
          ? `${s.name} deleted`
          : what === 'left'
            ? `${s.name} marked as left`
            : `${s.name} is active again`,
      );
    },
  });
  const error = m.isError && (
    <div role="alert" className="mt-3 rounded-lg bg-bad-50 px-3 py-2 text-sm text-bad">
      {m.error instanceof ApiError
        ? (Object.values(m.error.fieldErrors ?? {})[0] ?? m.error.message)
        : 'Could not save. Try again.'}
    </div>
  );
  const ask = (what: 'left' | 'delete') => {
    m.reset();
    setAsking(what);
  };
  return (
    <Card className="mt-4 max-w-2xl p-5">
      <div className="font-semibold">{s.status === 'left' ? 'Student has left' : 'Leaving'}</div>
      <p className="mt-1 text-sm text-muted">
        Mark a student as left to take them off the daily lists and keep every record. Delete is
        only for someone added by mistake who has no receipts.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {s.status === 'left' ? (
          <Button
            variant="secondary"
            loading={m.isPending && m.variables === 'active'}
            onClick={() => m.mutate('active')}
          >
            Make active again
          </Button>
        ) : (
          <Button variant="secondary" onClick={() => ask('left')}>
            Mark as left
          </Button>
        )}
        <Button variant="danger" onClick={() => ask('delete')}>
          Delete student
        </Button>
      </div>
      {!asking && error}
      {asking && (
        <Modal
          open
          onClose={() => setAsking(null)}
          title={asking === 'left' ? `Mark ${s.name} as left?` : `Delete ${s.name}?`}
          footer={
            <>
              <Button variant="secondary" onClick={() => setAsking(null)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                className="flex-1"
                loading={m.isPending}
                onClick={() => m.mutate(asking)}
              >
                {asking === 'left' ? 'Mark as left' : 'Delete'}
              </Button>
            </>
          }
        >
          <p className="text-sm text-muted">
            {asking === 'left'
              ? balance > 0
                ? `They still owe ${formatINR(balance)}. That amount leaves the overdue lists and is shown separately on Fees & Dues. You can still record a payment in their ledger.`
                : 'Their fees are fully paid. All records stay.'
              : 'The student disappears from every list, and the roll number can be used again.'}
          </p>
          {error}
        </Modal>
      )}
    </Card>
  );
}
