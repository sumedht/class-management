import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import type { ExamPaper, ExamRoomState, RoomHome, RoomTest, SavedQuestion } from '@kc/shared';
import { ApiError, DEMO_MODE } from '../../api/client';
import { examRoom, forgetPictures } from '../../api/examRoom';
import { Button, Card, Field, Input, Skeleton } from '../../components/ui';
import { AnalysisTab } from './AnalysisTab';
import { HomeTab } from './HomeTab';
import { Logo, Panel, Shell, type Tab, Title } from './Shell';
import { Solutions } from './Solutions';
import { Rules, WaitingScreen } from './StartTest';
import { TestsTab } from './TestsTab';
import { Toppers } from './Toppers';
import { Writing } from './Writing';
import { AWAY_LIMIT_S, type Finish } from './useExamEngine';

const textOf = (e: unknown) =>
  e instanceof ApiError ? e.message : 'Something went wrong. Please try again.';
const isOut = (e: unknown) => e instanceof ApiError && e.status === 401;

/** What is open on top of the menu pages. */
type Over =
  | { at: 'rules'; test: RoomTest }
  | { at: 'waiting' }
  | { at: 'finished'; why: Finish }
  | { at: 'toppers' }
  | { at: 'questions'; title: string; list: SavedQuestion[] }
  | null;

/** The student's side of online exams, for a lab PC. Address: /exam */
export function ExamRoomPage() {
  const [state, setState] = useState<ExamRoomState | null>(null);
  const [home, setHome] = useState<RoomHome | null>(null);
  const [paper, setPaper] = useState<ExamPaper | null>(null);
  const [loading, setLoading] = useState(!DEMO_MODE);
  const [message, setMessage] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('home');
  const [over, setOver] = useState<Over>(null);
  /** Changes with every press on the menu, so a page always opens at its start. */
  const [visit, setVisit] = useState(0);
  const [examId, setExamId] = useState<string | null>(null);

  const signedOut = useCallback((text: string | null = null) => {
    forgetPictures();
    setPaper(null);
    setState(null);
    setHome(null);
    setOver(null);
    setTab('home');
    setExamId(null);
    setMessage(text);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }, []);
  const failed = useCallback(
    (e: unknown) => {
      if (isOut(e)) signedOut(textOf(e));
      else setMessage(textOf(e));
    },
    [signedOut],
  );

  const loadHome = useCallback(async () => {
    try {
      setHome(await examRoom.home());
      setMessage(null);
    } catch (e) {
      failed(e);
    }
  }, [failed]);

  const refresh = useCallback(async () => {
    try {
      const s = await examRoom.state();
      // Also after a restart in the middle of the exam: straight back to the paper.
      setPaper(s.phase === 'writing' ? await examRoom.paper() : null);
      setState(s);
      setMessage(null);
    } catch (e) {
      if (isOut(e))
        signedOut(); // the usual first visit: just the sign-in form
      else setMessage(textOf(e));
    } finally {
      setLoading(false);
    }
  }, [signedOut]);

  useEffect(() => {
    if (!DEMO_MODE) void refresh();
  }, [refresh]);

  // Home is read again whenever the test moves on: started, handed in, results out.
  const stage = state && !paper ? `${state.exam.id}.${state.phase}.${state.resultsReleased}` : '';
  useEffect(() => {
    if (stage) void loadHome();
  }, [stage, loadHome]);

  // Waiting for the teacher: start, more time, or results. Not needed while writing.
  const watch = !!state && !paper && !(state.phase === 'submitted' && state.resultsReleased);
  useEffect(() => {
    if (!watch) return;
    const t = setInterval(() => void refresh(), 5000 + Math.random() * 2000);
    return () => clearInterval(t);
  }, [watch, refresh]);

  // A result that comes out while the "handed in" page is open leads straight to it.
  const released = !!state?.resultsReleased;
  const shown = useRef(false);
  useEffect(() => {
    if (released && over?.at === 'finished' && !shown.current) {
      shown.current = true;
      setOver(null);
      setTab('analysis');
    }
  }, [released, over]);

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
        onFinished={(why) => {
          shown.current = false;
          setOver({ at: 'finished', why });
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

  if (over?.at === 'finished')
    return (
      <div className="exam-dark grid min-h-full place-items-center p-4">
        <Panel className="max-w-lg text-center md:p-10">
          <CheckCircle2 className="mx-auto size-14 text-ok" />
          <h1 className="mt-4 font-display text-2xl font-bold">Your paper is handed in</h1>
          <p className="mt-3 text-sm leading-relaxed text-ink-2">
            {over.why === 'time' && 'Your time was over. '}
            {over.why === 'staff' && 'The test was closed. '}
            {over.why === 'away' &&
              `You were out of the exam window for more than ${AWAY_LIMIT_S} seconds. If that was a mistake, tell your teacher now. `}
            Every answer you saved is counted. Your teacher shows the results later. Sign in again
            with the same PIN to see them.
          </p>
          {message && <p className="mt-3 text-sm text-warn">{message}</p>}
          <div className="mt-6 flex gap-3">
            <Button
              variant="secondary"
              className="h-12 flex-1 rounded-xl"
              onClick={() => setOver(null)}
            >
              Go to home
            </Button>
            <Button className="h-12 flex-1 rounded-xl" onClick={leave}>
              Sign out
            </Button>
          </div>
        </Panel>
      </div>
    );
  if (over?.at === 'waiting' && (state.phase === 'waiting' || state.phase === 'ready'))
    return (
      <WaitingScreen
        state={state}
        message={message}
        onBack={() => setOver(null)}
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
    );

  const start = (test: RoomTest) => setOver({ at: 'rules', test });
  const openList = async (title: string, load: () => Promise<SavedQuestion[]>) => {
    try {
      setOver({ at: 'questions', title, list: await load() });
      setMessage(null);
    } catch (e) {
      failed(e);
    }
  };
  const closeList = () => {
    setOver(null);
    void loadHome();
  };
  return (
    <Shell
      student={state.student}
      tab={tab}
      onLeave={leave}
      onTab={(t) => {
        setOver(null);
        setTab(t);
        setVisit((n) => n + 1);
        void loadHome();
      }}
    >
      {message && (
        <p role="alert" className="rounded-lg bg-warn-50 px-4 py-3 text-sm text-warn">
          {message}
        </p>
      )}
      {!home ? (
        <Skeleton className="h-96" />
      ) : over?.at === 'questions' ? (
        <Solutions title={over.title} questions={over.list} back="Home" onBack={closeList} />
      ) : over?.at === 'toppers' ? (
        <Toppers onBack={() => setOver(null)} />
      ) : tab === 'home' ? (
        <HomeTab
          state={state}
          home={home}
          onStart={start}
          onTests={() => setTab('tests')}
          onChapter={(c) =>
            void openList(`${c.chapter} (${c.subject})`, () =>
              examRoom.chapter(c.subject, c.chapter),
            )
          }
          onBookmarks={() => void openList('Bookmarked questions', examRoom.bookmarks)}
        />
      ) : tab === 'tests' ? (
        <TestsTab
          home={home}
          onStart={start}
          onToppers={() => setOver({ at: 'toppers' })}
          onAnalysis={(id) => {
            setExamId(id);
            setTab('analysis');
          }}
        />
      ) : tab === 'analysis' ? (
        <AnalysisTab
          key={visit}
          student={state.student}
          home={home}
          examId={examId}
          onPick={setExamId}
        />
      ) : (
        <>
          <Title>Profile</Title>
          <Panel>
            <dl className="divide-y divide-line">
              {(
                [
                  ['Name', state.student.name],
                  ['Roll number', state.student.rollNo],
                  ['Batch', state.student.batchName],
                  ['Tests taken', home.taken],
                ] as const
              ).map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4 py-3.5">
                  <dt className="text-muted">{k}</dt>
                  <dd className="font-semibold">{v}</dd>
                </div>
              ))}
            </dl>
          </Panel>
          <Button variant="secondary" className="h-12 rounded-xl px-6" onClick={leave}>
            Sign out
          </Button>
        </>
      )}
      {over?.at === 'rules' && (
        <Rules
          test={over.test}
          state={state}
          needsPin={over.test.id !== state.exam.id}
          onClose={() => setOver(null)}
          onContinue={async (pin) => {
            if (over.test.id === state.exam.id) {
              setOver({ at: 'waiting' });
              return null;
            }
            try {
              const s = await examRoom.login(state.student.rollNo, pin, over.test.id);
              setOver({ at: 'waiting' });
              if (s.phase === 'writing') await refresh();
              else setState(s);
              return null;
            } catch (e) {
              return textOf(e);
            }
          }}
        />
      )}
    </Shell>
  );
}

const Center = ({ children }: { children: ReactNode }) => (
  <div className="exam-dark grid min-h-full place-items-center p-6 text-muted">{children}</div>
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
    <div className="exam-dark grid min-h-full place-items-center p-4">
      <form
        onSubmit={submit}
        noValidate
        autoComplete="off"
        className="w-full max-w-sm space-y-4 rounded-3xl border border-line bg-white p-8"
      >
        <Logo className="mx-auto h-12" />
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
        <Button type="submit" className="h-12 w-full rounded-xl" loading={busy}>
          Sign in
        </Button>
      </form>
    </div>
  );
}
