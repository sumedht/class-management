import { Bookmark, ChevronRight } from 'lucide-react';
import {
  type ChapterStrength,
  type ExamRoomState,
  type RoomHome,
  type RoomTest,
  strengthOf,
} from '@kc/shared';
import { Badge, Button } from '../../components/ui';
import { Label, Panel, Title } from './Shell';

/** One paper asks one or two questions of a chapter, so a label needs a few papers. */
const TESTS_FOR_CHAPTERS = 3;
const GROUPS = [
  ['Good', 'ok'],
  ['Needs improvement', 'warn'],
  ['Weak', 'bad'],
  ['Not yet tested', 'muted'],
] as const;

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};

export function HomeTab({
  state,
  home,
  onStart,
  onTests,
  onChapter,
  onBookmarks,
}: {
  state: ExamRoomState;
  home: RoomHome;
  onStart: (t: RoomTest) => void;
  onTests: () => void;
  onChapter: (c: ChapterStrength) => void;
  onBookmarks: () => void;
}) {
  const open = home.tests.filter((t) => t.phase === 'ready' || t.phase === 'waiting');
  const next = open.find((t) => t.id === state.exam.id) ?? open[0];
  const { gain } = home;
  const results = home.tests.filter((t) => t.marks !== null).length;
  return (
    <>
      <Title
        sub={next ? 'Your next test is waiting.' : 'Look at your last test before the next one.'}
      >
        {greeting()}, {state.student.name.split(' ')[0]}.
      </Title>
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-gradient-to-r from-[#3f38bd] to-[#5b52d8] p-6 text-white">
        <div className="min-w-0">
          <Label>{next ? 'Next test' : 'Keep going'}</Label>
          <h2 className="mt-1 font-display text-2xl font-extrabold">
            {next ? next.name : 'No test is open right now'}
          </h2>
          <p className="mt-1 text-sm text-white/85">
            {next
              ? `${next.questionCount} questions · ${next.durationMin} min`
              : 'Your teacher opens the next one. See what to improve until then.'}
          </p>
        </div>
        <button
          onClick={() => (next ? onStart(next) : onTests())}
          className="flex items-center gap-2 rounded-xl bg-[#17181d] px-6 py-3.5 font-bold hover:bg-[#23252c]"
        >
          {next ? 'Start' : 'My tests'} <ChevronRight className="size-4" />
        </button>
      </section>

      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <Panel className="border-l-4 border-l-ok">
          <Label className="text-ok">Where you can gain the most</Label>
          {gain ? (
            <>
              <h2 className="mt-2 font-display text-xl font-bold">
                {gain.kind === 'blank'
                  ? `You leave about ${gain.questions} ${gain.questions === 1 ? 'question' : 'questions'} empty in every test.`
                  : `About ${gain.questions} of your answers are wrong in every test.`}
              </h2>
              <p className="mt-2 text-sm text-muted">
                {gain.kind === 'blank'
                  ? `You have about ${gain.spareMinutes} minutes to spare.${gain.marks ? ` Using them can add about ${gain.marks} marks.` : ''}`
                  : `They take away about ${gain.marks} marks. Leave a question when you are only guessing.`}
              </p>
              <div className="mt-4 h-3.5 overflow-hidden rounded-full bg-line-2">
                <div className="h-full bg-ok" style={{ width: `${gain.answeredPercent}%` }} />
              </div>
              <div className="mt-2 flex gap-5 text-xs text-ink-2">
                <span>
                  <b className="text-ok">{gain.answeredPercent}%</b> answered
                </span>
                <span>
                  <b>{100 - gain.answeredPercent}%</b> still open
                </span>
              </div>
            </>
          ) : (
            <p className="mt-2 text-sm text-muted">
              {results
                ? 'You answered everything and lost no marks. Very good!'
                : 'This opens after the results of your first test.'}
            </p>
          )}
        </Panel>
        <Panel>
          <h2 className="font-display font-bold">Your summary</h2>
          <div className="mt-4 grid grid-cols-2 divide-x divide-line">
            <div>
              <div className="num text-3xl font-bold">{home.taken}</div>
              <Label className="mt-1 text-muted">Tests taken</Label>
            </div>
            <div className="pl-6">
              <div className="num text-3xl font-bold">{results ? `${home.accuracy}%` : '–'}</div>
              <Label className="mt-1 text-muted">Average accuracy</Label>
            </div>
          </div>
        </Panel>
      </div>

      <section className="space-y-3">
        <h2 className="font-display text-lg font-bold">Chapter strengths</h2>
        <Panel>
          {results < TESTS_FOR_CHAPTERS ? (
            <p className="text-sm text-muted">
              This opens after the results of {TESTS_FOR_CHAPTERS} tests. You have {results}. One
              paper asks only one or two questions from a chapter, so it needs a few tests to be
              fair.
            </p>
          ) : !home.chapters.length ? (
            <p className="text-sm text-muted">
              Your teacher has not added chapter names to the questions yet.
            </p>
          ) : (
            <div className="grid gap-6 sm:grid-cols-2">
              {GROUPS.map(([g, tone]) => {
                const own = home.chapters.filter((c) => strengthOf(c) === g);
                return (
                  own.length > 0 && (
                    <div key={g}>
                      <Badge tone={tone}>{g}</Badge>
                      <ul className="mt-2 text-sm">
                        {own.map((c) => (
                          <li key={c.subject + c.chapter}>
                            <button
                              onClick={() => onChapter(c)}
                              className="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-2 text-left hover:bg-subtle"
                            >
                              <span className="min-w-0 truncate">
                                {c.chapter} <span className="text-xs text-muted">{c.subject}</span>
                              </span>
                              <span className="num shrink-0 text-xs text-muted">
                                {c.attempted ? `${c.correct} of ${c.attempted} right` : '–'}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )
                );
              })}
            </div>
          )}
        </Panel>
      </section>

      <section className="space-y-3">
        <h2 className="font-display text-lg font-bold">Bookmarked questions</h2>
        <Panel className="flex items-center gap-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-warn-50 text-warn">
            <Bookmark className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="font-semibold">
              {home.bookmarks ? `${home.bookmarks} saved for revision` : 'No bookmarks yet'}
            </div>
            {!home.bookmarks && (
              <p className="text-sm text-muted">
                Open the solutions of a test in Analysis and press the bookmark on any question.
              </p>
            )}
          </div>
          {home.bookmarks > 0 && (
            <Button variant="secondary" onClick={onBookmarks}>
              Open
            </Button>
          )}
        </Panel>
      </section>
    </>
  );
}
