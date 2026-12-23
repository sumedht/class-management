/** Lists are read from the database one page (PAGE_SIZE rows) at a time. */
import { PAGE_SIZE, type Paged } from '@kc/shared';

/**
 * Counts every matching row, then loads only the rows of the page asked for. A page past the end
 * (for example after the last row on it was deleted) gives the last page instead of nothing.
 */
export async function paged<T>(
  asked: unknown,
  count: Promise<number>,
  load: (limit: number, offset: number) => Promise<T[]>,
): Promise<Paged<T>> {
  const total = await count;
  const last = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const n = /^\d{1,9}$/.test(String(asked)) ? Number(asked) : 1;
  const page = Math.min(Math.max(1, n), last);
  const items = total ? await load(PAGE_SIZE, (page - 1) * PAGE_SIZE) : [];
  return { items, total, page, pageSize: PAGE_SIZE };
}

/** A search text as an ILIKE pattern, or null when there is nothing to search for. */
export function likeOf(q: string | undefined) {
  const t = q?.trim();
  return t ? `%${t.replace(/[\\%_]/g, (c) => '\\' + c)}%` : null;
}
