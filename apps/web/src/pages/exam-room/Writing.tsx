import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Delete, Maximize, WifiOff } from 'lucide-react';
import { type ExamPaper, type ExamRoomState, OPTION_LETTERS, isStudentAnswer } from '@kc/shared';
import { Button, Modal, cx } from '../../components/ui';
import { QuestionBody } from './QuestionView';
import { Bubble, STATUSES, countOf, statusOf } from './palette';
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
      <div className="grid min-h-full place-items-center p-6 text-center">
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
    <div className="flex min-h-full select-none flex-col bg-white lg:h-full">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line px-4 py-2">
        <img src="/logo.png" alt="Kshirsagar Classes" className="h-9" />
        <div className="min-w-0 flex-1 text-sm">
          <div className="truncate font-semibold">{state.exam.name}</div>
          <div className="truncate text-xs text-muted">
            {state.student.name} · <span className="num">{state.student.rollNo}</span>
          </div>
        </div>
        {!full && document.fullscreenEnabled && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void document.documentElement.requestFullscreen().catch(() => {})}
          >
            <Maximize className="size-4" /> Full screen
          </Button>
        )}
        <div className="text-sm">
          Time left{' '}
          <span
            role="timer"
            className={cx(
              'num ml-1 rounded-lg px-3 py-1.5 text-lg font-bold text-white',
              ex.left <= 300 ? 'bg-bad' : 'bg-brand',
            )}
          >
            {clock(ex.left)}
          </span>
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
      <div className="flex gap-1 overflow-x-auto border-b border-line px-4 pt-2" role="tablist">
        {subjects.map((s) => (
          <button
            key={s}
            role="tab"
            aria-selected={s === q.subject}
            onClick={() => ex.open(questions.findIndex((x) => x.subject === s))}
            className={cx(
              'whitespace-nowrap rounded-t-lg px-4 py-2 text-sm font-semibold',
              s === q.subject ? 'bg-brand text-white' : 'bg-subtle text-ink-2 hover:bg-brand-50',
            )}
          >
            {s}
          </button>
        ))}
      </div>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <main className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center justify-between border-b border-line px-5 py-2 text-sm">
            <b>Question {q.no}</b>
            <span className="text-xs text-muted">
              {q.type === 'mcq' ? 'One right option' : 'Answer is a number'} · Right{' '}
              <b className="text-ok">+{marksCorrect}</b> · Wrong{' '}
              <b className="text-bad">{minus ? `−${minus}` : '0'}</b>
            </span>
          </div>
          <div className="flex-1 space-y-6 overflow-y-auto p-5">
            <QuestionBody q={q} />
            {q.type === 'mcq' ? (
              <div
                role="radiogroup"
                aria-label="Options"
                className={q.options.length ? 'space-y-2' : 'flex flex-wrap gap-3'}
              >
                {OPTION_LETTERS.map((l, i) => (
                  <label
                    key={l}
                    className={cx(
                      'flex cursor-pointer items-start gap-3 rounded-lg border px-4 py-3',
                      draft === l ? 'border-brand bg-brand-50' : 'border-line hover:bg-canvas',
                    )}
                  >
                    <input
                      type="radio"
                      name={q.id}
                      className="mt-1 size-4 accent-brand"
                      checked={draft === l}
                      onChange={() => {
                        setDraft(l);
                        setNote('');
                      }}
                    />
                    <span className="font-semibold">({l})</span>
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
          <div className="space-y-2 border-t border-line bg-canvas px-5 py-3">
            <div className="h-5 text-sm text-warn" role="status">
              {note || (draft !== saved && 'Not saved yet. Press Save & Next.')}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button className="bg-ok hover:bg-ok-dark" onClick={() => save(false)}>
                Save & Next
              </Button>
              <Button variant="accent" onClick={() => save(true)}>
                Save & Mark for Review
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setDraft(null);
                  setNote('');
                  ex.answer(null, false);
                }}
              >
                Clear Response
              </Button>
              <Button
                className="bg-violet-700 hover:bg-violet-800"
                onClick={() => {
                  ex.answer(saved, true);
                  next();
                }}
              >
                Mark for Review & Next
              </Button>
              <div className="ml-auto flex gap-2">
                <Button
                  variant="secondary"
                  disabled={index === 0}
                  onClick={() => ex.open(index - 1)}
                >
                  <ChevronLeft className="size-4" /> Back
                </Button>
                <Button variant="secondary" disabled={last} onClick={next}>
                  Next <ChevronRight className="size-4" />
                </Button>
              </div>
            </div>
          </div>
        </main>
        <aside className="flex shrink-0 flex-col border-t border-line lg:w-80 lg:border-l lg:border-t-0">
          <div className="grid grid-cols-2 gap-2 border-b border-line p-4 text-xs">
            {STATUSES.map((s) => (
              <div
                key={s.key}
                className={cx('flex items-center gap-2', s.key === 'both' && 'col-span-2')}
              >
                <Bubble status={s.key}>{counts[s.key]}</Bubble>
                {s.label}
              </div>
            ))}
          </div>
          <div className="bg-brand-50 px-4 py-2 text-sm font-semibold text-brand">{q.subject}</div>
          <div className="flex-1 overflow-y-auto p-4">
            <div className="grid grid-cols-[repeat(auto-fill,2.75rem)] gap-2">
              {inSubject.map((x) => (
                <button
                  key={x.id}
                  aria-label={`Question ${x.no}: ${STATUSES.find((s) => s.key === statusOf(answers.get(x.id)))!.label}`}
                  onClick={() => ex.open(x.no - 1)}
                  className={cx('rounded-lg p-0.5', x.id === q.id && 'ring-2 ring-brand')}
                >
                  <Bubble status={statusOf(answers.get(x.id))}>{x.no}</Bubble>
                </button>
              ))}
            </div>
          </div>
          <div className="border-t border-line p-4">
            <Button className="w-full" onClick={() => setSubmitting(true)}>
              Submit paper
            </Button>
          </div>
        </aside>
      </div>

      <Modal
        open={submitting}
        wide
        onClose={() => setSubmitting(false)}
        title="Submit your paper?"
        subtitle="You cannot change your answers after this."
        footer={
          <>
            <Button variant="secondary" className="flex-1" onClick={() => setSubmitting(false)}>
              No, go back
            </Button>
            <Button className="flex-1 bg-ok hover:bg-ok-dark" onClick={() => ex.finish('student')}>
              Yes, submit
            </Button>
          </>
        }
      >
        <table className="w-full text-center text-sm">
          <thead className="text-xs text-muted">
            <tr>
              <th className="py-2 text-left">Subject</th>
              <th>Questions</th>
              <th>Answered</th>
              <th>Not answered</th>
              <th>Marked</th>
              <th>Answered & marked</th>
              <th>Not visited</th>
            </tr>
          </thead>
          <tbody className="num divide-y divide-line">
            {subjects.map((s) => {
              const own = questions.filter((x) => x.subject === s);
              const n = countOf(own, answers);
              return (
                <tr key={s}>
                  <td className="py-2 text-left font-sans">{s}</td>
                  <td>{own.length}</td>
                  <td>{n.answered}</td>
                  <td>{n.empty}</td>
                  <td>{n.marked}</td>
                  <td>{n.both}</td>
                  <td>{n.new}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="mt-4 text-sm">
          Time left: <b className="num">{clock(ex.left)}</b>
        </p>
      </Modal>
    </div>
  );
}
