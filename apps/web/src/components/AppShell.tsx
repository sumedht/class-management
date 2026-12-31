import { type ReactNode, useEffect, useState } from 'react';
import { Link, Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import {
  Bell,
  BookOpen,
  CalendarCheck,
  ChartColumn,
  ChevronLeft,
  House,
  IndianRupee,
  Layers,
  LayoutGrid,
  LogOut,
  MessageCircle,
  MonitorCheck,
  ReceiptText,
  Search,
  ShieldCheck,
  UserPlus,
  Users,
  Wallet,
  WifiOff,
  X,
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import { useSession } from '../auth/useSession';
import { cx } from './ui';

type NavItem = { to: string; label: string; icon: ReactNode };
const I = 'size-[18px]';

const OWNER_NAV: { section: string; items: NavItem[] }[] = [
  {
    section: 'Daily',
    items: [
      { to: '/', label: 'Dashboard', icon: <House className={I} /> },
      { to: '/attendance', label: 'Attendance', icon: <CalendarCheck className={I} /> },
      { to: '/whatsapp', label: 'WhatsApp Queue', icon: <MessageCircle className={I} /> },
    ],
  },
  {
    section: 'Students & money',
    items: [
      { to: '/students', label: 'Students', icon: <Users className={I} /> },
      { to: '/batches', label: 'Batches', icon: <Layers className={I} /> },
      { to: '/fees', label: 'Fees & Dues', icon: <Wallet className={I} /> },
      { to: '/receipts', label: 'Receipts', icon: <ReceiptText className={I} /> },
    ],
  },
  {
    section: 'Academics',
    items: [
      { to: '/tests', label: 'Tests & Results', icon: <BookOpen className={I} /> },
      { to: '/exams', label: 'Online Exams', icon: <MonitorCheck className={I} /> },
      { to: '/enquiries', label: 'Enquiries', icon: <UserPlus className={I} /> },
    ],
  },
  {
    section: 'Admin',
    items: [
      { to: '/staff', label: 'Staff Access', icon: <ShieldCheck className={I} /> },
      { to: '/finance', label: 'Salary & Expenses', icon: <IndianRupee className={I} /> },
      { to: '/reports', label: 'Reports & Export', icon: <ChartColumn className={I} /> },
    ],
  },
];

const TEACHER_NAV: { section: string; items: NavItem[] }[] = [
  {
    section: 'My batches',
    items: [
      { to: '/batches', label: 'Batch Directory', icon: <Users className={I} /> },
      { to: '/attendance', label: 'Attendance', icon: <CalendarCheck className={I} /> },
      { to: '/tests', label: 'Tests & Results', icon: <BookOpen className={I} /> },
      { to: '/exams', label: 'Online Exams', icon: <MonitorCheck className={I} /> },
    ],
  },
];

const OWNER_TABS: NavItem[] = [
  { to: '/', label: 'Home', icon: <House className="size-5" /> },
  { to: '/students', label: 'Students', icon: <Users className="size-5" /> },
  { to: '/attendance', label: 'Attendance', icon: <CalendarCheck className="size-5" /> },
  { to: '/fees', label: 'Fees', icon: <Wallet className="size-5" /> },
];
const TEACHER_TABS: NavItem[] = [
  { to: '/batches', label: 'Students', icon: <Users className="size-5" /> },
  { to: '/attendance', label: 'Attendance', icon: <CalendarCheck className="size-5" /> },
  { to: '/tests', label: 'Tests', icon: <BookOpen className="size-5" /> },
];

const isActive = (path: string, to: string) =>
  to === '/' ? path === '/' : path === to || path.startsWith(to + '/');

export function useOnline() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

function useLogout() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  return async () => {
    await api.auth.logout();
    qc.clear();
    navigate({ to: '/login' });
  };
}

export function AppShell() {
  const user = useSession()!;
  const path = useRouterState({ select: (s) => s.location.pathname });
  const online = useOnline();
  const [moreOpen, setMoreOpen] = useState(false);
  const logout = useLogout();
  const isOwner = user.role === 'owner';
  const nav = isOwner ? OWNER_NAV : TEACHER_NAV;
  const tabs = isOwner ? OWNER_TABS : TEACHER_TABS;

  useEffect(() => setMoreOpen(false), [path]);

  return (
    <div className="flex min-h-full">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col bg-brand text-white md:flex">
        <div className="mx-5 mt-5 rounded-[10px] bg-white px-3 py-2">
          <img src="/logo.png" alt="Kshirsagar Classes" className="h-8" />
        </div>
        <nav className="mt-4 flex-1 overflow-y-auto px-3">
          {nav.map((g) => (
            <div key={g.section} className="mt-4">
              <div className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-white/55">
                {g.section}
              </div>
              {g.items.map((i) => (
                <Link
                  key={i.to}
                  to={i.to}
                  className={cx(
                    'flex items-center gap-3 rounded-lg px-3 py-2 text-sm',
                    isActive(path, i.to)
                      ? 'bg-white/15 font-semibold'
                      : 'text-white/85 hover:bg-white/10',
                  )}
                >
                  {i.icon}
                  {i.label}
                </Link>
              ))}
            </div>
          ))}
        </nav>
        <div className="m-3 flex items-center gap-3 rounded-xl bg-brand-dark p-3">
          <span className="grid size-8 place-items-center rounded-full bg-accent-50 text-[11px] font-bold text-accent">
            {user.initials}
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold">{user.name}</div>
            <div className="truncate text-xs text-white/60">
              {isOwner ? 'Full access' : `Teacher · ${user.subject ?? ''}`}
            </div>
          </div>
          <button
            aria-label="Sign out"
            onClick={logout}
            className="rounded p-1 text-white/70 hover:text-white"
          >
            <LogOut className="size-4" />
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar isOwner={isOwner} initials={user.initials} />
        {!online && (
          <div className="flex items-center gap-2 bg-warn-50 px-4 py-2 text-sm text-warn md:px-8">
            <WifiOff className="size-4" /> You are offline. Showing saved data; changes will not
            save until you reconnect.
          </div>
        )}
        {!isOwner && (
          <div className="bg-warn-50 px-4 py-2 text-xs text-warn md:hidden">
            Teacher view · fees and parent phone numbers are hidden
          </div>
        )}
        <main className="flex-1 pb-24 md:pb-10">
          <Outlet />
        </main>
      </div>

      {/* Mobile bottom navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-40 flex border-t border-line bg-white pb-[env(safe-area-inset-bottom)] md:hidden">
        {tabs.map((t) => (
          <Link
            key={t.to}
            to={t.to}
            className={cx(
              'flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px]',
              isActive(path, t.to) ? 'font-semibold text-brand' : 'text-muted',
            )}
          >
            {t.icon}
            {t.label}
          </Link>
        ))}
        <button
          onClick={() => setMoreOpen(true)}
          className={cx(
            'flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px]',
            moreOpen ? 'font-semibold text-brand' : 'text-muted',
          )}
        >
          <LayoutGrid className="size-5" />
          More
        </button>
      </nav>

      {moreOpen && (
        <MoreSheet
          onClose={() => setMoreOpen(false)}
          items={nav.flatMap((g) => g.items).filter((i) => !tabs.some((t) => t.to === i.to))}
          onLogout={logout}
        />
      )}
    </div>
  );
}

function TopBar({ isOwner, initials }: { isOwner: boolean; initials: string }) {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  return (
    <header className="sticky top-0 z-30 hidden h-16 items-center gap-4 border-b border-line bg-white/90 px-8 backdrop-blur md:flex">
      <div className="flex-1" />
      <span
        className={cx(
          'rounded-full px-2.5 py-1 text-[11px] font-semibold',
          isOwner ? 'bg-brand-50 text-brand' : 'bg-warn-50 text-warn',
        )}
      >
        ● {isOwner ? 'Owner view' : 'Teacher view'}
      </span>
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          navigate({
            to: isOwner ? '/students' : '/batches',
            search: { q: q.trim() || undefined },
          });
        }}
        className="relative w-72"
      >
        <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          maxLength={50}
          placeholder={isOwner ? 'Search name, roll no or phone' : 'Search name or roll no'}
          className="h-9 w-full rounded-lg border border-line bg-white pl-9 pr-3 text-sm outline-none focus:border-brand"
        />
      </form>
      <button
        aria-label="Notifications"
        className="relative rounded-full p-2 text-ink-2 hover:bg-subtle"
      >
        <Bell className="size-5" />
        <span className="absolute right-2 top-2 size-2 rounded-full bg-bad" />
      </button>
      <span className="grid size-8 place-items-center rounded-full bg-accent-50 text-[11px] font-bold text-accent">
        {initials}
      </span>
    </header>
  );
}

function MoreSheet({
  items,
  onClose,
  onLogout,
}: {
  items: NavItem[];
  onClose: () => void;
  onLogout: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-ink/50 md:hidden" onClick={onClose}>
      <div
        className="w-full rounded-t-2xl bg-white p-5 pb-8"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="More"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-lg font-bold">More</h2>
          <button aria-label="Close" onClick={onClose} className="rounded-full p-1 text-muted">
            <X className="size-5" />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {items.map((i) => (
            <Link
              key={i.to}
              to={i.to}
              className="flex flex-col gap-3 rounded-xl border border-line p-4 text-sm font-medium"
            >
              <span className="grid size-9 place-items-center rounded-lg bg-brand-50 text-brand">
                {i.icon}
              </span>
              {i.label}
            </Link>
          ))}
          <button
            onClick={onLogout}
            className="flex flex-col gap-3 rounded-xl border border-line p-4 text-left text-sm font-medium text-bad"
          >
            <span className="grid size-9 place-items-center rounded-lg bg-bad-50">
              <LogOut className="size-[18px]" />
            </span>
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}

/** Page heading used by every screen. `back` shows a back arrow (mobile-style detail pages). */
export function Page({
  title,
  subtitle,
  actions,
  back,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
  back?: string;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 pt-5 md:px-8 md:pt-7">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-start gap-2">
          {back && (
            <Link
              to={back}
              aria-label="Back"
              className="-ml-1 mt-1 rounded-full p-1 text-ink-2 hover:bg-subtle"
            >
              <ChevronLeft className="size-5" />
            </Link>
          )}
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight">{title}</h1>
            {subtitle && <div className="mt-0.5 text-sm text-muted">{subtitle}</div>}
          </div>
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  );
}
