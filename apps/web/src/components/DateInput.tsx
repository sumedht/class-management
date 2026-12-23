import { type CSSProperties, type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { Input, cx } from './ui';

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => {
  const t = new Date(y, m, d);
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
};
const parts = (v: string) => v.split('-').map(Number) as [number, number, number];
const label = (v: string, month: 'short' | 'long' = 'short') => {
  const [y, m, d] = parts(v);
  return new Date(y, m - 1, d).toLocaleDateString('en-IN', {
    day: 'numeric',
    month,
    year: 'numeric',
  });
};
const MONTHS = Array.from({ length: 12 }, (_, m) =>
  new Date(2026, m, 1).toLocaleDateString('en-IN', { month: 'short' }),
);
const WIDTH = 288;
const HEIGHT = 348;

type Props = {
  id?: string;
  value: string;
  onChange: (v: string) => void;
  min?: string;
  max?: string;
  invalid?: boolean;
  'aria-label'?: string;
};

/**
 * Date field with its own calendar, because the browser's one stays open after a pick in some
 * browsers. Picking a day fills the field and closes the calendar everywhere. Values are YYYY-MM-DD.
 */
function CalendarInput({
  id,
  value,
  onChange,
  min = '2010-01-01',
  max = '2100-12-31',
  invalid,
  'aria-label': ariaLabel,
}: Props) {
  const popId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<CSSProperties>({});
  const today = new Date().toLocaleDateString('en-CA');
  const clamp = (v: string) => (v < min ? min : v > max ? max : v);
  /** The day the arrow keys are on. Its month is the one shown. */
  const [cursor, setCursor] = useState(() => clamp(value || today));
  const [y, m, d] = parts(cursor);

  useEffect(() => {
    if (!open) return;
    pop.current?.querySelector<HTMLElement>('[data-cursor]')?.focus({ preventScroll: true });
  }, [open, cursor]);
  useEffect(() => {
    if (!open) return;
    // The calendar does not follow the page, so it closes when the page moves under it.
    const close = (e: Event) =>
      !pop.current?.contains(e.target as Node) && pop.current?.hidePopover();
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  const beforeOpen = () => {
    const r = button.current!.getBoundingClientRect();
    const below = r.bottom + 4 + HEIGHT <= window.innerHeight;
    setPlace({
      left: Math.max(8, Math.min(r.left, window.innerWidth - WIDTH - 8)),
      top: below ? r.bottom + 4 : Math.max(8, r.top - HEIGHT - 4),
    });
    setCursor(clamp(value || today));
  };
  const pick = (v: string) => {
    onChange(v);
    pop.current?.hidePopover();
    button.current?.focus({ preventScroll: true });
  };
  /** Moves by months and keeps the day where the month has it (31 Jan goes to 28 Feb). */
  const showMonth = (year: number, month: number) =>
    setCursor(clamp(iso(year, month, Math.min(d, new Date(year, month + 1, 0).getDate()))));
  const onKey = (e: KeyboardEvent) => {
    // Escape closes only the calendar, not the form behind it.
    if (e.key === 'Escape') return e.stopPropagation();
    if ((e.target as HTMLElement).tagName === 'SELECT') return;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (!step) return;
    e.preventDefault();
    setCursor(clamp(iso(y, m - 1, d + step)));
  };

  const first = (new Date(y, m - 1, 1).getDay() + 6) % 7; // weeks start on Monday
  const days = new Date(y, m, 0).getDate();
  const thisYear = Number(today.slice(0, 4));
  const from = Math.max(Number(min.slice(0, 4)), Math.min(y, thisYear - 10));
  const to = Math.min(Number(max.slice(0, 4)), Math.max(y, thisYear + 5));
  const years = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const nav = 'rounded-lg p-2 text-ink-2 hover:bg-subtle disabled:opacity-30';
  const select = 'h-8 rounded-lg border border-line-2 bg-white px-1 text-sm font-semibold';

  return (
    <>
      <button
        ref={button}
        id={id}
        type="button"
        popoverTarget={popId}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel && `${ariaLabel}: ${value ? label(value) : 'not set'}`}
        data-value={value}
        className={cx(
          'flex h-10 w-full items-center justify-between gap-1 rounded-lg border bg-white px-3 text-sm outline-none transition focus:border-brand focus:ring-2 focus:ring-brand-100',
          invalid ? 'border-bad' : 'border-line-2',
        )}
      >
        <span className={cx('truncate', !value && 'text-muted')}>
          {value ? label(value) : 'Pick a date'}
        </span>
        <CalendarDays className="size-4 shrink-0 text-muted" />
      </button>
      <div
        ref={pop}
        id={popId}
        popover="auto"
        role="dialog"
        aria-label="Choose a date"
        onBeforeToggle={(e) => e.newState === 'open' && beforeOpen()}
        onToggle={(e) => setOpen(e.newState === 'open')}
        onKeyDown={onKey}
        style={{ ...place, width: WIDTH, right: 'auto', bottom: 'auto', margin: 0 }}
        className="rounded-xl border border-line bg-white p-3 text-ink shadow-xl"
      >
        <div className="mb-2 flex items-center justify-between">
          <button
            type="button"
            aria-label="Previous month"
            className={nav}
            disabled={iso(y, m - 1, 0) < min}
            onClick={() => showMonth(y, m - 2)}
          >
            <ChevronLeft className="size-4" />
          </button>
          <div className="flex gap-1">
            <select
              aria-label="Month"
              className={select}
              value={m - 1}
              onChange={(e) => showMonth(y, Number(e.target.value))}
            >
              {MONTHS.map((x, i) => (
                <option key={x} value={i} disabled={iso(y, i + 1, 0) < min || iso(y, i, 1) > max}>
                  {x}
                </option>
              ))}
            </select>
            <select
              aria-label="Year"
              className={select}
              value={y}
              onChange={(e) => showMonth(Number(e.target.value), m - 1)}
            >
              {years.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </div>
          <button
            type="button"
            aria-label="Next month"
            className={nav}
            disabled={iso(y, m, 1) > max}
            onClick={() => showMonth(y, m)}
          >
            <ChevronRight className="size-4" />
          </button>
        </div>
        <div className="grid grid-cols-7 text-center text-xs text-muted" aria-hidden>
          {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((x, i) => (
            <span key={i} className="py-1">
              {x}
            </span>
          ))}
        </div>
        <div className="grid h-[216px] grid-cols-7 content-start">
          {Array.from({ length: days }, (_, i) => {
            const v = iso(y, m - 1, i + 1);
            const on = v === value;
            return (
              <button
                key={v}
                type="button"
                data-cursor={v === cursor || undefined}
                tabIndex={v === cursor ? 0 : -1}
                aria-label={label(v, 'long')}
                aria-pressed={on}
                disabled={v < min || v > max}
                onClick={() => pick(v)}
                style={i === 0 ? { gridColumnStart: first + 1 } : undefined}
                className={cx(
                  'num h-9 rounded-lg text-sm outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:text-muted/40',
                  on
                    ? 'bg-brand font-semibold text-white'
                    : v === today
                      ? 'font-semibold text-brand enabled:hover:bg-subtle'
                      : 'enabled:hover:bg-subtle',
                )}
              >
                {i + 1}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className="mt-1 w-full rounded-lg py-1 text-sm font-semibold text-brand hover:bg-subtle disabled:opacity-30"
          disabled={today < min || today > max}
          onClick={() => pick(today)}
        >
          Today
        </button>
      </div>
    </>
  );
}

/** Phones and computers from before 2023 cannot open the calendar, so they get the browser's own. */
const NativeInput = ({ onChange, ...rest }: Props) => (
  <Input type="date" {...rest} onChange={(e) => onChange(e.target.value)} />
);

export const DateInput = 'popover' in HTMLElement.prototype ? CalendarInput : NativeInput;
