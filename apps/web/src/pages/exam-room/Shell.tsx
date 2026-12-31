import type { ReactNode } from 'react';
import { BarChart3, FileText, Home, LogOut, User } from 'lucide-react';
import type { ExamRoomState } from '@kc/shared';
import { cx, initials } from '../../components/ui';

export type Tab = 'home' | 'tests' | 'analysis' | 'profile';
const TABS = [
  { key: 'home', label: 'Home', icon: Home },
  { key: 'tests', label: 'Tests', icon: FileText },
  { key: 'analysis', label: 'Analysis', icon: BarChart3 },
  { key: 'profile', label: 'Profile', icon: User },
] as const;

/** The logo has dark letters, so on the dark pages it sits on a light plate. */
export const Logo = ({ className }: { className?: string }) => (
  <img
    src="/logo.png"
    alt="Kshirsagar Classes"
    className={cx('h-10 w-auto self-center rounded-lg bg-[#fff] px-2.5 py-1.5', className)}
  />
);

/** Menu on the left, or at the bottom on a phone. */
export function Shell({
  student,
  tab,
  onTab,
  onLeave,
  children,
}: {
  student: ExamRoomState['student'];
  tab: Tab;
  onTab: (t: Tab) => void;
  onLeave: () => void;
  children: ReactNode;
}) {
  return (
    <div className="exam-dark flex h-full flex-col md:flex-row">
      <aside className="flex shrink-0 items-center gap-4 border-line bg-white p-3 max-md:border-b md:w-72 md:flex-col md:items-stretch md:border-r md:p-5">
        <Logo className="md:h-12 md:self-start" />
        <nav
          aria-label="Menu"
          className="z-10 flex gap-1 max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:justify-around max-md:border-t max-md:border-line max-md:bg-[#17181d] max-md:p-2 md:mt-4 md:flex-col md:gap-2"
        >
          {TABS.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              aria-current={tab === key ? 'page' : undefined}
              onClick={() => onTab(key)}
              className={cx(
                'flex items-center gap-1 rounded-xl px-4 py-2 text-xs font-semibold max-md:flex-col md:gap-4 md:py-3 md:text-base',
                tab === key ? 'bg-brand-50 text-brand' : 'text-muted hover:bg-subtle',
              )}
            >
              <Icon className="size-5" /> {label}
            </button>
          ))}
        </nav>
        <div className="flex min-w-0 flex-1 items-center gap-3 rounded-xl max-md:justify-end md:mt-auto md:flex-none md:bg-canvas md:p-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand text-sm font-bold text-white max-md:hidden">
            {initials(student.name)}
          </span>
          <div className="min-w-0 md:flex-1">
            <div className="truncate text-sm font-bold">{student.name}</div>
            <div className="num truncate text-xs text-muted">{student.rollNo}</div>
          </div>
          <button
            aria-label="Sign out"
            title="Sign out"
            onClick={onLeave}
            className="rounded-lg p-2 text-muted hover:bg-subtle hover:text-ink"
          >
            <LogOut className="size-5" />
          </button>
        </div>
      </aside>
      <main className="min-h-0 flex-1 overflow-y-auto p-4 pb-24 md:p-10">
        <div className="mx-auto max-w-6xl space-y-6">{children}</div>
      </main>
    </div>
  );
}

export const Title = ({ children, sub }: { children: ReactNode; sub?: ReactNode }) => (
  <div>
    <h1 className="font-display text-3xl font-extrabold">{children}</h1>
    {sub && <p className="mt-1.5 text-muted">{sub}</p>}
  </div>
);
export const Panel = ({ className, children }: { className?: string; children: ReactNode }) => (
  <section className={cx('rounded-2xl border border-line bg-white p-5 md:p-6', className)}>
    {children}
  </section>
);
export const Pill = ({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) => (
  <button
    aria-pressed={active}
    onClick={onClick}
    className={cx(
      'whitespace-nowrap rounded-full border px-4 py-2 text-sm font-semibold',
      active
        ? 'border-brand bg-brand text-white'
        : 'border-line-2 bg-white text-ink-2 hover:bg-subtle',
    )}
  >
    {children}
  </button>
);
export const Label = ({ className, children }: { className?: string; children: ReactNode }) => (
  <div className={cx('text-xs font-bold uppercase tracking-wide', className)}>{children}</div>
);
