/** Questions after the test, with the right answer, the solution and a bookmark. */
import { useState } from 'react';
import { ArrowLeft, Bookmark, ChevronLeft, ChevronRight } from 'lucide-react';
import { BONUS, OPTION_LETTERS, type ReviewQuestion, formatSeconds } from '@kc/shared';
import { examRoom } from '../../api/examRoom';
import { Badge, Button, cx } from '../../components/ui';
import { QuestionBody } from './QuestionView';
import { Panel, Pill } from './Shell';

export const verdictLook = {
  correct: 'bg-ok text-white',
  wrong: 'bg-bad text-white',
  skipped: 'border border-line bg-subtle text-ink',
};

export const BackTo = ({ children, onClick }: { children: string; onClick: () => void }) => (
  <button
    onClick={onClick}
    className="flex items-center gap-2 text-sm font-semibold text-muted hover:text-ink"
  >
    <ArrowLeft className="size-4" /> {children}
  </button>
);

type Item = ReviewQuestion & { examName?: string };

export function Solutions({
  title,
  questions,
  start,
  back,
  onBack,
}: {
  title: string;
  questions: Item[];
  /** Id of the question to open first. */
  start?: string;
  back: string;
  onBack: () => void;
}) {
  const [only, setOnly] = useState<'all' | 'correct' | 'wrong' | 'skipped'>('all');
  const [at, setAt] = useState(start ?? questions[0]?.id);
  const [kept, setKept] = useState(
    () => new Set(questions.filter((q) => q.bookmarked).map((q) => q.id)),
  );
  const [failed, setFailed] = useState(false);
  const count = (v: string) => questions.filter((q) => q.verdict === v).length;
  const list = questions.filter((q) => only === 'all' || q.verdict === only);
  const i = Math.max(
    0,
    list.findIndex((q) => q.id === at),
  );
  const q = list[i];
  const toggle = async (id: string) => {
    const on = !kept.has(id);
    const set = (v: boolean) =>
      setKept((s) => {
        const n = new Set(s);
        if (v) n.add(id);
        else n.delete(id);
        return n;
      });
    set(on);
    setFailed(false);
    try {
      await examRoom.bookmark(id, on);
    } catch {
      set(!on);
      setFailed(true);
    }
  };
  return (
    <>
      <BackTo onClick={onBack}>{back}</BackTo>
      <h1 className="font-display text-2xl font-extrabold">{title}</h1>
      <div className="flex flex-wrap gap-3">
        {(
          [
            ['all', `All (${questions.length})`],
            ['correct', `Right (${count('correct')})`],
            ['wrong', `Wrong (${count('wrong')})`],
            ['skipped', `Left (${count('skipped')})`],
          ] as const
        ).map(([k, label]) => (
          <Pill key={k} active={only === k} onClick={() => setOnly(k)}>
            {label}
          </Pill>
        ))}
      </div>
      {!q ? (
        <Panel className="text-center text-sm text-muted">No questions here.</Panel>
      ) : (
        <Panel className="space-y-5">
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <b className="font-display text-lg">Question {q.no}</b>
            <Badge tone={q.verdict === 'correct' ? 'ok' : q.verdict === 'wrong' ? 'bad' : 'muted'}>
              {q.marks > 0 ? `+${q.marks}` : q.marks} marks
            </Badge>
            <span className="text-muted">
              {[q.examName, q.subject, q.chapter, formatSeconds(q.seconds)]
                .filter(Boolean)
                .join(' · ')}
            </span>
            <button
              aria-pressed={kept.has(q.id)}
              aria-label="Bookmark this question"
              title="Bookmark this question"
              onClick={() => void toggle(q.id)}
              className="ml-auto rounded-lg p-2 text-warn hover:bg-subtle"
            >
              <Bookmark className={cx('size-6', kept.has(q.id) && 'fill-current')} />
            </button>
          </div>
          {failed && (
            <p role="alert" className="text-sm text-bad">
              The bookmark was not saved. Check the internet and try again.
            </p>
          )}
          <Review q={q} />
          <div className="flex items-center justify-between border-t border-line pt-4">
            <Button variant="secondary" disabled={!i} onClick={() => setAt(list[i - 1]!.id)}>
              <ChevronLeft className="size-4" /> Previous
            </Button>
            <span className="num text-xs text-muted">
              {i + 1} of {list.length}
            </span>
            <Button
              variant="secondary"
              disabled={i === list.length - 1}
              onClick={() => setAt(list[i + 1]!.id)}
            >
              Next <ChevronRight className="size-4" />
            </Button>
          </div>
        </Panel>
      )}
    </>
  );
}

function Review({ q }: { q: ReviewQuestion }) {
  const right = q.answer.split(',');
  return (
    <div className="space-y-4">
      <QuestionBody q={q} />
      {q.options.length > 0 && (
        <ul className="space-y-2 text-sm">
          {OPTION_LETTERS.map((l, i) => (
            <li
              key={l}
              className={cx(
                'rounded-xl border px-4 py-3',
                right.includes(l)
                  ? 'border-ok bg-ok-50'
                  : q.given === l
                    ? 'border-bad bg-bad-50'
                    : 'border-line',
              )}
            >
              <b className="mr-2">{l}</b> {q.options[i]}
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm">
        Your answer: <b className="num">{q.given ?? 'none'}</b> · Right answer:{' '}
        <b className="num text-ok">
          {q.answer === BONUS ? 'full marks to everyone' : right.join(' or ')}
        </b>
      </p>
      {q.solution && (
        <div className="whitespace-pre-wrap rounded-xl bg-brand-50 p-4 text-sm">
          <b className="block text-brand">Solution</b>
          {q.solution}
        </div>
      )}
    </div>
  );
}
