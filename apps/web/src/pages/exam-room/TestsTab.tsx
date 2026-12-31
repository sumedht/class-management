import { useState } from 'react';
import { ChevronRight, Hourglass, LayoutGrid, Play, Search, Trophy, X } from 'lucide-react';
import { type ExamKind, PAGE_SIZE, type RoomHome, type RoomTest } from '@kc/shared';
import { Pager } from '../../components/Paging';
import { cx } from '../../components/ui';
import { Label, Panel, Pill, Title } from './Shell';

export const monthName = (m: string, year = false) =>
  new Date(`${m}-01T00:00:00`).toLocaleDateString('en-IN', {
    month: 'long',
    ...(year ? { year: 'numeric' } : {}),
  });

export function TestsTab({
  home,
  onStart,
  onAnalysis,
  onToppers,
}: {
  home: RoomHome;
  onStart: (t: RoomTest) => void;
  onAnalysis: (id: string) => void;
  onToppers: () => void;
}) {
  const [kind, setKind] = useState<ExamKind>('full');
  const [show, setShow] = useState<'all' | 'no' | 'yes'>('all');
  const [find, setFind] = useState('');
  const [page, setPage] = useState(1);
  const own = home.tests.filter((t) => t.kind === kind);
  const did = (t: RoomTest) => t.phase === 'submitted';
  const list = own.filter(
    (t) =>
      (show === 'all' || did(t) === (show === 'yes')) &&
      t.name.toLowerCase().includes(find.trim().toLowerCase()),
  );
  const pick = <T,>(set: (v: T) => void, v: T) => {
    set(v);
    setPage(1);
  };
  return (
    <>
      <Title sub="Practice on the real exam screen">Tests</Title>
      <div className="flex gap-3">
        <Pill active={kind === 'full'} onClick={() => pick(setKind, 'full')}>
          Full length
        </Pill>
        <Pill active={kind === 'chapter'} onClick={() => pick(setKind, 'chapter')}>
          Chapter test
        </Pill>
      </div>
      {kind === 'full' && home.topperMonth && (
        <section className="flex flex-wrap items-center gap-4 rounded-2xl border border-warn/40 bg-warn-50 p-5">
          <span className="grid size-13 place-items-center rounded-xl bg-canvas text-warn">
            <Trophy className="size-6" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-display font-bold">{monthName(home.topperMonth)} toppers</h2>
            <p className="text-sm text-warn">Full length tests · top 50</p>
          </div>
          <button
            onClick={onToppers}
            className="flex items-center gap-2 rounded-xl border border-line-2 bg-canvas px-4 py-2.5 text-sm font-bold text-warn hover:bg-subtle"
          >
            See toppers <ChevronRight className="size-4" />
          </button>
        </section>
      )}
      <div className="flex flex-wrap gap-3">
        <Pill active={show === 'all'} onClick={() => pick(setShow, 'all')}>
          All ({own.length})
        </Pill>
        <Pill active={show === 'no'} onClick={() => pick(setShow, 'no')}>
          Not attempted ({own.filter((t) => !did(t)).length})
        </Pill>
        <Pill active={show === 'yes'} onClick={() => pick(setShow, 'yes')}>
          Attempted ({own.filter(did).length})
        </Pill>
      </div>
      <label className="flex items-center gap-3 rounded-2xl border border-line bg-white px-5 py-3.5 focus-within:border-brand-200">
        <Search className="size-5 text-muted" />
        <input
          aria-label="Search test"
          placeholder="Search test"
          value={find}
          maxLength={60}
          onChange={(e) => pick(setFind, e.target.value)}
          className="w-full bg-transparent outline-none placeholder:text-muted"
        />
      </label>
      <div className="space-y-4">
        {list.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((t) => (
          <TestCard key={t.id} t={t} onStart={onStart} onAnalysis={onAnalysis} />
        ))}
        {!list.length && (
          <Panel className="text-center text-sm text-muted">
            {own.length ? 'No test matches.' : 'No tests here yet.'}
          </Panel>
        )}
        <Pager
          data={{ items: [], page, pageSize: PAGE_SIZE, total: list.length }}
          onPage={setPage}
          className="border-t-0"
        />
      </div>
    </>
  );
}

function TestCard({
  t,
  onStart,
  onAnalysis,
}: {
  t: RoomTest;
  onStart: (t: RoomTest) => void;
  onAnalysis: (id: string) => void;
}) {
  const open = t.phase === 'ready' || t.phase === 'waiting';
  const chip = 'num rounded-full border border-line-2 bg-canvas px-3 py-1 text-xs text-ink-2';
  const action = (label: string, tone: string, icon: React.ReactNode, onClick?: () => void) => (
    <button
      disabled={!onClick}
      aria-label={`${label}: ${t.name}`}
      onClick={onClick}
      className="group flex w-20 shrink-0 flex-col items-center gap-2 text-xs font-bold"
    >
      <span
        className={cx(
          'grid size-14 place-items-center rounded-2xl group-enabled:hover:brightness-125',
          tone,
        )}
      >
        {icon}
      </span>
      {label}
    </button>
  );
  return (
    <Panel className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <Label className={t.phase === 'submitted' ? 'text-ok' : 'text-muted'}>
          {t.phase === 'submitted'
            ? '✓ Attempted'
            : t.phase === 'missed'
              ? 'Missed'
              : 'Not attempted'}
        </Label>
        <h2 className="mt-1.5 truncate font-display text-lg font-bold">{t.name}</h2>
        <p className="mt-0.5 text-sm text-muted">
          {t.kind === 'full' ? 'Full mock test' : 'Chapter test'} ·{' '}
          {new Date(`${t.date}T00:00:00`).toLocaleDateString('en-IN', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
          })}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <span className={chip}>{t.questionCount} questions</span>
          <span className={chip}>{t.durationMin} min</span>
          {t.marks !== null && (
            <span className={chip}>
              {t.marks} / {t.maxMarks} marks
            </span>
          )}
        </div>
      </div>
      {t.marks !== null
        ? action('Analysis', 'bg-brand-50 text-brand', <LayoutGrid className="size-6" />, () =>
            onAnalysis(t.id),
          )
        : open
          ? action(
              t.phase === 'ready' ? 'Ready' : 'Open',
              'bg-ok-50 text-ok',
              <Play className="size-6 fill-current" />,
              () => onStart(t),
            )
          : t.phase === 'submitted'
            ? action('Result later', 'bg-subtle text-muted', <Hourglass className="size-6" />)
            : action('Closed', 'bg-subtle text-muted', <X className="size-6" />)}
    </Panel>
  );
}
