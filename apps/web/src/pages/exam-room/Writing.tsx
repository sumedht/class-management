import { useEffect, useMemo, useState } from 'react';
import { Clock, Delete, Maximize, WifiOff } from 'lucide-react';
import { type ExamPaper, type ExamRoomState, OPTION_LETTERS, isStudentAnswer } from '@kc/shared';
import { Button, Modal, cx } from '../../components/ui';
import { QuestionBody } from './QuestionView';
import { Legend, Tile, countOf, statusOf } from './palette';
import { Logo } from './Shell';
import { AWAY_LIMIT_S, type Finish, useExamEngine } from './useExamEngine';

const clock = (s: number) =>
  Number.isFinite(s)
    ? [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60]
        .map((n) => String(n).padStart(2, '0'))
        .join(':')
    : '--:--:--';

export function Writing({
  state,
  paper,
  onFinished,
  onSignedOut,
}: {
  state: ExamRoomState;
  paper: ExamPaper;
  onFinished: (why: Finish) => void;
  onSignedOut: () => void;
}) {
  const ex = useExamEngine(state, paper, { finished: onFinished, signedOut: onSignedOut });
  const { questions, answers, index } = ex;
  const q = questions[index]!;
  const saved = answers.get(q.id)?.value ?? null;
  const [draft, setDraft] = useState<string | null>(saved);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [full, setFull] = useState(!!document.fullscreenElement);
  // Like the real exam: a choice that was not saved is dropped when the question is left.
  useEffect(() => {
    setDraft(saved);
    setNote('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.id]);
  useEffect(() => {
    const f = () => setFull(!!document.fullscreenElement);
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    document.addEventListener('fullscreenchange', f);
    window.addEventListener('beforeunload', warn);
    return () => {
      document.removeEventListener('fullscreenchange', f);
      window.removeEventListener('beforeunload', warn);
    };
  }, []);

  const subjects = useMemo(() => [...new Set(questions.map((x) => x.subject))], [questions]);
  const inSubject = questions.filter((x) => x.subject === q.subject);
  const counts = countOf(questions, answers);
  const done = counts.answered + counts.both;
  const last = index === questions.length - 1;
  const next = () => (last ? undefined : ex.open(index + 1));

  const save = (marked: boolean) => {
    if (!draft)
      return setNote(q.type === 'mcq' ? 'Choose an option first.' : 'Enter a number first.');
    if (!isStudentAnswer(q.type, draft)) return setNote('This is not a complete number.');
    setNote(last ? 'Saved. This was the last question.' : '');
    ex.answer(draft, marked);
    next();
  };
  /** Also without an answer. A choice on the screen is saved with it, and counts. */
  const review = () => {
    if (draft) return save(true);
    ex.answer(null, true);
    next();
  };
  const press = (k: string) => {
    setNote('');
    setDraft((d) => {
      const v = d ?? '';
      if (k === '<') return v.slice(0, -1) || null;
      if (k === '-') return v.startsWith('-') ? v.slice(1) || null : `-${v}`;
      if (k === '.' && v.includes('.')) return v;
      return v.length >= 12 ? v : v + k;
    });
  };

  if (ex.ending)
    return (
      <div className="exam-dark grid min-h-full place-items-center p-6 text-center">
        {ex.lost ? (
          <div className="max-w-md space-y-4">
            <h1 className="font-display text-xl font-bold text-bad">Call your teacher now</h1>
            <p className="text-sm text-ink-2">
              Your time ended before {ex.lost} of your answers reached the server. Do not close this
              window. Your teacher can press “Let continue” next to your name to give you 2 minutes.
              Then press the button here.
            </p>
            <Button onClick={() => ex.finish(ex.ending!)}>Send my answers again</Button>
          </div>
        ) : (
          <div>
            <h1 className="font-display text-xl font-bold">Handing in your paper…</h1>
            {ex.saving === 'offline' && (
              <p className="mt-2 text-sm text-warn">
                No internet. Do not close this window. Your answers are sent when it is back.
              </p>
            )}
          </div>
        )}
      </div>
    );

  const { marksCorrect, marksWrongMcq, marksWrongNumerical } = state.exam;
  const minus = q.type === 'mcq' ? marksWrongMcq : marksWrongNumerical;
  return (
    <div className="exam-dark flex min-h-full select-none flex-col lg:h-full">
      <header className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line bg-white px-4 py-3 lg:px-6">
        <Logo className="hidden sm:block" />
        <div className="min-w-0 flex-1">
          <div className="truncate font-display font-bold">{state.exam.name}</div>
          <div className="truncate text-xs text-muted">
            {questions.length} questions · {state.exam.durationMin} min · {state.student.name}{' '}
            <span className="num">{state.student.rollNo}</span>
          </div>
        </div>
        {!full && document.fullscreenEnabled && (
          <Button
            size="sm"
            variant="secondary"
            className="max-sm:hidden"
            onClick={() => void document.documentElement.requestFullscreen().catch(() => {})}
          >
            <Maximize className="size-4" /> Full screen
          </Button>
        )}
        <div
          role="timer"
          aria-label="Time left"
          className={cx(
            'num flex items-center gap-2 rounded-xl px-4 py-2.5 text-lg font-bold',
            ex.left <= 300 ? 'bg-bad text-white' : 'bg-canvas',
          )}
        >
          <Clock className="size-4" /> {clock(ex.left)}
        </div>
      </header>
      {ex.saving === 'offline' && (
        <div
          role="status"
          className="flex items-center gap-2 bg-warn-50 px-4 py-2 text-sm text-warn"
        >
          <WifiOff className="size-4" /> No internet. Keep writing: answers are kept on this PC and
          sent when it is back.
        </div>
      )}
      {ex.away > 0 && (
        <div className="bg-bad-50 px-4 py-1.5 text-xs text-bad">
          You left the exam window {ex.away} {ex.away === 1 ? 'time' : 'times'}. Your teacher can
          see this. If you stay away for {AWAY_LIMIT_S} seconds, your paper is handed in.
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <main className="flex min-w-0 flex-1 flex-col">
          <div
            className="flex gap-2 overflow-x-auto border-b border-line px-4 py-3 lg:px-6"
            role="tablist"
          >
            {subjects.map((s) => (
              <button
                key={s}
                role="tab"
                aria-selected={s === q.subject}
                onClick={() => ex.open(questions.findIndex((x) => x.subject === s))}
                className={cx(
                  'whitespace-nowrap rounded-full border px-4 py-2 text-sm font-semibold',
                  s === q.subject
                    ? 'border-brand bg-brand text-white'
                    : 'border-line-2 bg-white text-ink-2 hover:bg-brand-50',
                )}
              >
                {s}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4 lg:px-6">
            <h1 className="font-display text-lg font-bold">Question {q.no}</h1>
            <span className="text-xs text-muted">
              {q.type === 'mcq' ? 'One right option' : 'Answer is a number'} · Right{' '}
              <b className="text-ok">+{marksCorrect}</b> · Wrong{' '}
              <b className="text-bad">{minus ? `−${minus}` : '0'}</b>
            </span>
          </div>
          <div className="flex-1 space-y-4 overflow-y-auto p-4 lg:px-6">
            <div className="rounded-xl border border-line bg-white p-5">
              <QuestionBody q={q} />
            </div>
            {q.type === 'mcq' ? (
              <div
                role="radiogroup"
                aria-label="Options"
                className={q.options.length ? 'space-y-3' : 'grid grid-cols-2 gap-3 sm:grid-cols-4'}
              >
                {OPTION_LETTERS.map((l, i) => (
                  <label
                    key={l}
                    className={cx(
                      'flex cursor-pointer items-center gap-4 rounded-xl border px-5 py-3.5 focus-within:ring-2 focus-within:ring-brand-200',
                      draft === l
                        ? 'border-brand-200 bg-brand-50'
                        : 'border-line bg-white hover:border-line-2',
                    )}
                  >
                    <input
                      type="radio"
                      name={q.id}
                      className="sr-only"
                      checked={draft === l}
                      onChange={() => {
                        setDraft(l);
                        setNote('');
                      }}
                    />
                    <span
                      className={cx(
                        'grid size-8 shrink-0 place-items-center rounded-full border text-xs font-bold',
                        draft === l
                          ? 'border-brand bg-brand text-white'
                          : 'border-line-2 text-ink-2',
                      )}
                    >
                      {l}
                    </span>
                    {q.options[i] && <span className="whitespace-pre-wrap">{q.options[i]}</span>}
                  </label>
                ))}
              </div>
            ) : (
              <div className="w-56">
                <output
                  aria-label="Your answer"
                  className="num mb-2 flex h-12 items-center rounded-lg border-2 border-brand px-3 text-xl"
                >
                  {draft ?? ''}
                </output>
                <div className="grid grid-cols-3 gap-1.5">
                  {['7', '8', '9', '4', '5', '6', '1', '2', '3', '0', '.', '-'].map((k) => (
                    <button
                      key={k}
                      aria-label={k === '-' ? 'minus' : k === '.' ? 'point' : k}
                      onClick={() => press(k)}
                      className="num h-11 rounded-lg border border-line-2 bg-subtle text-lg font-semibold hover:bg-brand-50"
                    >
                      {k}
                    </button>
                  ))}
                  <button
                    onClick={() => press('<')}
                    className="col-span-3 flex h-10 items-center justify-center gap-2 rounded-lg border border-line-2 text-sm hover:bg-subtle"
                  >
                    <Delete className="size-4" /> Backspace
                  </button>
                </div>
              </div>
            )}
          </div>
          <div className="border-t border-line bg-white px-4 py-3 lg:px-6">
            <div className="mb-1 h-5 text-sm text-warn" role="status">
              {note || (draft !== saved && 'Not saved yet. Press Save & Next.')}
            </div>
            <div className="flex flex-wrap gap-3">
              <Button className="h-12 rounded-xl px-5" onClick={() => save(false)}>
                Save & Next
              </Button>
              <Button variant="secondary" className="h-12 rounded-xl px-5" onClick={review}>
                Mark for Review & Next
              </Button>
              <Button
                variant="secondary"
                className="h-12 rounded-xl px-5"
                onClick={() => {
                  setDraft(null);
                  setNote('');
                  ex.answer(null, false);
                }}
              >
                Clear Response
              </Button>
            </div>
          </div>
        </main>
        <aside className="flex shrink-0 flex-col border-t border-line bg-white lg:w-88 lg:border-l lg:border-t-0">
          <div className="space-y-4 border-b border-line p-5">
            <div>
              <h2 className="font-display font-bold">Question palette</h2>
              <div className="text-sm text-ink-2">{q.subject}</div>
            </div>
            <Legend counts={counts} />
          </div>
          <div className="flex-1 overflow-y-auto p-5">
            <div className="grid grid-cols-5 gap-2.5">
              {inSubject.map((x) => (
                <Tile
                  key={x.id}
                  no={x.no}
                  status={statusOf(answers.get(x.id))}
                  current={x.id === q.id}
                  onClick={() => ex.open(x.no - 1)}
                />
              ))}
            </div>
          </div>
          <div className="border-t border-line p-4">
            <Button className="h-12 w-full rounded-xl" onClick={() => setSubmitting(true)}>
              Submit
            </Button>
          </div>
        </aside>
      </div>

      <Modal
        open={submitting}
        onClose={() => setSubmitting(false)}
        title="Submit this test?"
        footer={
          <>
            <Button
              variant="secondary"
              className="h-12 flex-1 rounded-xl"
              onClick={() => setSubmitting(false)}
            >
              Keep working
            </Button>
            <Button className="h-12 flex-1 rounded-xl" onClick={() => ex.finish('student')}>
              Submit
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-ink-2">
          You have answered <b className="text-ink">{done}</b> of {questions.length} questions,
          marked <b className="text-ink">{counts.marked + counts.both}</b> for review, and left{' '}
          <b className="text-ink">{questions.length - done}</b> blank. You cannot change anything
          after this.
        </p>
        {draft !== saved && (
          <p className="mt-3 text-sm text-warn">
            Your choice in question {q.no} is not saved. Go back and press Save & Next to count it.
          </p>
        )}
      </Modal>
    </div>
  );
}
