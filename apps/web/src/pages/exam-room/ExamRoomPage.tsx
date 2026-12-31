import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Clock, LogOut } from 'lucide-react';
import type { ExamPaper, ExamRoomState } from '@kc/shared';
import { ApiError, DEMO_MODE } from '../../api/client';
import { examRoom, forgetPictures } from '../../api/examRoom';
import { Button, Card, Field, Input } from '../../components/ui';
import { ResultView } from './ResultView';
import { Writing } from './Writing';
import { Bubble, STATUSES } from './palette';
import { AWAY_LIMIT_S, type Finish } from './useExamEngine';

const textOf = (e: unknown) =>
  e instanceof ApiError ? e.message : 'Something went wrong. Please try again.';
const isOut = (e: unknown) => e instanceof ApiError && e.status === 401;

/** The student's side of an online exam, for a lab PC. Address: /exam */
export function ExamRoomPage() {
  const [state, setState] = useState<ExamRoomState | null>(null);
  const [paper, setPaper] = useState<ExamPaper | null>(null);
  const [loading, setLoading] = useState(!DEMO_MODE);
  const [message, setMessage] = useState<string | null>(null);
  const [why, setWhy] = useState<Finish | null>(null);

  const signedOut = useCallback((text: string | null = null) => {
    forgetPictures();
    setPaper(null);
    setState(null);
    setWhy(null);
    setMessage(text);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }, []);

  const refresh = useCallback(async () => {
    try {
      const s = await examRoom.state();
      // Also after a restart in the middle of the exam: straight back to the paper.
      setPaper(s.phase === 'writing' ? await examRoom.paper() : null);
      setState(s);
      setMessage(null);
    } catch (e) {
      if (isOut(e)) signedOut();
      else setMessage(textOf(e));
    } finally {
      setLoading(false);
    }
  }, [signedOut]);

  useEffect(() => {
    if (!DEMO_MODE) void refresh();
  }, [refresh]);

  // Waiting for the teacher: start, more time, or results. Not needed while writing.
  const writing = !!paper;
  const waiting = !!state && !writing && !(state.phase === 'submitted' && state.resultsReleased);
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => void refresh(), 5000 + Math.random() * 2000);
    return () => clearInterval(t);
  }, [waiting, refresh]);

  if (DEMO_MODE)
    return (
      <Center>
        <Card className="p-6 text-sm">This is the demo. Online exams work on the real site.</Card>
      </Center>
    );
  if (loading) return <Center>Loading…</Center>;
  if (!state)
    return (
      <SignIn
        message={message}
        onIn={async (s) => {
          setMessage(null);
          if (s.phase === 'writing') await refresh();
          else setState(s);
        }}
      />
    );
  if (paper)
    return (
      <Writing
        state={state}
        paper={paper}
        onFinished={(w) => {
          setWhy(w);
          setPaper(null);
          setState({ ...state, phase: 'submitted' });
          if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
        }}
        onSignedOut={() => signedOut('You are signed in on another PC. Continue your exam there.')}
      />
    );

  const leave = async () => {
    try {
      await examRoom.logout();
      signedOut();
    } catch (e) {
      setMessage(textOf(e));
    }
  };
  return (
    <div className="min-h-full bg-canvas">
      <header className="flex items-center gap-4 border-b border-line bg-white px-4 py-3 print:hidden">
        <img src="/logo.png" alt="Kshirsagar Classes" className="h-9" />
        <div className="min-w-0 flex-1 text-right text-sm">
          <div className="truncate font-semibold">{state.student.name}</div>
          <div className="num text-xs text-muted">{state.student.rollNo}</div>
        </div>
        <Button size="sm" variant="secondary" onClick={leave}>
          <LogOut className="size-4" /> Sign out
        </Button>
      </header>
      <div className="mx-auto max-w-4xl space-y-4 p-4 md:p-8">
        {message && (
          <p role="alert" className="rounded-lg bg-warn-50 px-3 py-2 text-sm text-warn">
            {message}
          </p>
        )}
        <div className="text-sm font-semibold text-muted">{state.exam.name}</div>
        {state.phase === 'submitted' ? (
          state.resultsReleased ? (
            <ResultView state={state} />
          ) : (
            <Card className="p-8 text-center">
              <CheckCircle2 className="mx-auto size-12 text-ok" />
              <h1 className="mt-3 font-display text-2xl font-bold">Your paper is handed in</h1>
              <p className="mx-auto mt-2 max-w-md text-sm text-muted">
                {why === 'time' && 'Your time was over. '}
                {why === 'staff' && 'The exam was closed. '}
                {why === 'away' &&
                  `You were out of the exam window for more than ${AWAY_LIMIT_S} seconds. If that was a mistake, tell your teacher now. `}
                Every answer you saved is counted. Your teacher will show the results later. Sign in
                again with the same PIN to see them.
              </p>
            </Card>
          )
        ) : state.phase === 'missed' ? (
          <Card className="p-8 text-center">
            <h1 className="font-display text-2xl font-bold">This exam is over</h1>
            <p className="mt-2 text-sm text-muted">
              It ended before you started. Ask your teacher.
            </p>
          </Card>
        ) : (
          <Instructions
            state={state}
            onBegin={async () => {
              void document.documentElement.requestFullscreen?.().catch(() => {});
              try {
                await examRoom.begin();
              } catch (e) {
                if (!isOut(e)) setMessage(textOf(e));
              }
              await refresh();
            }}
          />
        )}
      </div>
    </div>
  );
}

const Center = ({ children }: { children: ReactNode }) => (
  <div className="grid min-h-full place-items-center bg-canvas p-6 text-muted">{children}</div>
);

function SignIn({
  message,
  onIn,
}: {
  message: string | null;
  onIn: (s: ExamRoomState) => Promise<void>;
}) {
  const [roll, setRoll] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(message);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!roll.trim() || pin.length !== 6)
      return setError('Enter the roll number and the 6-digit PIN from your slip.');
    setBusy(true);
    try {
      await onIn(await examRoom.login(roll.trim(), pin));
    } catch (err) {
      setError(textOf(err));
      setBusy(false);
    }
  };
  return (
    <div className="grid min-h-full place-items-center bg-brand p-4">
      <form
        onSubmit={submit}
        noValidate
        autoComplete="off"
        className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-6 shadow-lg"
      >
        <img src="/logo.png" alt="Kshirsagar Classes" className="mx-auto h-11" />
        <h1 className="text-center font-display text-2xl font-bold">Online exam</h1>
        <Field label="Roll number" htmlFor="roll">
          <Input
            id="roll"
            limit={40}
            autoFocus
            value={roll}
            className="uppercase"
            placeholder="KC11A-001"
            onChange={(e) => setRoll(e.target.value)}
          />
        </Field>
        <Field label="PIN" htmlFor="pin" hint="6 digits, on your slip">
          <Input
            id="pin"
            digits={6}
            value={pin}
            className="num text-lg tracking-widest"
            onChange={(e) => setPin(e.target.value)}
          />
        </Field>
        {error && (
          <div role="alert" className="rounded-lg bg-bad-50 px-3 py-2 text-sm text-bad">
            {error}
          </div>
        )}
        <Button type="submit" variant="accent" className="w-full" loading={busy}>
          Sign in
        </Button>
      </form>
    </div>
  );
}

function Instructions({ state, onBegin }: { state: ExamRoomState; onBegin: () => Promise<void> }) {
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const e = state.exam;
  const count = e.sections.reduce((a, s) => a + s.mcq + s.numerical, 0);
  const minus = (n: number) => (n ? `−${n}` : '0');
  return (
    <Card className="space-y-5 p-6 text-sm leading-relaxed">
      <h1 className="font-display text-2xl font-bold">Read these instructions</h1>
      <div className="flex flex-wrap gap-x-8 gap-y-1 font-semibold">
        <span>{count} questions</span>
        <span>{count * e.marksCorrect} marks</span>
        <span>{e.durationMin} minutes</span>
      </div>
      <table className="w-full max-w-md text-left">
        <thead className="text-xs text-muted">
          <tr>
            <th className="py-1">Subject</th>
            <th>With options</th>
            <th>Number answer</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {e.sections.map((s) => (
            <tr key={s.subject}>
              <td className="py-1.5 font-medium">{s.subject}</td>
              <td className="num">{s.mcq}</td>
              <td className="num">{s.numerical}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="list-disc space-y-1.5 pl-5">
        <li>
          Right answer: <b>+{e.marksCorrect}</b>. Wrong answer: <b>{minus(e.marksWrongMcq)}</b> with
          options, <b>{minus(e.marksWrongNumerical)}</b> for a number answer. Not answered: 0.
        </li>
        <li>
          An answer counts only after you press <b>Save & Next</b> or <b>Save & Mark for Review</b>.
          If you go to another question without saving, your choice is lost.
        </li>
        <li>Number answers are entered with the keys on the screen.</li>
        <li>You can open any question in any order, and change a saved answer at any time.</li>
        <li>The clock is at the top right. At zero your paper is handed in by itself.</li>
        <li>
          Do not open another window or tab. Your teacher sees it, and after {AWAY_LIMIT_S} seconds
          away your paper is handed in.
        </li>
        <li>If the PC stops, sign in again on any PC. Your saved answers are still there.</li>
      </ul>
      <div className="flex flex-wrap gap-x-6 gap-y-3 rounded-xl bg-canvas p-4 text-xs">
        {STATUSES.map((s, i) => (
          <span key={s.key} className="flex items-center gap-2">
            <Bubble status={s.key}>{i + 1}</Bubble> {s.label}
          </span>
        ))}
      </div>
      <label className="flex items-start gap-3 border-t border-line pt-4 font-medium">
        <input
          type="checkbox"
          className="mt-0.5 size-5 accent-brand"
          checked={ok}
          onChange={(x) => setOk(x.target.checked)}
        />
        I have read the instructions. I have no phone, calculator or notes with me.
      </label>
      {state.phase === 'waiting' ? (
        <div
          role="status"
          className="flex items-center gap-3 rounded-lg bg-warn-50 px-4 py-3 text-warn"
        >
          <Clock className="size-5" /> Wait here. The Begin button appears when your teacher starts
          the exam.
        </div>
      ) : (
        <Button
          variant="accent"
          className="h-12 w-full text-base"
          disabled={!ok}
          loading={busy}
          onClick={async () => {
            setBusy(true);
            await onBegin();
            setBusy(false);
          }}
        >
          I am ready to begin
        </Button>
      )}
    </Card>
  );
}
