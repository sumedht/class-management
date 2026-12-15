import type { ReportFormat, ReportKey } from '@kc/shared';
import { api } from '../api/client';
import { downloadReport } from './files';

export type Range = 'month' | 'last' | 'quarter' | 'fy';

const iso = (d: Date) => d.toLocaleDateString('en-CA');
export function rangeDates(r: Range): [string, string] {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  if (r === 'month') return [iso(new Date(y, m, 1)), iso(new Date(y, m + 1, 0))];
  if (r === 'last') return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))];
  if (r === 'quarter') return [iso(new Date(y, m - 2, 1)), iso(new Date(y, m + 1, 0))];
  const fyStart = m >= 3 ? y : y - 1; // Indian FY: April to March
  return [iso(new Date(fyStart, 3, 1)), iso(new Date(fyStart + 1, 2, 31))];
}

/** One-tap export used outside the Export center (fees, attendance screens). */
export async function exportReport(
  key: ReportKey,
  format: ReportFormat,
  opts: { range?: Range; batchId?: string } = {},
) {
  const [from, to] = rangeDates(opts.range ?? 'month');
  const table = await api.reports.get(key, { from, to, format, batchId: opts.batchId });
  return { table, file: await downloadReport(table, format) };
}
