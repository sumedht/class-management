import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import {
  type ExamDetail,
  type ExamKind,
  JEE_MAIN,
  TEXT_MAX,
  examSchema,
  examUpdateSchema,
} from '@kc/shared';
import { ApiError, api } from '../../api/client';
import { DateInput } from '../../components/DateInput';
import { Button, Chip, Field, Input, Modal, Segmented } from '../../components/ui';

type Section = { subject: string; mcq: string; numerical: string };
const asText = (s: (typeof JEE_MAIN.sections)[number]): Section => ({
  subject: s.subject,
  mcq: String(s.mcq),
  numerical: String(s.numerical),
});

/** Creates an exam, or changes the settings of one that has not started. */
export function ExamForm({
  exam,
  onClose,
  onSaved,
}: {
  exam?: ExamDetail;
  onClose: () => void;
  onSaved: (e: ExamDetail) => void;
}) {
  const batches = useQuery({ queryKey: ['batches'], queryFn: api.batches.list });
  const [pattern, setPattern] = useState<'jee' | 'custom'>('jee');
  const [kind, setKind] = useState<ExamKind>(exam?.kind ?? 'full');
  const [name, setName] = useState(exam?.name ?? '');
  const [date, setDate] = useState(exam?.date ?? new Date().toLocaleDateString('en-CA'));
  const [batchIds, setBatchIds] = useState<string[]>(exam?.batchIds ?? []);
  const [duration, setDuration] = useState(String(exam?.durationMin ?? JEE_MAIN.durationMin));
  const [correct, setCorrect] = useState(String(exam?.marksCorrect ?? JEE_MAIN.marksCorrect));
  const [wrongMcq, setWrongMcq] = useState(String(exam?.marksWrongMcq ?? JEE_MAIN.marksWrongMcq));
  const [wrongNum, setWrongNum] = useState(
    String(exam?.marksWrongNumerical ?? JEE_MAIN.marksWrongNumerical),
  );
  const [sections, setSections] = useState<Section[]>(JEE_MAIN.sections.map(asText));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const choose = (p: 'jee' | 'custom') => {
    setPattern(p);
    if (p === 'jee') {
      setKind('full');
      setDuration(String(JEE_MAIN.durationMin));
      setCorrect(String(JEE_MAIN.marksCorrect));
      setWrongMcq(String(JEE_MAIN.marksWrongMcq));
      setWrongNum(String(JEE_MAIN.marksWrongNumerical));
      setSections(JEE_MAIN.sections.map(asText));
    } else {
      setKind('chapter');
      setDuration('60');
      setSections([{ subject: 'Physics', mcq: '20', numerical: '5' }]);
    }
  };

  const settings = {
    kind,
    name,
    date,
    batchIds,
    durationMin: duration,
    marksCorrect: correct,
    marksWrongMcq: wrongMcq,
    marksWrongNumerical: wrongNum,
  };
  const m = useMutation({
    mutationFn: async () =>
      exam
        ? api.exams.update(exam.id, examUpdateSchema.parse(settings))
        : api.exams.create(examSchema.parse({ ...settings, sections })),
    onSuccess: onSaved,
    onError: (e) => {
      if (e instanceof ApiError && e.fieldErrors) setErrors(e.fieldErrors);
      else setFormError(e instanceof ApiError ? e.message : 'Could not save. Please try again.');
    },
  });
  const submit = () => {
    setFormError(null);
    const r = (exam ? examUpdateSchema : examSchema).safeParse({ ...settings, sections });
    if (r.success) {
      setErrors({});
      return m.mutate();
    }
    const next: Record<string, string> = {};
    for (const i of r.error.issues) next[String(i.path[0])] ??= i.message;
    setErrors(next);
  };

  const edit = (i: number, change: Partial<Section>) =>
    setSections((all) => all.map((s, n) => (n === i ? { ...s, ...change } : s)));
  const total = sections.reduce((a, s) => a + Number(s.mcq || 0) + Number(s.numerical || 0), 0);
  const isJee = !exam && pattern === 'jee';

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={exam ? 'Exam settings' : 'New online exam'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="accent" className="flex-1" loading={m.isPending} onClick={submit}>
            {exam ? 'Save' : 'Create & add questions'}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
        {!exam && (
          <div className="col-span-full">
            <Segmented
              value={pattern}
              onChange={choose}
              items={[
                { value: 'jee', label: 'JEE Main full test' },
                { value: 'custom', label: 'My own pattern' },
              ]}
            />
          </div>
        )}
        <div className="col-span-2">
          <Field label="Exam name *" htmlFor="ex-name" error={errors.name}>
            <Input
              id="ex-name"
              limit={TEXT_MAX.test}
              placeholder="JEE Main Mock 1"
              value={name}
              invalid={!!errors.name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
        </div>
        <div className="col-span-2 md:col-span-1">
          <Field label="Date *" htmlFor="ex-date" error={errors.date}>
            <DateInput id="ex-date" value={date} invalid={!!errors.date} onChange={setDate} />
          </Field>
        </div>
        <div className="col-span-full">
          <Field label="Batches *" error={errors.batchIds}>
            <div className="flex flex-wrap gap-2">
              {batches.data?.map((b) => (
                <Chip
                  key={b.id}
                  active={batchIds.includes(b.id)}
                  onClick={() =>
                    setBatchIds((ids) =>
                      ids.includes(b.id) ? ids.filter((x) => x !== b.id) : [...ids, b.id],
                    )
                  }
                >
                  {b.name} · {b.studentCount}
                </Chip>
              ))}
              {batches.data?.length === 0 && (
                <span className="text-sm text-muted">Add a batch first.</span>
              )}
            </div>
          </Field>
        </div>
        {isJee ? (
          <div className="col-span-full rounded-xl bg-brand-50 p-4 text-sm text-ink-2">
            <b className="text-brand">75 questions · 300 marks · 3 hours.</b> Physics, Chemistry and
            Mathematics, each with 20 four-option questions and 5 number questions. +4 for a right
            answer, −1 for a wrong one.
          </div>
        ) : (
          <>
            <div className="col-span-full">
              <Field
                label="Kind of test"
                hint="Students see full tests and chapter tests in separate lists. Toppers come from full tests."
              >
                <div className="flex gap-2">
                  <Chip active={kind === 'full'} onClick={() => setKind('full')}>
                    Full length
                  </Chip>
                  <Chip active={kind === 'chapter'} onClick={() => setKind('chapter')}>
                    Chapter test
                  </Chip>
                </div>
              </Field>
            </div>
            <Field label="Time in minutes *" htmlFor="ex-dur" error={errors.durationMin}>
              <Input
                id="ex-dur"
                digits={3}
                value={duration}
                invalid={!!errors.durationMin}
                onChange={(e) => setDuration(e.target.value)}
              />
            </Field>
            <Field label="Marks if right *" htmlFor="ex-ok" error={errors.marksCorrect}>
              <Input
                id="ex-ok"
                digits={2}
                value={correct}
                invalid={!!errors.marksCorrect}
                onChange={(e) => setCorrect(e.target.value)}
              />
            </Field>
            <div className="hidden md:block" />
            <Field label="Minus if wrong: options" htmlFor="ex-w1" error={errors.marksWrongMcq}>
              <Input
                id="ex-w1"
                digits={2}
                value={wrongMcq}
                invalid={!!errors.marksWrongMcq}
                onChange={(e) => setWrongMcq(e.target.value)}
              />
            </Field>
            <Field
              label="Minus if wrong: numbers"
              htmlFor="ex-w2"
              error={errors.marksWrongNumerical}
            >
              <Input
                id="ex-w2"
                digits={2}
                value={wrongNum}
                invalid={!!errors.marksWrongNumerical}
                onChange={(e) => setWrongNum(e.target.value)}
              />
            </Field>
          </>
        )}
        {!exam && !isJee && (
          <div className="col-span-full space-y-2">
            <div className="grid grid-cols-[1fr_5rem_5rem_2rem] gap-2 text-xs font-semibold text-ink-2">
              <span>Subject</span>
              <span>A–D type</span>
              <span>Number type</span>
              <span />
            </div>
            {sections.map((s, i) => (
              <div key={i} className="grid grid-cols-[1fr_5rem_5rem_2rem] items-center gap-2">
                <Input
                  aria-label={`Subject ${i + 1}`}
                  limit={TEXT_MAX.subject}
                  value={s.subject}
                  onChange={(e) => edit(i, { subject: e.target.value })}
                />
                <Input
                  aria-label={`A–D questions in subject ${i + 1}`}
                  digits={3}
                  value={s.mcq}
                  onChange={(e) => edit(i, { mcq: e.target.value })}
                />
                <Input
                  aria-label={`Number questions in subject ${i + 1}`}
                  digits={3}
                  value={s.numerical}
                  onChange={(e) => edit(i, { numerical: e.target.value })}
                />
                <button
                  type="button"
                  aria-label={`Remove subject ${i + 1}`}
                  disabled={sections.length === 1}
                  onClick={() => setSections((all) => all.filter((_, n) => n !== i))}
                  className="grid size-8 place-items-center rounded text-muted hover:text-bad disabled:opacity-30"
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
            ))}
            {errors.sections && (
              <p role="alert" className="text-xs text-bad">
                {errors.sections}
              </p>
            )}
            <div className="flex items-center justify-between">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() =>
                  setSections((all) => [...all, { subject: '', mcq: '20', numerical: '0' }])
                }
              >
                <Plus className="size-4" /> Add subject
              </Button>
              <span className="num text-xs text-muted">
                {total} questions · {total * Number(correct || 0)} marks
              </span>
            </div>
          </div>
        )}
        {formError && (
          <div
            role="alert"
            className="col-span-full rounded-lg bg-bad-50 px-3 py-2 text-sm text-bad"
          >
            {formError}
          </div>
        )}
      </div>
    </Modal>
  );
}
