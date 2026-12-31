import { type ClipboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ClipboardList, FileUp, ImagePlus, Images, Trash2 } from 'lucide-react';
import {
  BONUS,
  type ExamDetail,
  type ExamQuestion,
  OPTION_LETTERS,
  parseAnswerKey,
  parseKeyText,
  questionProblem,
} from '@kc/shared';
import { API_BASE, ApiError, api } from '../../api/client';
import { Button, Card, Field, Input, Modal, cx, useToast } from '../../components/ui';
import { prepareImage } from '../../lib/examImage';
import { LoadPaperModal } from './LoadPaperModal';

const messageOf = (e: unknown) =>
  e instanceof Error ? e.message : 'Something went wrong. Please try again.';

export function useExamCache(examId: string) {
  const qc = useQueryClient();
  return {
    setExam: (e: ExamDetail) => {
      qc.setQueryData(['exam', examId], e);
      qc.invalidateQueries({ queryKey: ['exams'] });
      qc.invalidateQueries({ queryKey: ['exam-results', examId] });
    },
    setQuestion: (q: ExamQuestion) => {
      qc.setQueryData<ExamDetail>(['exam', examId], (old) => {
        if (!old) return old;
        const questions = old.questions.map((x) => (x.id === q.id ? q : x));
        const readyCount = questions.filter((x) => !questionProblem(x)).length;
        return { ...old, questions, readyCount };
      });
      qc.invalidateQueries({ queryKey: ['exams'] });
      qc.invalidateQueries({ queryKey: ['exam-results', examId] });
    },
  };
}

export function PaperTab({ exam }: { exam: ExamDetail }) {
  const { setExam } = useExamCache(exam.id);
  const [no, setNo] = useState(() => exam.questions.find(questionProblem)?.no ?? 1);
  const [adding, setAdding] = useState(false);
  const [keying, setKeying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loads, setLoads] = useState(0);
  const draft = exam.status === 'draft';
  const q = exam.questions.find((x) => x.no === no) ?? exam.questions[0]!;
  const subjects = useMemo(() => {
    const m = new Map<string, ExamQuestion[]>();
    for (const x of exam.questions) m.set(x.subject, [...(m.get(x.subject) ?? []), x]);
    return [...m];
  }, [exam.questions]);

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[17rem_1fr]">
      <Card className="p-4">
        <div className="space-y-2">
          {draft && (
            <>
              <Button
                variant="secondary"
                size="sm"
                className="w-full"
                onClick={() => setLoading(true)}
              >
                <FileUp className="size-4" /> Load paper file
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="w-full"
                onClick={() => setAdding(true)}
              >
                <Images className="size-4" /> Add many pictures
              </Button>
            </>
          )}
          <Button variant="secondary" size="sm" className="w-full" onClick={() => setKeying(true)}>
            <ClipboardList className="size-4" /> Paste answer key
          </Button>
        </div>
        {subjects.map(([subject, qs]) => (
          <div key={subject} className="mt-4">
            <div className="mb-1.5 flex justify-between text-xs">
              <span className="font-semibold text-ink-2">{subject}</span>
              <span className="num text-muted">
                {qs.filter((x) => !questionProblem(x)).length}/{qs.length}
              </span>
            </div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(2.25rem,1fr))] gap-1">
              {qs.map((x) => {
                const problem = questionProblem(x);
                return (
                  <button
                    key={x.id}
                    aria-label={`Question ${x.no}: ${problem ?? 'ready'}`}
                    title={problem ?? 'Ready'}
                    aria-current={x.no === q.no || undefined}
                    onClick={() => setNo(x.no)}
                    className={cx(
                      'num h-8 rounded-md text-xs font-semibold',
                      !problem
                        ? 'bg-ok-50 text-ok-dark'
                        : x.text || x.imageId || x.answer
                          ? 'bg-warn-50 text-warn'
                          : 'bg-subtle text-muted',
                      x.no === q.no && 'ring-2 ring-brand',
                    )}
                  >
                    {x.no}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        <p className="mt-4 text-xs text-muted">
          Green: ready. Yellow: something is missing. Grey: empty.
        </p>
      </Card>
      <QuestionEditor
        // A loaded paper changes the open question, so the editor starts again from it.
        key={`${q.id}-${loads}`}
        exam={exam}
        q={q}
        onNext={() => setNo(Math.min(q.no + 1, exam.questions.length))}
      />
      {adding && <PicturesModal exam={exam} onClose={() => setAdding(false)} />}
      {loading && (
        <LoadPaperModal
          exam={exam}
          onClose={() => setLoading(false)}
          onLoaded={() => setLoads((n) => n + 1)}
        />
      )}
      {keying && <KeyModal exam={exam} onClose={() => setKeying(false)} onSaved={setExam} />}
    </div>
  );
}

const textarea =
  'w-full rounded-lg border border-line-2 bg-white px-3 py-2 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand-100 disabled:bg-subtle';

function QuestionEditor({
  exam,
  q,
  onNext,
}: {
  exam: ExamDetail;
  q: ExamQuestion;
  onNext: () => void;
}) {
  const { setQuestion } = useExamCache(exam.id);
  const toast = useToast();
  const [text, setText] = useState(q.text);
  const [options, setOptions] = useState(OPTION_LETTERS.map((_, i) => q.options[i] ?? ''));
  const [answer, setAnswer] = useState(q.answer);
  const [solution, setSolution] = useState(q.solution);
  const [chapter, setChapter] = useState(q.chapter);
  const chapters = [
    ...new Set(exam.questions.filter((x) => x.subject === q.subject).map((x) => x.chapter)),
  ].filter(Boolean);
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const locked = exam.status !== 'draft';
  const mcq = q.type === 'mcq';

  // The key can also change from "Paste answer key" while this question is open.
  useEffect(() => setAnswer(q.answer), [q.answer]);

  const save = useMutation({
    mutationFn: () =>
      api.exams.saveQuestion(exam.id, q.id, { text, options, answer, solution, chapter }),
    onSuccess: (saved) => {
      setQuestion(saved);
      setError(null);
    },
    onError: (e) =>
      setError(
        e instanceof ApiError && e.fieldErrors ? Object.values(e.fieldErrors)[0]! : messageOf(e),
      ),
  });
  const picture = useMutation({
    mutationFn: async (f: Blob | null) =>
      api.exams.setImage(exam.id, q.id, f && (await prepareImage(f))),
    onSuccess: (saved) => {
      setQuestion(saved);
      setError(null);
    },
    onError: (e) => setError(messageOf(e)),
  });
  const onPaste = (e: ClipboardEvent) => {
    const f = [...e.clipboardData.files].find((x) => x.type.startsWith('image/'));
    if (!f || locked) return;
    e.preventDefault();
    picture.mutate(f);
  };
  const letters = answer === BONUS ? [] : answer.split(',').filter(Boolean);
  const problem = questionProblem({ ...q, text, options, answer });

  return (
    <div onPaste={onPaste}>
      <Card className="space-y-4 p-5">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-bold">
            Question {q.no}{' '}
            <span className="text-sm font-medium text-muted">
              {q.subject} · {mcq ? 'four options' : 'answer is a number'}
            </span>
          </h2>
        </div>
        {locked && (
          <p className="rounded-lg bg-warn-50 px-3 py-2 text-xs text-warn">
            The exam has started, so the question is fixed. You can still correct the answer. All
            results change with it.
          </p>
        )}
        {q.imageId ? (
          <div className="rounded-xl border border-line p-3">
            <img
              src={`${API_BASE}/exams/${exam.id}/images/${q.imageId}`}
              alt={`Question ${q.no}`}
              className="mx-auto max-h-96"
            />
            {!locked && (
              <div className="mt-2 flex justify-end gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  loading={picture.isPending}
                  onClick={() => file.current?.click()}
                >
                  Replace
                </Button>
                <Button size="sm" variant="danger" onClick={() => picture.mutate(null)}>
                  <Trash2 className="size-4" /> Remove
                </Button>
              </div>
            )}
          </div>
        ) : (
          !locked && (
            <button
              type="button"
              onClick={() => file.current?.click()}
              className="flex w-full flex-col items-center gap-1 rounded-xl border-2 border-dashed border-line-2 p-6 text-sm text-muted hover:border-brand hover:text-brand"
            >
              <ImagePlus className="size-6" />
              {picture.isPending ? 'Adding…' : 'Add a picture of the question'}
              <span className="text-xs">
                or take a screenshot and press Ctrl+V here (Cmd+V on a Mac)
              </span>
            </button>
          )
        )}
        <input
          ref={file}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            if (e.target.files?.[0]) picture.mutate(e.target.files[0]);
            e.target.value = '';
          }}
        />
        <Field label="Question text" htmlFor="q-text" hint="Leave empty if it is in the picture">
          <textarea
            id="q-text"
            rows={3}
            maxLength={4000}
            disabled={locked}
            value={text}
            onChange={(e) => setText(e.target.value)}
            className={textarea}
          />
        </Field>
        {mcq && (
          <div>
            <div className="mb-1 text-xs font-semibold text-ink-2">
              Options <span className="font-normal text-muted">(empty if in the picture)</span>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {OPTION_LETTERS.map((l, i) => (
                <div key={l} className="flex items-center gap-2">
                  <span className="num w-4 text-sm font-semibold text-muted">{l}</span>
                  <Input
                    aria-label={`Option ${l}`}
                    limit={500}
                    disabled={locked}
                    value={options[i]}
                    onChange={(e) => {
                      const v = e.target.value;
                      setOptions((o) => o.map((x, n) => (n === i ? v : x)));
                    }}
                  />
                </div>
              ))}
            </div>
          </div>
        )}
        <div>
          <div className="mb-1 text-xs font-semibold text-ink-2">Right answer *</div>
          <div className="flex flex-wrap items-center gap-2">
            {mcq ? (
              OPTION_LETTERS.map((l) => (
                <button
                  key={l}
                  type="button"
                  aria-pressed={letters.includes(l)}
                  aria-label={`Answer ${l}`}
                  onClick={() => setAnswer(l)}
                  className={cx(
                    'size-10 rounded-lg border text-sm font-bold',
                    letters.includes(l)
                      ? 'border-ok bg-ok text-white'
                      : 'border-line-2 bg-white hover:bg-subtle',
                  )}
                >
                  {l}
                </button>
              ))
            ) : (
              <div className="w-48">
                <Input
                  aria-label="Right answer"
                  placeholder="45 or 2.4 to 2.6"
                  limit={40}
                  disabled={answer === BONUS}
                  value={answer === BONUS ? '' : answer}
                  invalid={!!answer && parseAnswerKey('numerical', answer) === null}
                  onChange={(e) => setAnswer(e.target.value)}
                />
              </div>
            )}
            <label className="ml-2 flex items-center gap-2 text-xs text-muted">
              <input
                type="checkbox"
                className="size-4 accent-brand"
                checked={answer === BONUS}
                onChange={(e) => setAnswer(e.target.checked ? BONUS : '')}
              />
              Question is wrong: full marks to all
            </label>
          </div>
          {letters.length > 1 && (
            <p className="mt-1 text-xs text-muted">
              {letters.join(' or ')} counts as right. Tap one letter to keep only that.
            </p>
          )}
        </div>
        <Field
          label="Chapter"
          htmlFor="q-ch"
          hint="Optional. Shows each student their strong and weak chapters."
        >
          <Input
            id="q-ch"
            list="exam-chapters"
            limit={60}
            value={chapter}
            onChange={(e) => setChapter(e.target.value)}
          />
          <datalist id="exam-chapters">
            {chapters.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </Field>
        <Field
          label="Solution"
          htmlFor="q-sol"
          hint="Optional. Students see it after you release the results."
        >
          <textarea
            id="q-sol"
            rows={2}
            maxLength={4000}
            value={solution}
            onChange={(e) => setSolution(e.target.value)}
            className={textarea}
          />
        </Field>
        {error && (
          <div role="alert" className="rounded-lg bg-bad-50 px-3 py-2 text-sm text-bad">
            {error}
          </div>
        )}
        <div className="flex items-center justify-between gap-3 border-t border-line pt-4">
          <span className={cx('text-xs', problem ? 'text-warn' : 'text-ok-dark')}>
            {problem ?? 'Ready'}
          </span>
          <div className="flex gap-2">
            <Button
              variant="secondary"
              loading={save.isPending}
              onClick={() =>
                save.mutate(undefined, { onSuccess: () => toast(`Question ${q.no} saved`) })
              }
            >
              Save
            </Button>
            <Button
              variant="accent"
              disabled={save.isPending}
              onClick={() => save.mutate(undefined, { onSuccess: onNext })}
            >
              Save & next
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}

/** Many question pictures at once, put into the questions in order of their file names. */
function PicturesModal({ exam, onClose }: { exam: ExamDetail; onClose: () => void }) {
  const { setQuestion } = useExamCache(exam.id);
  const toast = useToast();
  const [files, setFiles] = useState<File[]>([]);
  const [from, setFrom] = useState(
    String(exam.questions.find((q) => !q.imageId && !q.text)?.no ?? 1),
  );
  const [done, setDone] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const start = Number(from);
  const targets = exam.questions.filter((q) => q.no >= start).slice(0, files.length);
  const replaced = targets.filter((q) => q.imageId).length;
  const tooMany = files.length > targets.length;

  const run = async () => {
    setError(null);
    for (const [i, q] of targets.entries()) {
      setDone(i);
      try {
        setQuestion(await api.exams.setImage(exam.id, q.id, await prepareImage(files[i]!)));
      } catch (e) {
        // The rest can be tried again from here.
        setFiles((f) => f.slice(i));
        setFrom(String(q.no));
        setDone(null);
        return setError(`Stopped at question ${q.no} (${files[i]!.name}): ${messageOf(e)}`);
      }
    }
    toast(`${targets.length} pictures added`);
    onClose();
  };

  return (
    <Modal
      open
      onClose={() => done === null && onClose()}
      title="Add many pictures"
      subtitle="One picture for each question"
      footer={
        <Button
          className="flex-1"
          loading={done !== null}
          disabled={!files.length || !targets.length || tooMany}
          onClick={run}
        >
          {done === null ? `Add ${files.length || ''} pictures` : `${done + 1} / ${targets.length}`}
        </Button>
      }
    >
      <div className="space-y-4 text-sm">
        <p className="text-muted">
          Name the files in question order, such as 1.png, 2.png, 3.png. They go into the questions
          in that order.
        </p>
        <input
          type="file"
          aria-label="Pictures"
          accept="image/*"
          multiple
          onChange={(e) =>
            setFiles(
              [...(e.target.files ?? [])].sort((a, b) =>
                a.name.localeCompare(b.name, 'en', { numeric: true }),
              ),
            )
          }
        />
        <Field label="First picture goes to question" htmlFor="p-from">
          <Input id="p-from" digits={3} value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        {files.length > 0 && targets.length > 0 && !tooMany && (
          <p className="rounded-lg bg-brand-50 px-3 py-2 text-brand">
            {files[0]!.name} → question {targets[0]!.no}
            {files.length > 1 && (
              <>
                , up to {files.at(-1)!.name} → question {targets.at(-1)!.no}
              </>
            )}
            .{replaced > 0 && ` ${replaced} existing pictures will be replaced.`}
          </p>
        )}
        {tooMany && (
          <p role="alert" className="rounded-lg bg-bad-50 px-3 py-2 text-bad">
            {files.length} pictures, but only {targets.length} questions from question {from || '?'}
            .
          </p>
        )}
        {error && (
          <p role="alert" className="rounded-lg bg-bad-50 px-3 py-2 text-bad">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

function KeyModal({
  exam,
  onClose,
  onSaved,
}: {
  exam: ExamDetail;
  onClose: () => void;
  onSaved: (e: ExamDetail) => void;
}) {
  const toast = useToast();
  const [text, setText] = useState('');
  const types = useMemo(() => new Map(exam.questions.map((q) => [q.no, q.type])), [exam]);
  const { answers, bad } = useMemo(() => parseKeyText(text, (n) => types.get(n)), [text, types]);
  const m = useMutation({
    mutationFn: () =>
      api.exams.saveKey(
        exam.id,
        [...answers].map(([no, answer]) => ({ no, answer })),
      ),
    onSuccess: (e) => {
      onSaved(e);
      toast(`${answers.size} answers saved`);
      onClose();
    },
  });
  return (
    <Modal
      open
      onClose={onClose}
      title="Paste answer key"
      subtitle="One question on each line"
      footer={
        <Button
          className="flex-1"
          loading={m.isPending}
          disabled={!answers.size || bad.length > 0}
          onClick={() => m.mutate()}
        >
          Save {answers.size || ''} answers
        </Button>
      }
    >
      <textarea
        aria-label="Answer key"
        rows={12}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={'1 B\n2 C\n3 A,C\n21 45\n22 2.4 to 2.6'}
        className={cx(textarea, 'num')}
      />
      <p className="mt-2 text-xs text-muted">
        Question number, a space, then the answer. You can copy two columns from Excel. 1, 2, 3, 4
        also work for A, B, C, D.
      </p>
      {bad.length > 0 && (
        <p role="alert" className="mt-2 rounded-lg bg-bad-50 px-3 py-2 text-sm text-bad">
          Can't read {bad.length === 1 ? 'this line' : `${bad.length} lines`}:{' '}
          {bad.slice(0, 5).join(' | ')}
        </p>
      )}
      {m.isError && (
        <p role="alert" className="mt-2 rounded-lg bg-bad-50 px-3 py-2 text-sm text-bad">
          {messageOf(m.error)}
        </p>
      )}
    </Modal>
  );
}
