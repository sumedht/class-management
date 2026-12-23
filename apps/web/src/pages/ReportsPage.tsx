import { useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  BookOpen,
  CalendarCheck,
  Download,
  FileSpreadsheet,
  FileText,
  IndianRupee,
  ReceiptText,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import { REPORTS, REPORT_KEYS, type ReportFormat, type ReportKey } from '@kc/shared';
import { ApiError, api } from '../api/client';
import { type SavedFile, downloadReport, warmUpFiles } from '../lib/files';
import { type Range, rangeDates } from '../lib/exportReport';
import { Page } from '../components/AppShell';
import { Pager, usePaged } from '../components/Paging';
import { DateInput } from '../components/DateInput';
import {
  Badge,
  Button,
  Card,
  Chip,
  ErrorState,
  Field,
  ListSkeleton,
  Select,
  useToast,
} from '../components/ui';

type Export = { key: ReportKey; format: ReportFormat; from: string; to: string; batchId?: string };

const ICONS: Record<ReportKey, ReactNode> = {
  fees: <Wallet className="size-5" />,
  dues: <AlertTriangle className="size-5" />,
  attendance: <CalendarCheck className="size-5" />,
  tests: <BookOpen className="size-5" />,
  enquiries: <UserPlus className="size-5" />,
  pnl: <IndianRupee className="size-5" />,
  students: <Users className="size-5" />,
  receipts: <ReceiptText className="size-5" />,
};

export function ReportsPage() {
  const toast = useToast();
  const batches = useQuery({ queryKey: ['batches'], queryFn: api.batches.list });
  const [range, setRange] = useState<Range>('month');
  const [[from, to], setDates] = useState(rangeDates('month'));
  const [batchId, setBatchId] = useState('');
  const qc = useQueryClient();
  const [recent, setPage] = usePaged(['exports'], api.reports.exports, {
    // The Fees and Attendance screens export too.
    staleTime: 0,
  });
  /** The file just made, as a link: Safari may skip a download that starts by itself. */
  const [file, setFile] = useState<SavedFile | null>(null);
  const rangeError = from > to ? 'Start date must be before end date' : null;
  useEffect(warmUpFiles, []);

  const exp = useMutation({
    mutationFn: async ({ key, ...query }: Export) => {
      const table = await api.reports.get(key, query);
      return { rows: table.rows.length, file: await downloadReport(table, query.format) };
    },
    onSuccess: (r) => {
      setFile(r.file);
      setPage(1);
      qc.invalidateQueries({ queryKey: ['exports'] });
      toast(`Saved ${r.file.name}`, {
        sub: `In your Downloads folder${r.rows ? '' : ' (nothing in this range)'}. Not there? Use Download under Recent exports.`,
      });
    },
    onError: (e) =>
      toast(e instanceof ApiError ? e.message : 'Could not make the file. Try again.', {
        tone: 'bad',
      }),
  });

  const run = (key: ReportKey, format: ReportFormat) =>
    exp.mutate({ key, format, from, to, batchId: batchId || undefined });

  return (
    <Page title="Export center" subtitle="Pick a report, set the range, download as Excel or PDF">
      <Card className="mb-5 p-4">
        <div className="grid gap-3 md:grid-cols-[auto_auto_1fr] md:items-end">
          <Field label="Date range" error={rangeError ?? undefined}>
            <div className="flex items-center gap-2">
              <DateInput
                value={from}
                invalid={!!rangeError}
                onChange={(v) => setDates([v, to])}
                aria-label="From"
              />
              <span className="text-muted">–</span>
              <DateInput
                value={to}
                invalid={!!rangeError}
                onChange={(v) => setDates([from, v])}
                aria-label="To"
              />
            </div>
          </Field>
          <Field label="Batch" htmlFor="batch">
            <Select id="batch" value={batchId} onChange={(e) => setBatchId(e.target.value)}>
              <option value="">All batches</option>
              {batches.data?.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex gap-2 overflow-x-auto pb-1 md:pb-2">
            {(
              [
                ['month', 'This month'],
                ['last', 'Last month'],
                ['quarter', 'This quarter'],
                ['fy', 'Financial year'],
              ] as const
            ).map(([v, l]) => (
              <Chip
                key={v}
                active={range === v}
                onClick={() => {
                  setRange(v);
                  setDates(rangeDates(v));
                }}
              >
                {l}
              </Chip>
            ))}
          </div>
        </div>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {REPORT_KEYS.map((key) => {
          const r = REPORTS[key];
          const busy = exp.isPending && exp.variables?.key === key;
          return (
            <Card key={key} className="flex flex-col p-4">
              <span className="grid size-10 place-items-center rounded-lg bg-brand-50 text-brand">
                {ICONS[key]}
              </span>
              <div className="mt-3 font-semibold">{r.name}</div>
              <div className="flex-1 text-xs text-muted">{r.desc}</div>
              <div className="mt-3 flex gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!!rangeError || exp.isPending}
                  loading={busy && exp.variables?.format === 'Excel'}
                  onClick={() => run(key, 'Excel')}
                >
                  <FileSpreadsheet className="size-4" /> Excel
                </Button>
                {r.pdf && (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!!rangeError || exp.isPending}
                    loading={busy && exp.variables?.format === 'PDF'}
                    onClick={() => run(key, 'PDF')}
                  >
                    <FileText className="size-4" /> PDF
                  </Button>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      <Card className="mt-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line p-4">
          <span className="font-semibold">Recent exports</span>
          {file && (
            <a
              href={file.url}
              download={file.name}
              className="inline-flex items-center gap-2 text-xs font-semibold text-brand"
            >
              <Download className="size-4" /> Download {file.name}
            </a>
          )}
        </div>
        {recent.isPending ? (
          <ListSkeleton rows={3} />
        ) : recent.isError ? (
          <ErrorState error={recent.error} onRetry={() => recent.refetch()} />
        ) : recent.data.total === 0 ? (
          <p className="p-4 text-sm text-muted">Nothing exported yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {recent.data.items.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
                <span className="min-w-40 flex-1">
                  {REPORTS[r.key].name}
                  <span className="block text-xs text-muted">{r.subtitle}</span>
                </span>
                <Badge tone={r.format === 'Excel' ? 'ok' : 'bad'}>{r.format}</Badge>
                <span className="text-xs text-muted">
                  {new Date(r.at).toLocaleString('en-IN', {
                    day: 'numeric',
                    month: 'short',
                    hour: 'numeric',
                    minute: '2-digit',
                  })}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  title="Makes the same report again with today's records"
                  disabled={exp.isPending}
                  onClick={() =>
                    exp.mutate({
                      key: r.key,
                      format: r.format,
                      from: r.from,
                      to: r.to,
                      batchId: r.batchId,
                    })
                  }
                >
                  <Download className="size-4" /> Export again
                </Button>
              </li>
            ))}
          </ul>
        )}
        <Pager data={recent.data} onPage={setPage} />
      </Card>
    </Page>
  );
}
