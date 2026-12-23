/** Lists show one page of records at a time; the server sends only that page. */
import { useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Paged } from '@kc/shared';
import { cx } from './ui';

declare module '@tanstack/react-router' {
  interface HistoryState {
    /** The page each list on the screen is on, so Back returns to the same page. */
    pages?: Record<string, number>;
  }
}

/**
 * Loads one page of a list. `key` holds the search and filters: when it changes, the list starts
 * again from page 1. Moving between pages keeps the old rows on screen until the new ones arrive.
 */
export function usePaged<T extends Paged<unknown>>(
  key: unknown[],
  load: (page: string) => Promise<T>,
  opts: { enabled?: boolean; staleTime?: number } = {},
) {
  const id = JSON.stringify(key);
  const page = useRouterState({ select: (s) => s.location.state.pages?.[id] }) ?? 1;
  const navigate = useNavigate();
  const query = useQuery({
    queryKey: [...key, { page }],
    queryFn: () => load(String(page)),
    ...opts,
    placeholderData: (previous, from) =>
      from && JSON.stringify(from.queryKey.slice(0, -1)) === id ? previous : undefined,
  });
  const setPage = (n: number) =>
    void navigate({
      to: '.',
      search: true,
      state: (s) => ({ ...s, pages: { ...s.pages, [id]: n } }),
      replace: true,
      resetScroll: false,
    });
  return [query, setPage] as const;
}

/** Page numbers to show: always the first, the last and those around the current one. */
export function pageNumbers(page: number, last: number): (number | null)[] {
  const near = Array.from({ length: last }, (_, i) => i + 1).filter(
    (n) => n === 1 || n === last || Math.abs(n - page) <= 1,
  );
  return near.flatMap((n, i) => (i && n - near[i - 1]! > 1 ? [null, n] : [n]));
}

/** "11–20 of 47" with previous, page numbers and next. Goes under a list. */
export function Pager({
  data,
  onPage,
  className,
}: {
  data: Paged<unknown> | undefined;
  onPage: (page: number) => void;
  className?: string;
}) {
  const ref = useRef<HTMLElement>(null);
  if (!data?.total) return null;
  const { page, pageSize, total } = data;
  const last = Math.ceil(total / pageSize);
  const start = (page - 1) * pageSize + 1;
  const go = (n: number) => {
    onPage(n);
    // On a phone the buttons are far below the first row: go back up to it.
    const list = ref.current?.parentElement;
    if (list && list.getBoundingClientRect().top < 0) list.scrollIntoView({ block: 'start' });
  };
  const button = 'grid h-9 min-w-9 place-items-center rounded-lg px-2 text-sm font-semibold';
  return (
    <nav
      ref={ref}
      aria-label="Pages"
      className={cx(
        'flex flex-wrap items-center justify-between gap-2 border-t border-line p-3',
        className,
      )}
    >
      <span className="num text-xs text-muted" role="status">
        {start}–{Math.min(total, start + pageSize - 1)} of {total}
      </span>
      {last > 1 && (
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Previous page"
            disabled={page === 1}
            onClick={() => go(page - 1)}
            className={cx(button, 'text-ink-2 hover:bg-subtle disabled:opacity-40')}
          >
            <ChevronLeft className="size-4" />
          </button>
          {pageNumbers(page, last).map((n, i) =>
            n === null ? (
              <span key={`gap-${i}`} className="px-1 text-muted">
                …
              </span>
            ) : (
              <button
                key={n}
                type="button"
                aria-label={`Page ${n}`}
                aria-current={n === page ? 'page' : undefined}
                onClick={() => go(n)}
                className={cx(
                  button,
                  'num',
                  n === page ? 'bg-brand text-white' : 'text-ink-2 hover:bg-subtle',
                )}
              >
                {n}
              </button>
            ),
          )}
          <button
            type="button"
            aria-label="Next page"
            disabled={page === last}
            onClick={() => go(page + 1)}
            className={cx(button, 'text-ink-2 hover:bg-subtle disabled:opacity-40')}
          >
            <ChevronRight className="size-4" />
          </button>
        </div>
      )}
    </nav>
  );
}
