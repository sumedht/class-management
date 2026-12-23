import {
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Inbox,
  Loader2,
  Lock,
  RefreshCw,
  WifiOff,
  X,
} from 'lucide-react';
import { type TypingRule, fitInput } from '@kc/shared';
import { ApiError } from '../api/client';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

/* ---------------------------------------------------------------- Button */

type Variant = 'primary' | 'accent' | 'secondary' | 'ghost' | 'danger' | 'whatsapp';
const variants: Record<Variant, string> = {
  primary: 'bg-brand text-white hover:bg-brand-dark',
  accent: 'bg-accent text-white hover:bg-accent-light',
  secondary: 'bg-white text-ink border border-line-2 hover:bg-subtle',
  ghost: 'text-brand hover:bg-brand-50',
  danger: 'bg-white text-bad border border-bad/30 hover:bg-bad-50',
  whatsapp: 'bg-wa text-wa-ink hover:brightness-95',
};

export const Button = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: Variant;
    loading?: boolean;
    size?: 'sm' | 'md';
  }
>(({ variant = 'primary', loading, size = 'md', className, children, disabled, ...rest }, ref) => (
  <button
    ref={ref}
    disabled={disabled || loading}
    className={cx(
      'inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition disabled:cursor-not-allowed disabled:opacity-60',
      size === 'sm' ? 'h-8 px-3 text-xs' : 'h-10 px-4 text-sm',
      variants[variant],
      className,
    )}
    {...rest}
  >
    {loading && <Loader2 className="size-4 animate-spin" />}
    {children}
  </button>
));

/* ---------------------------------------------------------------- Card */

export const Card = ({ className, children }: { className?: string; children: ReactNode }) => (
  <div
    className={cx(
      'rounded-xl border border-line bg-white shadow-[0_1px_2px_rgba(15,23,42,0.06)]',
      className,
    )}
  >
    {children}
  </div>
);

export function StatCard({
  label,
  value,
  sub,
  icon,
  tone = 'brand',
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  icon?: ReactNode;
  tone?: 'brand' | 'ok' | 'bad' | 'warn';
}) {
  const tones = {
    brand: 'bg-brand-50 text-brand',
    ok: 'bg-ok-50 text-ok',
    bad: 'bg-bad-50 text-bad',
    warn: 'bg-warn-50 text-warn',
  };
  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="text-xs text-muted">{label}</div>
        {icon && (
          <div className={cx('grid size-8 place-items-center rounded-lg', tones[tone])}>{icon}</div>
        )}
      </div>
      <div className={cx('num mt-1 text-xl font-semibold', tone === 'bad' && 'text-bad')}>
        {value}
      </div>
      {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
    </Card>
  );
}

/* ---------------------------------------------------------------- Badge / Avatar */

type Tone = 'ok' | 'bad' | 'warn' | 'brand' | 'muted' | 'accent';
const badgeTones: Record<Tone, string> = {
  ok: 'bg-ok-50 text-ok-dark',
  bad: 'bg-bad-50 text-bad',
  warn: 'bg-warn-50 text-warn',
  brand: 'bg-brand-50 text-brand',
  muted: 'bg-subtle text-muted',
  accent: 'bg-accent-50 text-accent',
};
export const Badge = ({
  tone = 'muted',
  children,
  dot,
}: {
  tone?: Tone;
  children: ReactNode;
  dot?: boolean;
}) => (
  <span
    className={cx(
      'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold',
      badgeTones[tone],
    )}
  >
    {dot && <span className="size-1.5 rounded-full bg-current" />}
    {children}
  </span>
);

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');

export const Avatar = ({ name, tone = 'brand' }: { name: string; tone?: 'brand' | 'accent' }) => (
  <span
    className={cx(
      'grid size-8 shrink-0 place-items-center rounded-full text-[11px] font-bold',
      tone === 'accent' ? 'bg-accent-50 text-accent' : 'bg-brand-50 text-brand',
    )}
  >
    {initials(name)}
  </span>
);

/* ---------------------------------------------------------------- Form fields */

/** Lets an input tell its field why a key press or paste was refused. */
const FieldNote = createContext<(note: string) => void>(() => {});

export function Field({
  label,
  error,
  hint,
  children,
  htmlFor,
}: {
  label: string;
  error?: string;
  hint?: string;
  children: ReactNode;
  htmlFor?: string;
}) {
  const [note, setNote] = useState('');
  return (
    <div className="space-y-1">
      <label htmlFor={htmlFor} className="block text-xs font-semibold text-ink-2">
        {label}
      </label>
      <FieldNote.Provider value={setNote}>{children}</FieldNote.Provider>
      {note ? (
        <p role="status" className="text-xs text-warn">
          {note}
        </p>
      ) : error ? (
        <p role="alert" className="text-xs text-bad">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-muted">{hint}</p>
      ) : null}
    </div>
  );
}

const inputCls = (invalid?: boolean) =>
  cx(
    'h-10 w-full rounded-lg border bg-white px-3 text-sm outline-none transition placeholder:text-muted/70 focus:border-brand focus:ring-2 focus:ring-brand-100',
    invalid ? 'border-bad focus:border-bad focus:ring-bad-50' : 'border-line-2',
  );

type InputProps = InputHTMLAttributes<HTMLInputElement> & {
  invalid?: boolean;
  /** Digits only, at most this many: 10 for a mobile number. */
  digits?: number;
  /** An amount in rupees with at most this many digits. Commas may be typed. */
  money?: number;
  /** Text of at most this many characters. */
  limit?: number;
};

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ invalid, className, digits, money, limit, onChange, onFocus, onBlur, ...rest }, ref) => {
    const setNote = useContext(FieldNote);
    const last = useRef('');
    const rule: TypingRule | null = digits
      ? { digits }
      : money
        ? { money }
        : limit
          ? { limit }
          : null;
    return (
      <input
        ref={ref}
        aria-invalid={invalid || undefined}
        className={cx(inputCls(invalid), className)}
        {...(digits ? { type: 'tel', inputMode: 'numeric' } : {})}
        {...(money ? { inputMode: 'numeric' } : {})}
        {...rest}
        onFocus={(e) => {
          last.current = e.target.value;
          onFocus?.(e);
        }}
        onBlur={(e) => {
          if (rule) setNote('');
          onBlur?.(e);
        }}
        onChange={(e) => {
          if (rule) {
            const { value, note } = fitInput(last.current, e.target.value, rule);
            setNote(note);
            if (e.target.value !== value) e.target.value = value;
            last.current = value;
          }
          onChange?.(e);
        }}
      />
    );
  },
);

export const Select = forwardRef<
  HTMLSelectElement,
  SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }
>(({ invalid, className, children, ...rest }, ref) => (
  <select
    ref={ref}
    aria-invalid={invalid || undefined}
    className={cx(inputCls(invalid), 'pr-8', className)}
    {...rest}
  >
    {children}
  </select>
));

/* ---------------------------------------------------------------- Tabs / chips */

export function Tabs<T extends string>({
  value,
  onChange,
  items,
}: {
  value: T;
  onChange: (v: T) => void;
  items: { value: T; label: string; count?: number }[];
}) {
  return (
    <div className="flex gap-5 overflow-x-auto border-b border-line" role="tablist">
      {items.map((i) => (
        <button
          key={i.value}
          role="tab"
          aria-selected={value === i.value}
          onClick={() => onChange(i.value)}
          className={cx(
            '-mb-px whitespace-nowrap border-b-2 py-2 text-sm font-medium',
            value === i.value
              ? 'border-brand text-brand'
              : 'border-transparent text-muted hover:text-ink',
          )}
        >
          {i.label}
          {i.count !== undefined && (
            <span className="ml-1.5 rounded-full bg-subtle px-1.5 text-[11px]">{i.count}</span>
          )}
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  items,
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  items: { value: T; label: ReactNode }[];
  className?: string;
}) {
  return (
    <div className={cx('flex rounded-lg bg-subtle p-1', className)}>
      {items.map((i) => (
        <button
          key={i.value}
          type="button"
          onClick={() => onChange(i.value)}
          className={cx(
            'flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition',
            value === i.value ? 'bg-white text-ink shadow-sm' : 'text-muted hover:text-ink',
          )}
        >
          {i.label}
        </button>
      ))}
    </div>
  );
}

export const Chip = ({
  active,
  onClick,
  children,
}: {
  active?: boolean;
  onClick?: () => void;
  children: ReactNode;
}) => (
  <button
    type="button"
    onClick={onClick}
    className={cx(
      'h-8 whitespace-nowrap rounded-full border px-3 text-xs font-medium transition',
      active
        ? 'border-brand bg-brand text-white'
        : 'border-line-2 bg-white text-ink-2 hover:bg-subtle',
    )}
  >
    {children}
  </button>
);

/* ---------------------------------------------------------------- Modal / sheet */

/** Centered modal on desktop, bottom sheet on phones. */
export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink/50 md:items-center"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className={cx(
          'flex max-h-[92vh] w-full flex-col rounded-t-2xl bg-white shadow-xl md:rounded-2xl',
          wide ? 'md:max-w-2xl' : 'md:max-w-md',
        )}
      >
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-line-2 md:hidden" />
        <div className="flex items-start justify-between gap-4 px-5 pt-4">
          <div>
            <h2 className="font-display text-lg font-bold">{title}</h2>
            {subtitle && <div className="text-xs text-muted">{subtitle}</div>}
          </div>
          <button
            aria-label="Close"
            onClick={onClose}
            className="rounded-full p-1 text-muted hover:bg-subtle"
          >
            <X className="size-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex gap-3 border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- States */

export function EmptyState({
  icon,
  title,
  body,
  action,
}: {
  icon?: ReactNode;
  title: string;
  body?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <div className="grid size-16 place-items-center rounded-full bg-brand-50 text-brand">
        {icon ?? <Inbox className="size-7" />}
      </div>
      <h3 className="mt-4 font-display text-lg font-bold">{title}</h3>
      {body && <p className="mt-1 max-w-sm text-sm text-muted">{body}</p>}
      {action && <div className="mt-5 flex flex-col gap-2 sm:flex-row">{action}</div>}
    </div>
  );
}

/** Shows the right message for an API error: offline, no permission, not found, or generic. */
export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const e = error instanceof ApiError ? error : null;
  if (e?.status === 403)
    return <EmptyState icon={<Lock className="size-7" />} title="No access" body={e.message} />;
  if (e?.status === 404)
    return (
      <EmptyState icon={<AlertTriangle className="size-7" />} title="Not found" body={e.message} />
    );
  return (
    <EmptyState
      icon={e?.status === 0 ? <WifiOff className="size-7" /> : <AlertTriangle className="size-7" />}
      title={e?.status === 0 ? 'You are offline' : 'Something went wrong'}
      body={e?.message ?? 'Please try again. If it keeps happening, tell the office.'}
      action={
        onRetry && (
          <Button variant="secondary" onClick={onRetry}>
            <RefreshCw className="size-4" /> Try again
          </Button>
        )
      }
    />
  );
}

export const Skeleton = ({ className }: { className?: string }) => (
  <div className={cx('animate-pulse rounded-lg bg-subtle', className)} />
);

export const ListSkeleton = ({ rows = 6 }: { rows?: number }) => (
  <div className="space-y-3 p-4" aria-busy="true" aria-label="Loading">
    {Array.from({ length: rows }, (_, i) => (
      <div key={i} className="flex items-center gap-3">
        <Skeleton className="size-8 rounded-full" />
        <Skeleton className="h-4 flex-1" />
        <Skeleton className="h-4 w-20" />
      </div>
    ))}
  </div>
);

/* ---------------------------------------------------------------- Toasts */

type Toast = { id: number; text: string; sub?: string; tone: 'ok' | 'bad' };
const ToastCtx = createContext<
  (text: string, opts?: { sub?: string; tone?: 'ok' | 'bad' }) => void
>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, opts?: { sub?: string; tone?: 'ok' | 'bad' }) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, sub: opts?.sub, tone: opts?.tone ?? 'ok' }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-4 md:bottom-6 md:items-end md:px-6">
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            className="pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-xl bg-ink px-4 py-3 text-white shadow-lg"
          >
            {t.tone === 'ok' ? (
              <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-wa" />
            ) : (
              <AlertTriangle className="mt-0.5 size-5 shrink-0 text-red-300" />
            )}
            <div>
              <div className="text-sm font-semibold">{t.text}</div>
              {t.sub && <div className="text-xs text-white/70">{t.sub}</div>}
            </div>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/** Copies server field errors from an ApiError into react-hook-form. */
export function applyFieldErrors(
  err: unknown,
  setError: (name: never, e: { message: string }) => void,
): string | null {
  if (err instanceof ApiError) {
    if (err.fieldErrors) {
      for (const [k, v] of Object.entries(err.fieldErrors)) setError(k as never, { message: v });
      return null;
    }
    return err.message;
  }
  return 'Something went wrong. Please try again.';
}
