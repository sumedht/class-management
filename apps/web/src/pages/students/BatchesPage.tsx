import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Layers, Pencil, Plus } from 'lucide-react';
import {
  TEXT_MAX,
  batchUpdateSchema,
  type BatchDetail,
  type BatchInput,
  batchSchema,
} from '@kc/shared';
import { ApiError, api } from '../../api/client';
import { Page } from '../../components/AppShell';
import { Pager, usePaged } from '../../components/Paging';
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
  applyFieldErrors,
  cx,
  useToast,
} from '../../components/ui';

/** Academic year in progress: it starts in April. */
const currentYear = () => {
  const d = new Date();
  const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
  return `${y}-${String((y + 1) % 100).padStart(2, '0')}`;
};
const students = (n: number) => `${n} ${n === 1 ? 'student' : 'students'}`;

export function BatchesPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [list, setPage] = usePaged(['batches', 'all'], api.batches.all);
  const [form, setForm] = useState<BatchDetail | 'new' | null>(null);
  const [closing, setClosing] = useState<BatchDetail | null>(null);
  const reopen = useMutation({
    mutationFn: (b: BatchDetail) => api.batches.setStatus(b.id, true),
    onSuccess: (b) => {
      qc.invalidateQueries();
      toast(`${b.name} is open again`);
    },
    onError: (e) => toast(e instanceof ApiError ? e.message : 'Could not reopen.', { tone: 'bad' }),
  });
  const open = list.data?.open;

  return (
    <Page
      title="Batches"
      subtitle={open === undefined ? undefined : `${open} open`}
      actions={
        <Button variant="accent" onClick={() => setForm('new')}>
          <Plus className="size-4" /> Add batch
        </Button>
      }
    >
      <Card>
        {list.isPending ? (
          <ListSkeleton rows={4} />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : list.data.total === 0 ? (
          <EmptyState
            icon={<Layers className="size-7" />}
            title="No batches yet"
            body="Add your first batch. Students, teachers, attendance and tests all belong to a batch."
            action={<Button onClick={() => setForm('new')}>Add batch</Button>}
          />
        ) : (
          <ul className="divide-y divide-line">
            {list.data.items.map((b) => (
              <li
                key={b.id}
                className={cx('flex flex-wrap items-center gap-3 p-4', !b.isActive && 'bg-canvas')}
              >
                <div className="min-w-44 flex-1">
                  <div className="flex flex-wrap items-center gap-2 font-semibold">
                    {b.name} {!b.isActive && <Badge>Closed</Badge>}
                  </div>
                  <div className="text-xs text-muted">
                    {b.course} · {b.academicYear} · roll no{' '}
                    <span className="num">{b.rollPrefix}-…</span>
                  </div>
                </div>
                {b.isActive ? (
                  <Link
                    to="/students"
                    search={{ batch: b.id }}
                    className="text-sm font-semibold text-brand"
                  >
                    {students(b.studentCount)}
                  </Link>
                ) : null}
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setForm(b)}>
                    <Pencil className="size-4" /> Edit
                  </Button>
                  {b.isActive ? (
                    <Button size="sm" variant="danger" onClick={() => setClosing(b)}>
                      {b.canDelete ? 'Delete' : 'Close'}
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={reopen.isPending && reopen.variables?.id === b.id}
                      onClick={() => reopen.mutate(b)}
                    >
                      Reopen
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        <Pager data={list.data} onPage={setPage} />
      </Card>
      {form && (
        <BatchModal
          batch={form === 'new' ? null : form}
          onAdded={() => setPage(1)}
          onClose={() => setForm(null)}
        />
      )}
      {closing && <CloseModal batch={closing} onClose={() => setClosing(null)} />}
    </Page>
  );
}

function BatchModal({
  batch,
  onAdded,
  onClose,
}: {
  batch: BatchDetail | null;
  onAdded: () => void;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<BatchInput>({
    resolver: zodResolver(batch ? batchUpdateSchema(batch) : batchSchema),
    defaultValues: batch ?? { name: '', course: '', academicYear: currentYear(), rollPrefix: '' },
  });
  const m = useMutation({
    mutationFn: (v: BatchInput) =>
      batch ? api.batches.update(batch.id, v) : api.batches.create(v),
    onSuccess: (b) => {
      qc.invalidateQueries();
      toast(batch ? 'Batch saved' : 'Batch added', { sub: b.name });
      if (!batch) onAdded();
      onClose();
    },
    onError: (e) => setFormError(applyFieldErrors(e, setError as never)),
  });
  const submit = handleSubmit((v) => {
    setFormError(null);
    m.mutate(v);
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={batch ? 'Edit batch' : 'Add batch'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="accent" className="flex-1" loading={m.isPending} onClick={submit}>
            Save batch
          </Button>
        </>
      }
    >
      <form noValidate className="grid gap-3 sm:grid-cols-2" onSubmit={submit}>
        <Field label="Batch name *" htmlFor="name" error={errors.name?.message}>
          <Input
            id="name"
            limit={TEXT_MAX.batch}
            placeholder="11th Batch A"
            invalid={!!errors.name}
            {...register('name')}
          />
        </Field>
        <Field label="Course *" htmlFor="course" error={errors.course?.message}>
          <Input
            id="course"
            limit={TEXT_MAX.course}
            placeholder="JEE Foundation"
            invalid={!!errors.course}
            {...register('course')}
          />
        </Field>
        <Field label="Academic year *" htmlFor="academicYear" error={errors.academicYear?.message}>
          <Input
            id="academicYear"
            limit={7}
            className="num"
            invalid={!!errors.academicYear}
            {...register('academicYear')}
          />
        </Field>
        <Field
          label="Roll number starts with *"
          htmlFor="rollPrefix"
          error={errors.rollPrefix?.message}
          hint={
            batch ? 'Used for new students. Existing numbers stay.' : 'KC11A gives KC11A-001, 002…'
          }
        >
          <Input
            id="rollPrefix"
            limit={12}
            placeholder="KC11A"
            className="num uppercase"
            invalid={!!errors.rollPrefix}
            {...register('rollPrefix')}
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
        <button type="submit" className="hidden" aria-hidden tabIndex={-1} />
      </form>
    </Modal>
  );
}

/** Closes a batch, or deletes it when nothing was ever recorded for it. */
function CloseModal({ batch: b, onClose }: { batch: BatchDetail; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [finish, setFinish] = useState(false);
  const m = useMutation({
    mutationFn: async () => {
      if (b.canDelete) await api.batches.remove(b.id);
      else await api.batches.setStatus(b.id, false, finish);
    },
    onSuccess: () => {
      qc.invalidateQueries();
      toast(b.canDelete ? `${b.name} deleted` : `${b.name} closed`);
      onClose();
    },
  });
  const word = b.canDelete ? 'Delete' : 'Close';
  return (
    <Modal
      open
      onClose={onClose}
      title={`${word} ${b.name}?`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            className="flex-1"
            loading={m.isPending}
            disabled={b.studentCount > 0 && !finish}
            onClick={() => m.mutate()}
          >
            {word} batch
          </Button>
        </>
      }
    >
      <p className="text-sm text-muted">
        {b.canDelete
          ? 'Nothing was recorded for this batch, so it is removed completely.'
          : 'A closed batch no longer appears in attendance, tests or new admissions. All its records stay, and you can reopen it.'}
      </p>
      {b.studentCount > 0 && (
        <label className="mt-3 flex items-start gap-2 rounded-lg bg-warn-50 p-3 text-sm text-warn">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-brand"
            checked={finish}
            onChange={(e) => setFinish(e.target.checked)}
          />
          Also mark its {students(b.studentCount)} as left. To keep someone, cancel and move them to
          another batch first. Reopening the batch does not bring them back.
        </label>
      )}
      {m.isError && (
        <div role="alert" className="mt-3 rounded-lg bg-bad-50 px-3 py-2 text-sm text-bad">
          {m.error instanceof ApiError ? m.error.message : 'Could not save. Try again.'}
        </div>
      )}
    </Modal>
  );
}
