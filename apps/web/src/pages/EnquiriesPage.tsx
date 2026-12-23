import { useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  CalendarDays,
  MessageCircle,
  MoreVertical,
  Phone,
  Plus,
  Search,
  TrendingUp,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  NAME_MAX,
  TEXT_MAX,
  ENQUIRY_SOURCES,
  ENQUIRY_STAGES,
  type Enquiry,
  type EnquiryInput,
  type EnquiryStage,
  enquirySchema,
} from '@kc/shared';
import { ApiError, api } from '../api/client';
import { Page } from '../components/AppShell';
import { DateInput } from '../components/DateInput';
import {
  Avatar,
  Badge,
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorState,
  Field,
  Input,
  ListSkeleton,
  Modal,
  Select,
  StatCard,
  Tabs,
  applyFieldErrors,
  useToast,
} from '../components/ui';

type Tab = 'today' | 'New' | 'Follow-up' | 'Demo class' | 'Admitted' | 'Not interested';
const todayIso = () => new Date().toLocaleDateString('en-CA');

const stageTone = (s: Enquiry['stage']) =>
  s === 'Demo class'
    ? 'accent'
    : s === 'Follow-up'
      ? 'warn'
      : s === 'New'
        ? 'brand'
        : s === 'Admitted'
          ? 'ok'
          : 'muted';

export function EnquiriesPage() {
  const list = useQuery({ queryKey: ['enquiries'], queryFn: api.enquiries.list });
  const [tab, setTab] = useState<Tab>('today');
  const [source, setSource] = useState<string>();
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [updating, setUpdating] = useState<Enquiry | null>(null);

  const all = list.data ?? [];
  const today = todayIso();
  const rows = useMemo(
    () =>
      all.filter(
        (e) =>
          (tab === 'today'
            ? e.nextFollowUp <= today && e.stage !== 'Admitted' && e.stage !== 'Not interested'
            : e.stage === tab) &&
          (!source || e.source === source) &&
          (!q || e.name.toLowerCase().includes(q.toLowerCase()) || e.phone.includes(q)),
      ),
    [all, tab, source, q, today],
  );
  const count = (s: Tab) => all.filter((e) => e.stage === s).length;
  const admitted = count('Admitted');

  return (
    <Page
      title="Enquiries"
      subtitle="Every walk-in, call and website lead in one list"
      actions={
        <Button variant="accent" onClick={() => setAdding(true)}>
          <Plus className="size-4" /> Add enquiry
        </Button>
      }
    >
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Conversion · this season"
          icon={<TrendingUp className="size-4" />}
          tone="ok"
          value={all.length ? `${Math.round((admitted / all.length) * 100)}%` : '–'}
          sub={`${admitted} admitted of ${all.length}`}
        />
        <StatCard
          label="Today's follow-ups"
          icon={<Phone className="size-4" />}
          tone="warn"
          value={
            all.filter(
              (e) => e.nextFollowUp <= today && !['Admitted', 'Not interested'].includes(e.stage),
            ).length
          }
        />
        <StatCard
          label="Demo classes"
          icon={<CalendarDays className="size-4" />}
          value={count('Demo class')}
        />
        <StatCard
          label="New"
          icon={<Users className="size-4" />}
          tone="brand"
          value={count('New')}
        />
      </div>
      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { value: 'today', label: "Today's follow-ups" },
          ...(['New', 'Follow-up', 'Demo class', 'Admitted', 'Not interested'] as const).map(
            (s) => ({ value: s, label: s, count: count(s) }),
          ),
        ]}
      />
      <div className="my-4 flex flex-col gap-3 md:flex-row md:items-center">
        <div className="relative md:w-64">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            maxLength={50}
            placeholder="Search name or phone"
            className="pl-9"
          />
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1">
          <Chip active={!source} onClick={() => setSource(undefined)}>
            All sources
          </Chip>
          {ENQUIRY_SOURCES.map((s) => (
            <Chip key={s} active={source === s} onClick={() => setSource(s)}>
              {s}
            </Chip>
          ))}
        </div>
      </div>
      <Card>
        {list.isPending ? (
          <ListSkeleton />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<UserPlus className="size-7" />}
            title={
              tab === 'today' && !q && !source ? 'No follow-ups due today' : 'No enquiries match'
            }
          />
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((e) => {
              const overdue = e.nextFollowUp < today;
              return (
                <li key={e.id} className="flex flex-wrap items-center gap-3 p-3">
                  <Avatar name={e.name} tone="accent" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold">{e.name}</div>
                    <div className="text-xs text-muted">
                      {e.courseInterest} · <span className="num">+91 {e.phone}</span>
                    </div>
                  </div>
                  <Badge tone="muted">{e.source}</Badge>
                  <Badge tone={stageTone(e.stage)} dot>
                    {e.stage}
                  </Badge>
                  <span className={`w-28 text-xs ${overdue ? 'text-bad' : 'text-muted'}`}>
                    {overdue ? 'Overdue · ' : ''}
                    {new Date(e.nextFollowUp).toLocaleDateString('en-IN', {
                      day: 'numeric',
                      month: 'short',
                    })}
                  </span>
                  <div className="flex gap-2">
                    {e.stage === 'Demo class' ? (
                      <Link
                        to="/students/new"
                        search={{ name: e.name, phone: e.phone, parent: e.parentName }}
                      >
                        <Button size="sm">
                          <UserPlus className="size-4" /> Convert to student
                        </Button>
                      </Link>
                    ) : (
                      <>
                        <a
                          href={`tel:+91${e.phone}`}
                          aria-label={`Call ${e.name}`}
                          className="rounded-lg border border-line p-2 text-brand"
                        >
                          <Phone className="size-4" />
                        </a>
                        <a
                          href={`https://wa.me/91${e.phone}`}
                          target="_blank"
                          rel="noopener"
                          aria-label={`WhatsApp ${e.name}`}
                          className="rounded-lg bg-wa p-2 text-wa-ink"
                        >
                          <MessageCircle className="size-4" />
                        </a>
                      </>
                    )}
                    <button
                      type="button"
                      aria-label={`Update stage for ${e.name}`}
                      title="Update stage / follow-up"
                      onClick={() => setUpdating(e)}
                      className="rounded-lg border border-line p-2 text-ink-2 hover:bg-subtle"
                    >
                      <MoreVertical className="size-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      <p className="mt-3 text-xs text-muted">
        Convert to Student copies name, phone and course into a new admission.
      </p>
      {adding && <AddEnquiryModal onClose={() => setAdding(false)} />}
      {updating && <UpdateStageModal enquiry={updating} onClose={() => setUpdating(null)} />}
    </Page>
  );
}

function AddEnquiryModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    control,
    setError,
    formState: { errors },
  } = useForm<EnquiryInput>({
    resolver: zodResolver(enquirySchema),
    defaultValues: {
      firstName: '',
      surname: '',
      parentFirstName: '',
      parentSurname: '',
      phone: '',
      courseInterest: '',
      source: 'Walk-in',
      nextFollowUp: todayIso(),
    },
  });
  const m = useMutation({
    mutationFn: api.enquiries.create,
    onSuccess: (e) => {
      qc.invalidateQueries({ queryKey: ['enquiries'] });
      toast('Enquiry added', { sub: e.name });
      onClose();
    },
    onError: (e) => setFormError(applyFieldErrors(e, setError as never)),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title="Add enquiry"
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
            Save enquiry
          </Button>
        </>
      }
    >
      <form noValidate className="grid grid-cols-2 gap-3" onSubmit={(e) => e.preventDefault()}>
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
          label="Parent name *"
          htmlFor="parentFirstName"
          error={errors.parentFirstName?.message}
        >
          <Input
            id="parentFirstName"
            limit={NAME_MAX}
            invalid={!!errors.parentFirstName}
            {...register('parentFirstName')}
          />
        </Field>
        <Field
          label="Parent surname *"
          htmlFor="parentSurname"
          error={errors.parentSurname?.message}
        >
          <Input
            id="parentSurname"
            limit={NAME_MAX}
            invalid={!!errors.parentSurname}
            {...register('parentSurname')}
          />
        </Field>
        <Field label="Mobile *" htmlFor="phone" error={errors.phone?.message}>
          <Input
            id="phone"
            digits={10}
            className="num"
            invalid={!!errors.phone}
            {...register('phone')}
          />
        </Field>
        <Field
          label="Course interest *"
          htmlFor="courseInterest"
          error={errors.courseInterest?.message}
        >
          <Input
            id="courseInterest"
            limit={TEXT_MAX.course}
            placeholder="11th JEE"
            invalid={!!errors.courseInterest}
            {...register('courseInterest')}
          />
        </Field>
        <Field label="Source" htmlFor="source">
          <Select id="source" {...register('source')}>
            {ENQUIRY_SOURCES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </Select>
        </Field>
        <Field label="Next follow-up *" htmlFor="nextFollowUp" error={errors.nextFollowUp?.message}>
          <Controller
            control={control}
            name="nextFollowUp"
            render={({ field }) => (
              <DateInput
                id="nextFollowUp"
                min={todayIso()}
                invalid={!!errors.nextFollowUp}
                value={field.value}
                onChange={field.onChange}
              />
            )}
          />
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

const plusDays = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString('en-CA');
};

/** Move an enquiry along the pipeline and set when to call next. */
function UpdateStageModal({ enquiry, onClose }: { enquiry: Enquiry; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [stage, setStage] = useState<EnquiryStage>(enquiry.stage);
  const [next, setNext] = useState(
    enquiry.nextFollowUp < todayIso() ? plusDays(1) : enquiry.nextFollowUp,
  );
  const [err, setErr] = useState<string | null>(null);
  const closed = stage === 'Admitted' || stage === 'Not interested';
  const m = useMutation({
    mutationFn: () => api.enquiries.update(enquiry.id, { stage, nextFollowUp: next }),
    onSuccess: (e) => {
      qc.invalidateQueries({ queryKey: ['enquiries'] });
      toast(`${e.name} · ${e.stage}`);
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
      title="Update enquiry"
      subtitle={`${enquiry.name} · ${enquiry.courseInterest}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            className="flex-1"
            loading={m.isPending}
            disabled={!next}
            onClick={() => m.mutate()}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="mb-1 text-sm font-medium">Stage</div>
      <div className="mb-4 flex flex-wrap gap-2">
        {ENQUIRY_STAGES.map((s) => (
          <Chip key={s} active={stage === s} onClick={() => setStage(s)}>
            {s}
          </Chip>
        ))}
      </div>
      {!closed && (
        <Field label="Next follow-up" htmlFor="next-follow-up">
          <DateInput id="next-follow-up" min={todayIso()} value={next} onChange={setNext} />
          <div className="mt-2 flex gap-2">
            {(
              [
                [0, 'Today'],
                [1, 'Tomorrow'],
                [3, 'In 3 days'],
                [7, 'Next week'],
              ] as const
            ).map(([n, l]) => (
              <Chip key={n} active={next === plusDays(n)} onClick={() => setNext(plusDays(n))}>
                {l}
              </Chip>
            ))}
          </div>
        </Field>
      )}
      {stage === 'Admitted' && enquiry.stage !== 'Admitted' && (
        <p className="text-sm text-muted">
          Tip: use Convert to student on a demo-class enquiry to open the admission form with these
          details filled in.
        </p>
      )}
      {err && (
        <div role="alert" className="mt-3 rounded-lg bg-bad-50 px-3 py-2 text-sm text-bad">
          {err}
        </div>
      )}
    </Modal>
  );
}
