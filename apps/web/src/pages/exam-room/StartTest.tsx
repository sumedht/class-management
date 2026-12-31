/** From the test list to the first question: do's and don'ts, then the waiting screen. */
import { useState } from 'react';
import { Check, ClipboardList, Clock, MonitorCheck, X } from 'lucide-react';
import type { ExamRoomState, RoomTest } from '@kc/shared';
import { Button, Field, Input, Modal } from '../../components/ui';
import { AWAY_LIMIT_S } from './useExamEngine';

export function Rules({
  test,
  state,
  needsPin,
  onClose,
  onContinue,
}: {
  test: RoomTest;
  state: ExamRoomState;
  /** The student came in with the slip of another test. */
  needsPin: boolean;
  onClose: () => void;
  /** Gives back what went wrong, or null. */
  onContinue: (pin: string) => Promise<string | null>;
}) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const e = state.exam;
  const minus = (n: number) => (n ? `−${n}` : '0');
  const go = async () => {
    if (needsPin && pin.length !== 6)
      return setError('Enter the 6-digit PIN from the slip of this test.');
    setBusy(true);
    setError(await onContinue(pin));
    setBusy(false);
  };
  const dos: [string, string][] = [
    [
      `${test.questionCount} questions in ${test.durationMin} minutes`,
      // The marks are known only for the test of this slip.
      needsPin
        ? 'The marks of every question are shown on the exam screen.'
        : `Right answer +${e.marksCorrect}. Wrong answer ${minus(e.marksWrongMcq)} with options, ${minus(e.marksWrongNumerical)} for a number answer. Not answered 0.`,
    ],
    [
      'Press Save & Next after every answer',
      'If you open another question without it, your choice is lost.',
    ],
    [
      'Use Mark for Review & Next to come back later',
      'A choice you made is saved with it and is counted. Marked questions turn purple.',
    ],
    ['Open any question from the palette', 'You can change a saved answer until the end.'],
    ['Watch the clock at the top right', 'At zero your paper is handed in by itself.'],
    [
      'If the PC or the internet stops, stay calm',
      'Sign in again on any PC. Your saved answers are still there and your clock goes on.',
    ],
  ];
  const donts: [string, string][] = [
    [
      'Do not open another window or tab',
      `Your teacher sees it. After ${AWAY_LIMIT_S} seconds away your paper is handed in.`,
    ],
    ['Do not keep a phone, calculator or notes', 'Rough paper is allowed.'],
    ['Do not press Submit before you are done', 'It cannot be undone.'],
  ];
  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={"Do's and don'ts"}
      subtitle={`${test.name}. Read these before you start.`}
      footer={
        <>
          <Button variant="secondary" className="h-12 flex-1 rounded-xl" onClick={onClose}>
            Cancel
          </Button>
          <Button className="h-12 flex-1 rounded-xl" loading={busy} onClick={go}>
            Continue
          </Button>
        </>
      }
    >
      <ClipboardList className="mx-auto mb-4 size-10 text-brand" />
      <List title="Do's" items={dos} good />
      <List title="Don'ts" items={donts} />
      {needsPin && (
        <div className="mt-5 max-w-60">
          <Field label="PIN of this test" htmlFor="test-pin" hint="6 digits, on your slip">
            <Input
              id="test-pin"
              digits={6}
              value={pin}
              className="num text-lg tracking-widest"
              onChange={(x) => setPin(x.target.value)}
            />
          </Field>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-3 rounded-lg bg-bad-50 px-3 py-2 text-sm text-bad">
          {error}
        </p>
      )}
    </Modal>
  );
}

const List = ({
  title,
  items,
  good,
}: {
  title: string;
  items: [string, string][];
  good?: boolean;
}) => (
  <div className="mb-4">
    <h3 className={`text-xs font-bold uppercase ${good ? 'text-ok' : 'text-bad'}`}>{title}</h3>
    <ul className="divide-y divide-line">
      {items.map(([a, b]) => (
        <li key={a} className="flex gap-4 py-3">
          <span
            className={`grid size-7 shrink-0 place-items-center rounded-full ${good ? 'bg-ok-50 text-ok' : 'bg-bad-50 text-bad'}`}
          >
            {good ? <Check className="size-4" /> : <X className="size-4" />}
          </span>
          <div>
            <div className="text-sm font-semibold">{a}</div>
            <div className="text-xs text-muted">{b}</div>
          </div>
        </li>
      ))}
    </ul>
  </div>
);

export function WaitingScreen({
  state,
  message,
  onBegin,
  onBack,
}: {
  state: ExamRoomState;
  message: string | null;
  onBegin: () => Promise<void>;
  onBack: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const ready = state.phase === 'ready';
  const min = state.exam.durationMin;
  return (
    <div className="exam-dark relative grid min-h-full place-items-center p-4">
      <div className="num absolute right-5 top-5 flex items-center gap-2 rounded-xl bg-subtle px-4 py-2.5 text-lg font-bold">
        <Clock className="size-4" />
        {String(Math.floor(min / 60)).padStart(2, '0')}:{String(min % 60).padStart(2, '0')}:00
      </div>
      <div className="w-full max-w-md rounded-3xl bg-white p-9 text-center">
        <MonitorCheck className="mx-auto size-14 text-brand" />
        <h1 className="mt-5 font-display text-2xl font-bold">
          {ready ? 'Your test is ready' : 'Wait for your teacher'}
        </h1>
        <p className="mt-2 text-sm text-muted">{state.exam.name}</p>
        <p className="mt-3 text-sm text-ink-2">
          {ready
            ? 'Your time starts when you press Begin.'
            : 'The Begin button comes here by itself when your teacher starts the test.'}
        </p>
        {message && (
          <p role="alert" className="mt-4 rounded-lg bg-warn-50 px-3 py-2 text-sm text-warn">
            {message}
          </p>
        )}
        <div className="mt-6 space-y-3">
          {ready ? (
            <Button
              className="h-12 w-full rounded-xl text-base"
              loading={busy}
              onClick={async () => {
                setBusy(true);
                await onBegin();
                setBusy(false);
              }}
            >
              Begin
            </Button>
          ) : (
            <p role="status" className="flex items-center justify-center gap-2 text-sm text-brand">
              <span className="size-2.5 animate-pulse rounded-full bg-brand-200" /> Waiting for the
              start…
            </p>
          )}
          <Button variant="ghost" className="w-full" onClick={onBack}>
            Back
          </Button>
        </div>
      </div>
    </div>
  );
}
