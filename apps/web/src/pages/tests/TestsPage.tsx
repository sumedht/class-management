import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { BookOpen, Plus } from 'lucide-react';
import { TEXT_MAX, type TestInput, testSchema } from '@kc/shared';
import { api } from '../../api/client';
import { Page } from '../../components/AppShell';
import { Pager, usePaged } from '../../components/Paging';
import { DateInput } from '../../components/DateInput';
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
  Select,
  applyFieldErrors,
  useToast,
} from '../../components/ui';

export function TestsPage() {
  const [tests, setPage] = usePaged(['tests', 'list'], api.tests.list);
  const batches = useQuery({ queryKey: ['batches'], queryFn: api.batches.list });
  const [creating, setCreating] = useState(false);
  const batchName = (id: string) => batches.data?.find((b) => b.id === id)?.name ?? '';

  return (
    <Page
      title="Tests & Results"
      subtitle="Enter marks once; rank, average and highest update as you type"
      actions={
        <Button variant="accent" onClick={() => setCreating(true)}>
          <Plus className="size-4" /> Create test
        </Button>
      }
    >
      <Card>
        {tests.isPending ? (
          <ListSkeleton />
        ) : tests.isError ? (
          <ErrorState error={tests.error} onRetry={() => tests.refetch()} />
        ) : tests.data.total === 0 ? (
          <EmptyState
            icon={<BookOpen className="size-7" />}
            title="No tests yet"
            body="Create a test to start entering marks."
            action={<Button onClick={() => setCreating(true)}>Create test</Button>}
          />
        ) : (
          <ul className="divide-y divide-line">
            {tests.data.items.map((t) => {
              const entered = t.rows.filter((r) => r.marks !== null || r.absent).length;
              return (
                <li key={t.id}>
                  <Link
                    to="/tests/$testId"
                    params={{ testId: t.id }}
                    className="flex items-center gap-3 p-4 hover:bg-canvas"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold">{t.name}</div>
                      <div className="text-xs text-muted">
                        {t.subject} · {batchName(t.batchId)} ·{' '}
                        {new Date(t.date).toLocaleDateString('en-IN', {
                          day: 'numeric',
                          month: 'short',
                        })}
                      </div>
                    </div>
                    <Badge tone={entered === t.rows.length ? 'ok' : 'warn'}>
                      {entered} / {t.rows.length} entered
                    </Badge>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        <Pager data={tests.data} onPage={setPage} />
      </Card>
      {creating && <CreateTestModal onClose={() => setCreating(false)} />}
    </Page>
  );
}

function CreateTestModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const batches = useQuery({ queryKey: ['batches'], queryFn: api.batches.list });
  const {
    register,
    handleSubmit,
    control,
    setError,
    formState: { errors },
  } = useForm<TestInput>({
    resolver: zodResolver(testSchema),
    defaultValues: {
      name: '',
      subject: '',
      batchId: '',
      date: new Date().toLocaleDateString('en-CA'),
      maxMarks: 50,
    },
  });
  const m = useMutation({
    mutationFn: api.tests.create,
    onSuccess: (t) => {
      qc.invalidateQueries({ queryKey: ['tests'] });
      toast('Test created', { sub: t.name });
      navigate({ to: '/tests/$testId', params: { testId: t.id } });
    },
    onError: (e) => setFormError(applyFieldErrors(e, setError as never)),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title="Create test"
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
            Create & enter marks
          </Button>
        </>
      }
    >
      <form noValidate className="grid grid-cols-2 gap-3" onSubmit={(e) => e.preventDefault()}>
        <div className="col-span-2">
          <Field label="Test name *" htmlFor="name" error={errors.name?.message}>
            <Input
              id="name"
              limit={TEXT_MAX.test}
              placeholder="Unit Test 5 · Thermodynamics"
              invalid={!!errors.name}
              {...register('name')}
            />
          </Field>
        </div>
        <Field label="Subject *" htmlFor="subject" error={errors.subject?.message}>
          <Input
            id="subject"
            limit={TEXT_MAX.subject}
            invalid={!!errors.subject}
            {...register('subject')}
          />
        </Field>
        <Field label="Batch *" htmlFor="batchId" error={errors.batchId?.message}>
          <Select id="batchId" invalid={!!errors.batchId} {...register('batchId')}>
            <option value="">Pick a batch</option>
            {batches.data?.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Date *" htmlFor="date" error={errors.date?.message}>
          <Controller
            control={control}
            name="date"
            render={({ field }) => (
              <DateInput
                id="date"
                invalid={!!errors.date}
                value={field.value}
                onChange={field.onChange}
              />
            )}
          />
        </Field>
        <Field label="Max marks *" htmlFor="maxMarks" error={errors.maxMarks?.message}>
          <Input id="maxMarks" digits={4} invalid={!!errors.maxMarks} {...register('maxMarks')} />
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
