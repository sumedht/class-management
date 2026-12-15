import { useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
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
import {
  REPORTS,
  REPORT_KEYS,
  type ReportFormat,
  type ReportKey,
  type ReportTable,
} from '@kc/shared';
import { ApiError, api } from '../api/client';
import { type SavedFile, downloadReport, warmUpFiles } from '../lib/files';
import { type Range, rangeDates } from '../lib/exportReport';
import { Page } from '../components/AppShell';
import { Badge, Button, Card, Chip, Field, Input, Select, useToast } from '../components/ui';

type Done = {
  key: ReportKey;
  format: ReportFormat;
  at: string;
  rows: number;
  table: ReportTable;
  file: SavedFile;
};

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
  const [recent, setRecent] = useState<Done[]>([]);
  const rangeError = from > to ? 'Start date must be before end date' : null;
  useEffect(warmUpFiles, []);

  const exp = useMutation({
    mutationFn: async ({ key, format }: { key: ReportKey; format: ReportFormat }) => {
      const table = await api.reports.get(key, {
        from,
        to,
        format,
        batchId: batchId || undefined,
      });
      const file = await downloadReport(table, format);
      return { key, format, at: new Date().toISOString(), rows: table.rows.length, table, file };
    },
    onSuccess: (r) => {
      setRecent((x) => [r, ...x].slice(0, 6));
      toast(`Saved ${r.file.name}`, {
        sub: `In your Downloads folder${r.rows ? '' : ' (nothing in this range)'}. Not there? Use Download under Recent exports.`,
      });
    },
    onError: (e) =>
      toast(e instanceof ApiError ? e.message : 'Could not make the file. Try again.', {
        tone: 'bad',
      }),
  });

  return (
    <Page title="Export center" subtitle="Pick a report, set the range, download as Excel or PDF">
      <Card className="mb-5 p-4">
        <div className="grid gap-3 md:grid-cols-[auto_auto_1fr] md:items-end">
          <Field label="Date range" error={rangeError ?? undefined}>
            <div className="flex items-center gap-2">
              <Input
                type="date"
                value={from}
                invalid={!!rangeError}
                onChange={(e) => setDates([e.target.value, to])}
                aria-label="From"
              />
              <span className="text-muted">–</span>
              <Input
                type="date"
                value={to}
                invalid={!!rangeError}
                onChange={(e) => setDates([from, e.target.value])}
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
                  onClick={() => exp.mutate({ key, format: 'Excel' })}
                >
                  <FileSpreadsheet className="size-4" /> Excel
                </Button>
                {r.pdf && (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!!rangeError || exp.isPending}
                    loading={busy && exp.variables?.format === 'PDF'}
                    onClick={() => exp.mutate({ key, format: 'PDF' })}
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
        <div className="border-b border-line p-4 font-semibold">Recent exports</div>
        {recent.length === 0 && !exp.isPending ? (
          <p className="p-4 text-sm text-muted">Nothing exported in this session yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {exp.isPending && (
              <li className="flex items-center gap-3 p-3 text-sm">
                <span className="flex-1">{REPORTS[exp.variables!.key].name}</span>
                <span className="text-xs text-muted">Generating…</span>
              </li>
            )}
            {recent.map((r, i) => (
              <li key={i} className="flex items-center gap-3 p-3 text-sm">
                <span className="flex-1">
                  {REPORTS[r.key].name}
                  <span className="block text-xs text-muted">{r.table.subtitle}</span>
                </span>
                <Badge tone={r.format === 'Excel' ? 'ok' : 'bad'}>{r.format}</Badge>
                <span className="w-20 text-xs text-muted">
                  {new Date(r.at).toLocaleTimeString('en-IN', {
                    hour: 'numeric',
                    minute: '2-digit',
                  })}
                </span>
                <a
                  href={r.file.url}
                  download={r.file.name}
                  className="inline-flex h-8 items-center gap-2 rounded-lg px-3 text-xs font-semibold text-brand hover:bg-brand-50"
                >
                  <Download className="size-4" /> Download
                </a>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </Page>
  );
}
