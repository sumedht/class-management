import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Printer, TimerReset } from 'lucide-react';
import type { CandidatePhase, ExamCandidate, ExamDetail } from '@kc/shared';
import { ApiError, api } from '../../api/client';
import {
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
  useToast,
} from '../../components/ui';
import { printSlips } from '../../lib/examSlips';

const PHASES: Record<
  CandidatePhase,
  { label: string; tone: 'ok' | 'bad' | 'warn' | 'brand' | 'muted' }
> = {
  waiting: { label: 'Not started', tone: 'muted' },
  ready: { label: 'Not started', tone: 'warn' },
  writing: { label: 'Writing', tone: 'ok' },
  submitted: { label: 'Finished', tone: 'brand' },
  missed: { label: 'Did not write', tone: 'bad' },
};
const errorText = (e: unknown) =>
  e instanceof ApiError ? e.message : 'Something went wrong. Please try again.';

export const useCandidates = (exam: ExamDetail) =>
  useQuery({
    queryKey: ['exam-candidates', exam.id],
    queryFn: () => api.exams.candidates(exam.id),
    refetchInterval: exam.status === 'live' ? 10_000 : false,
    staleTime: 5_000,
  });

export function StudentsTab({ exam }: { exam: ExamDetail }) {
  const list = useCandidates(exam);
  const toast = useToast();
  const [batch, setBatch] = useState<string | null>(null);
  const [time, setTime] = useState<ExamCandidate | 'all' | null>(null);
  const [pin, setPin] = useState<ExamCandidate | null>(null);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 15_000);
    return () => clearInterval(t);
  }, []);

  if (list.isPending)
    return (
      <Card>
        <ListSkeleton />
      </Card>
    );
  if (list.isError)
    return (
      <Card>
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      </Card>
    );
  const rows = list.data.filter((c) => !batch || c.batchName === batch);
  const n = (...p: CandidatePhase[]) => list.data.filter((c) => p.includes(c.phase)).length;
  const total = exam.questionCount;

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="mr-auto text-sm text-ink-2">
          <b>{n('writing')}</b> writing · <b>{n('submitted')}</b> finished ·{' '}
          <b>{n('ready', 'waiting', 'missed')}</b> not started
        </span>
        {exam.batchNames.length > 1 && (
          <>
            <Chip active={!batch} onClick={() => setBatch(null)}>
              All
            </Chip>
            {exam.batchNames.map((b) => (
              <Chip key={b} active={batch === b} onClick={() => setBatch(b)}>
                {b}
              </Chip>
            ))}
          </>
        )}
        {exam.status === 'live' && (
          <Button size="sm" variant="secondary" onClick={() => setTime('all')}>
            <TimerReset className="size-4" /> Extra time for all
          </Button>
        )}
        <Button
          size="sm"
          variant="secondary"
          disabled={!rows.length}
          onClick={() =>
            printSlips(exam, rows) ||
            toast('Allow pop-ups for this site, then try again', { tone: 'bad' })
          }
        >
          <Printer className="size-4" /> Print PIN slips
        </Button>
      </div>
      <Card className="overflow-x-auto">
        {rows.length === 0 ? (
          <EmptyState title="No students" body="Add students to the batch and they appear here." />
        ) : (
          <table className="w-full text-sm">
            <thead className="border-b border-line text-left text-xs text-muted">
              <tr>
                {['Student', 'PIN', 'Status', 'Answered', 'Time left', 'Left window', ''].map(
                  (h) => (
                    <th key={h} className="whitespace-nowrap px-3 py-2.5 font-semibold">
                      {h}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((c) => (
                <tr key={c.id}>
                  <td className="px-3 py-2">
                    <div className="font-medium">{c.name}</div>
                    <div className="num text-xs text-muted">{c.rollNo}</div>
                  </td>
                  <td className="num px-3 py-2 tracking-wider">{c.pin}</td>
                  <td className="px-3 py-2">
                    <Badge tone={PHASES[c.phase].tone}>{PHASES[c.phase].label}</Badge>{' '}
                    {c.locked && <Badge tone="bad">Locked: wrong PIN</Badge>}
                    {!c.locked && c.signedIn && (c.phase === 'waiting' || c.phase === 'ready') && (
                      <Badge tone="ok">Signed in</Badge>
                    )}
                  </td>
                  <td className="num px-3 py-2">
                    {c.phase === 'writing' || c.phase === 'submitted'
                      ? `${c.answered} / ${total}`
                      : '–'}
                  </td>
                  <td className="num px-3 py-2">
                    {c.endsAt
                      ? `${Math.max(0, Math.ceil((Date.parse(c.endsAt) - Date.now()) / 60_000))} min`
                      : '–'}
                  </td>
                  <td className={c.away ? 'num px-3 py-2 text-warn' : 'num px-3 py-2 text-muted'}>
                    {c.away ? `${c.away} times` : '–'}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">
                    {exam.status === 'live' &&
                      (c.phase === 'writing' || c.phase === 'submitted') && (
                        <Button size="sm" variant="ghost" onClick={() => setTime(c)}>
                          {c.phase === 'writing' ? 'Extra time' : 'Let continue'}
                        </Button>
                      )}
                    <Button size="sm" variant="ghost" onClick={() => setPin(c)}>
                      New PIN
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {time && <TimeModal exam={exam} who={time} onClose={() => setTime(null)} />}
      {pin && <PinModal exam={exam} who={pin} onClose={() => setPin(null)} />}
    </>
  );
}

function TimeModal({
  exam,
  who,
  onClose,
}: {
  exam: ExamDetail;
  who: ExamCandidate | 'all';
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [minutes, setMinutes] = useState('10');
  const n = Number(minutes);
  const m = useMutation({
    mutationFn: () => api.exams.addTime(exam.id, n, who === 'all' ? undefined : who.id),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['exam-candidates', exam.id] });
      toast(who === 'all' ? `${n} minutes added for ${r.changed} students` : 'Time added');
      onClose();
    },
  });
  const reopen = who !== 'all' && who.phase === 'submitted';
  return (
    <Modal
      open
      onClose={onClose}
      title={who === 'all' ? 'Extra time for all' : who.name}
      footer={
        <Button
          className="flex-1"
          disabled={!(n >= 1 && n <= 180)}
          loading={m.isPending}
          onClick={() => m.mutate()}
        >
          {reopen ? 'Open the paper again' : 'Add time'}
        </Button>
      }
    >
      <p className="mb-3 text-sm text-muted">
        {reopen
          ? 'The paper opens again with all saved answers, for this many minutes from now.'
          : who === 'all'
            ? 'For everyone writing now, for example after a power cut.'
            : 'Added to the time this student has left.'}
      </p>
      <Field label="Minutes" htmlFor="t-min" error={m.isError ? errorText(m.error) : undefined}>
        <Input id="t-min" digits={3} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
      </Field>
    </Modal>
  );
}

function PinModal({
  exam,
  who,
  onClose,
}: {
  exam: ExamDetail;
  who: ExamCandidate;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: () => api.exams.resetPin(exam.id, who.id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['exam-candidates', exam.id] }),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={`New PIN for ${who.name}`}
      footer={
        m.isSuccess ? (
          <Button className="flex-1" onClick={onClose}>
            Done
          </Button>
        ) : (
          <Button className="flex-1" loading={m.isPending} onClick={() => m.mutate()}>
            Make new PIN
          </Button>
        )
      }
    >
      {m.isSuccess ? (
        <p className="num text-center text-3xl font-bold tracking-widest">{m.data.pin}</p>
      ) : (
        <p className="text-sm text-muted">
          The old PIN stops working and the student is signed out of the PC they are on. Saved
          answers stay.
        </p>
      )}
      {m.isError && <p className="mt-2 text-sm text-bad">{errorText(m.error)}</p>}
    </Modal>
  );
}
