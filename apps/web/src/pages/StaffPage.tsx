import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, KeyRound, Plus, RotateCcw, X } from 'lucide-react';
import {
  NAME_MAX,
  TEXT_MAX,
  STAFF_ROLES,
  type StaffInput,
  type StaffMember,
  staffSchema,
} from '@kc/shared';
import { api } from '../api/client';
import { Page } from '../components/AppShell';
import { Pager, usePaged } from '../components/Paging';
import {
  Avatar,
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
  cx,
  useToast,
} from '../components/ui';

const PERMISSIONS: [string, boolean, string | boolean, string | boolean][] = [
  ['Students & batches', true, 'Own batches', 'Own batches'],
  ['Attendance', true, true, true],
  ['Tests & results', true, true, false],
  ['Enquiries', true, false, true],
  ['Fees, dues & receipts', true, false, false],
  ['Parent phone numbers', true, false, false],
  ['Salary, expenses & reports', true, false, false],
];

export function StaffPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [staff, setPage] = usePaged(['staff'], api.staff.list);
  const batches = useQuery({ queryKey: ['batches'], queryFn: api.batches.list });
  const [adding, setAdding] = useState(false);
  const [confirm, setConfirm] = useState<StaffMember | null>(null);
  const [pin, setPin] = useState<{ name: string; pin: string } | null>(null);

  const status = useMutation({
    mutationFn: ({ id, s }: { id: string; s: 'Active' | 'Revoked' }) => api.staff.setStatus(id, s),
    onSuccess: (m) => {
      qc.invalidateQueries({ queryKey: ['staff'] });
      toast(m.status === 'Revoked' ? `${m.name} can no longer sign in` : `${m.name} restored`);
      setConfirm(null);
    },
  });
  const reset = useMutation({
    mutationFn: (m: StaffMember) =>
      api.staff.resetPin(m.id).then((r) => ({ name: m.name, pin: r.pin })),
    onSuccess: setPin,
  });

  const batchNames = (ids: string[]) =>
    ids
      .map((id) => batches.data?.find((b) => b.id === id)?.name.replace(' Batch ', ' '))
      .join(', ');

  return (
    <Page
      title="Staff access"
      subtitle="Teachers see only their batches: no fees, no parent phone numbers"
      actions={
        <Button variant="accent" onClick={() => setAdding(true)}>
          <Plus className="size-4" /> Add staff
        </Button>
      }
    >
      <Card>
        {staff.isPending ? (
          <ListSkeleton />
        ) : staff.isError ? (
          <ErrorState error={staff.error} onRetry={() => staff.refetch()} />
        ) : staff.data.total === 0 ? (
          <EmptyState
            title="No staff yet"
            body="Add a teacher so they can mark attendance and enter marks."
          />
        ) : (
          <ul className="divide-y divide-line">
            {staff.data.items.map((m) => (
              <li
                key={m.id}
                className={cx(
                  'flex flex-wrap items-center gap-3 p-3',
                  m.status === 'Revoked' && 'opacity-60',
                )}
              >
                <Avatar name={m.name} />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{m.name}</div>
                  <div className="text-xs text-muted">Login: mobile + 4-digit PIN</div>
                </div>
                <Badge tone={m.role === 'Teacher' ? 'brand' : 'accent'}>{m.role}</Badge>
                <span className="hidden w-56 truncate text-sm text-ink-2 lg:block">
                  {m.role === 'Front desk'
                    ? 'Attendance + enquiries only'
                    : `${m.subject} · ${batchNames(m.batchIds)}`}
                </span>
                <span className="hidden w-28 text-xs text-muted md:block">{m.lastSignIn}</span>
                <Badge
                  tone={m.status === 'Active' ? 'ok' : m.status === 'Revoked' ? 'muted' : 'warn'}
                  dot
                >
                  {m.status}
                </Badge>
                <div className="flex gap-2">
                  {m.status === 'Revoked' ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => status.mutate({ id: m.id, s: 'Active' })}
                    >
                      <RotateCcw className="size-4" /> Restore
                    </Button>
                  ) : (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={reset.isPending && reset.variables?.id === m.id}
                        onClick={() => reset.mutate(m)}
                      >
                        <KeyRound className="size-4" /> Reset PIN
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => setConfirm(m)}>
                        Revoke
                      </Button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        <Pager data={staff.data} onPage={setPage} />
      </Card>

      <Card className="mt-5 overflow-x-auto">
        <div className="border-b border-line p-4 font-semibold">What each role can see</div>
        <table className="w-full min-w-[520px] text-sm">
          <thead className="text-left text-[11px] uppercase tracking-wider text-muted">
            <tr>
              <th className="p-3 font-semibold">Permission</th>
              <th className="p-3 text-center font-semibold">Owner</th>
              <th className="p-3 text-center font-semibold">Teacher</th>
              <th className="p-3 text-center font-semibold">Front desk</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {PERMISSIONS.map(([label, ...cells]) => (
              <tr key={label}>
                <td className="p-3">{label}</td>
                {cells.map((c, i) => (
                  <td key={i} className="p-3 text-center">
                    {typeof c === 'string' ? (
                      <span className="text-xs text-brand">{c}</span>
                    ) : c ? (
                      <Check className="mx-auto size-4 text-ok" />
                    ) : (
                      <X className="mx-auto size-4 text-muted" />
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {adding && (
        <AddStaffModal
          batches={batches.data ?? []}
          onClose={() => setAdding(false)}
          onCreated={(name, p) => {
            setAdding(false);
            setPage(1);
            setPin({ name, pin: p });
          }}
        />
      )}
      {confirm && (
        <Modal
          open
          onClose={() => setConfirm(null)}
          title={`Revoke ${confirm.name}?`}
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirm(null)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                className="flex-1"
                loading={status.isPending}
                onClick={() => status.mutate({ id: confirm.id, s: 'Revoked' })}
              >
                Revoke access
              </Button>
            </>
          }
        >
          <p className="text-sm text-muted">
            They are signed out of every device and cannot sign in again until you restore them.
            Their past attendance and marks stay.
          </p>
        </Modal>
      )}
      {pin && (
        <Modal
          open
          onClose={() => setPin(null)}
          title="New PIN"
          footer={
            <Button className="flex-1" onClick={() => setPin(null)}>
              Done
            </Button>
          }
        >
          <p className="text-sm text-muted">
            Give this PIN to {pin.name} in person. It is shown only once. Their old PIN no longer
            works, and they are signed out everywhere. To change it again, use Reset PIN.
          </p>
          <div className="num mt-4 text-center text-4xl font-semibold tracking-[0.5em] text-brand">
            {pin.pin}
          </div>
        </Modal>
      )}
    </Page>
  );
}

function AddStaffModal({
  batches,
  onClose,
  onCreated,
}: {
  batches: { id: string; name: string }[];
  onClose: () => void;
  onCreated: (name: string, pin: string) => void;
}) {
  const qc = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    control,
    setError,
    formState: { errors },
  } = useForm<StaffInput>({
    resolver: zodResolver(staffSchema),
    defaultValues: {
      firstName: '',
      surname: '',
      mobile: '',
      role: 'Teacher',
      subject: '',
      batchIds: [],
    },
  });
  const m = useMutation({
    mutationFn: api.staff.create,
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['staff'] });
      onCreated(r.staff.name, r.pin);
    },
    onError: (e) => setFormError(applyFieldErrors(e, setError as never)),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title="Add staff"
      subtitle="They sign in with their mobile number and a 4-digit PIN"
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
            Add & create PIN
          </Button>
        </>
      }
    >
      <form noValidate className="grid grid-cols-2 gap-3" onSubmit={(e) => e.preventDefault()}>
        <Field label="Name *" htmlFor="firstName" error={errors.firstName?.message}>
          <Input
            id="firstName"
            limit={NAME_MAX}
            invalid={!!errors.firstName}
            {...register('firstName')}
          />
        </Field>
        <Field label="Surname *" htmlFor="surname" error={errors.surname?.message}>
          <Input
            id="surname"
            limit={NAME_MAX}
            invalid={!!errors.surname}
            {...register('surname')}
          />
        </Field>
        <Field label="Mobile *" htmlFor="mobile" error={errors.mobile?.message}>
          <Input
            id="mobile"
            digits={10}
            className="num"
            invalid={!!errors.mobile}
            {...register('mobile')}
          />
        </Field>
        <Field label="Role" htmlFor="role">
          <Select id="role" {...register('role')}>
            {STAFF_ROLES.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </Select>
        </Field>
        <Field label="Subject" htmlFor="subject" error={errors.subject?.message}>
          <Input
            id="subject"
            limit={TEXT_MAX.subject}
            placeholder="Physics"
            {...register('subject')}
          />
        </Field>
        <div className="col-span-2">
          <Field label="Batches *" error={errors.batchIds?.message}>
            <Controller
              control={control}
              name="batchIds"
              render={({ field }) => (
                <div className="flex flex-wrap gap-2">
                  {batches.map((b) => {
                    const on = field.value.includes(b.id);
                    return (
                      <button
                        type="button"
                        key={b.id}
                        onClick={() =>
                          field.onChange(
                            on ? field.value.filter((x) => x !== b.id) : [...field.value, b.id],
                          )
                        }
                        className={cx(
                          'h-8 rounded-full border px-3 text-xs',
                          on ? 'border-brand bg-brand text-white' : 'border-line-2',
                        )}
                      >
                        {b.name}
                      </button>
                    );
                  })}
                </div>
              )}
            />
          </Field>
        </div>
        {formError && (
          <div role="alert" className="col-span-2 rounded-lg bg-bad-50 px-3 py-2 text-sm text-bad">
            {formError}
          </div>
        )}
      </form>
    </Modal>
  );
}
