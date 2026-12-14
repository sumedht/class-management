/** The institute runs on India time. Calendar days are 'YYYY-MM-DD' strings. */
const TZ = 'Asia/Kolkata';
const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export const isoDay = (d: Date) => fmt.format(d);
export const today = () => isoDay(new Date());

export function addDays(day: string, n: number) {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Whole days from `a` to `b` (positive when b is later). */
export const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86_400_000);

export const monthStart = (day: string) => day.slice(0, 8) + '01';
export function addMonths(day: string, n: number) {
  const d = new Date(day.slice(0, 8) + '01T00:00:00Z');
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
}

/** Financial year label for a day: April to March, e.g. '2026-27'. */
export function financialYear(day: string) {
  const y = Number(day.slice(0, 4));
  const start = Number(day.slice(5, 7)) >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

const stampFmt = new Intl.DateTimeFormat('en-IN', {
  timeZone: TZ,
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});
/** "Today, 9:12 am" / "12 Dec, 6:40 pm" */
export function friendlyStamp(d: Date | null) {
  if (!d) return 'Never';
  const s = stampFmt.format(d);
  return isoDay(d) === today() ? 'Today, ' + s.split(', ')[1] : s;
}
