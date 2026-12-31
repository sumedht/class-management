import { useState } from 'react';
import { type ExamDetail, type QuestionType, parseAnswerKey } from '@kc/shared';
import { ApiError, api } from '../../api/client';
import { Button, Modal, useToast } from '../../components/ui';
import { prepareImage } from '../../lib/examImage';
import { useExamCache } from './PaperTab';

interface PaperQuestion {
  subject: string;
  type: QuestionType;
  chapter: string;
  answer: string;
  solution: string;
  /** The question with its options, as a picture in base64. */
  image: string;
}

const str = (v: unknown): v is string => typeof v === 'string';
const slot = (q: { subject: string; type: string }) => `${q.subject.toLowerCase()}|${q.type}`;

/** Reads a KC paper file. Throws a message staff can act on. */
function readPaper(text: string): { name: string; questions: PaperQuestion[] } {
  let p: { format?: unknown; version?: unknown; name?: unknown; questions?: unknown };
  try {
    p = JSON.parse(text);
  } catch {
    throw new Error('This is not a KC paper file.');
  }
  if (p?.format !== 'kc-paper' || p.version !== 1 || !Array.isArray(p.questions))
    throw new Error('This is not a KC paper file.');
  p.questions.forEach((q: Partial<PaperQuestion> | null, i) => {
    const ok =
      q &&
      (q.type === 'mcq' || q.type === 'numerical') &&
      [q.subject, q.chapter, q.answer, q.solution, q.image].every(str) &&
      parseAnswerKey(q.type, q.answer!) !== null;
    if (!ok) throw new Error(`Question ${i + 1} in this file is damaged.`);
  });
  return { name: str(p.name) ? p.name : 'Paper', questions: p.questions };
}

/** Pairs by subject and type, so the order of the subjects in the exam does not matter. */
function pair(exam: ExamDetail, questions: PaperQuestion[]) {
  const left = new Map<string, PaperQuestion[]>();
  for (const q of questions) left.set(slot(q), [...(left.get(slot(q)) ?? []), q]);
  const pairs = exam.questions.map((to) => ({ to, from: left.get(slot(to))?.shift() }));
  const fits = pairs.every((p) => p.from) && [...left.values()].every((l) => !l.length);
  return fits ? pairs.map((p) => ({ to: p.to, from: p.from! })) : null;
}

const toBlob = (base64: string) =>
  new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))]);

/** Fills a draft exam from one paper file: pictures, answers, chapters and solutions. */
export function LoadPaperModal({
  exam,
  onClose,
  onLoaded,
}: {
  exam: ExamDetail;
  onClose: () => void;
  onLoaded: () => void;
}) {
  const { setQuestion } = useExamCache(exam.id);
  const toast = useToast();
  const [paper, setPaper] = useState<ReturnType<typeof readPaper> | null>(null);
  const [done, setDone] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pairs = paper && pair(exam, paper.questions);
  const replaced = exam.questions.filter((q) => q.imageId || q.text).length;

  const choose = async (file: File | undefined) => {
    setPaper(null);
    setError(null);
    if (!file) return;
    try {
      setPaper(readPaper(await file.text()));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'This file could not be read.');
    }
  };

  const run = async () => {
    setError(null);
    for (const [i, { to, from }] of pairs!.entries()) {
      setDone(i);
      try {
        await api.exams.setImage(exam.id, to.id, await prepareImage(toBlob(from.image)));
        setQuestion(
          await api.exams.saveQuestion(exam.id, to.id, {
            text: '',
            options: [],
            chapter: from.chapter,
            answer: from.answer,
            solution: from.solution,
          }),
        );
      } catch (e) {
        setDone(null);
        const why = e instanceof ApiError || e instanceof Error ? e.message : 'Please try again.';
        return setError(`Stopped at question ${to.no}: ${why} Press the button to load it again.`);
      }
    }
    toast(`${pairs!.length} questions loaded`);
    onLoaded();
    onClose();
  };

  return (
    <Modal
      open
      onClose={() => done === null && onClose()}
      title="Load paper file"
      subtitle="Fills in every question, answer and solution"
      footer={
        <Button className="flex-1" loading={done !== null} disabled={!pairs} onClick={run}>
          {done === null ? 'Load paper' : `${done + 1} / ${exam.questions.length}`}
        </Button>
      }
    >
      <div className="space-y-4 text-sm">
        <input
          type="file"
          aria-label="Paper file"
          accept=".json,application/json"
          disabled={done !== null}
          onChange={(e) => choose(e.target.files?.[0])}
        />
        {paper && pairs && (
          <p className="rounded-lg bg-brand-50 px-3 py-2 text-brand">
            {paper.name}: {paper.questions.length} questions.
            {replaced > 0 && ` The ${replaced} questions already in this exam will be replaced.`}
          </p>
        )}
        {paper && !pairs && (
          <p role="alert" className="rounded-lg bg-bad-50 px-3 py-2 text-bad">
            This paper has {paper.questions.length} questions, but its subjects or question types do
            not match this exam. Create the exam with the JEE Main pattern first.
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
