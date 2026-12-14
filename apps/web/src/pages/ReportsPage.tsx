import { useState } from 'react';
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
import { api } from '../api/client';
import { Page } from '../components/AppShell';
import { Badge, Button, Card, Chip, Field, Input, Select, useToast } from '../components/ui';

type Range = 'month' | 'last' | 'quarter' | 'fy';
type Export = { report: string; format: 'Excel' | 'PDF'; createdAt: string };

const REPORTS = [
  {
    name: 'Fee collection',
    desc: 'Every payment with receipt no, mode and batch',
    icon: <Wallet className="size-5" />,
    pdf: true,
  },
  {
    name: 'Outstanding dues',
    desc: 'Overdue and upcoming installments per student',
    icon: <AlertTriangle className="size-5" />,
    pdf: true,
  },
  {
    name: 'Attendance register',
    desc: 'Monthly P/A/L grid, % and below-75% list',
    icon: <CalendarCheck className="size-5" />,
    pdf: true,
  },
  {
    name: 'Test results',
    desc: 'Marks, rank and average for each test',
    icon: <BookOpen className="size-5" />,
    pdf: true,
  },
  {
    name: 'Enquiry conversion',
    desc: 'Leads by source, stage and admission rate',
    icon: <UserPlus className="size-5" />,
    pdf: true,
  },
  {
    name: 'Profit & loss',
    desc: 'Fees minus salaries and expenses, by month',
    icon: <IndianRupee className="size-5" />,
    pdf: true,
  },
  {
    name: 'Student master list',
    desc: 'Roll no, batch, parent contact, fee plan',
    icon: <Users className="size-5" />,
    pdf: false,
  },
  {
    name: 'Receipt register',
    desc: 'Numbered receipt log for your CA',
    icon: <ReceiptText className="size-5" />,
    pdf: true,
  },
];

const iso = (d: Date) => d.toLocaleDateString('en-CA');
function rangeDates(r: Range): [string, string] {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  if (r === 'month') return [iso(new Date(y, m, 1)), iso(new Date(y, m + 1, 0))];
  if (r === 'last') return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))];
  if (r === 'quarter') return [iso(new Date(y, m - 2, 1)), iso(new Date(y, m + 1, 0))];
  const fyStart = m >= 3 ? y : y - 1; // Indian FY: April to March
  return [iso(new Date(fyStart, 3, 1)), iso(new Date(fyStart + 1, 2, 31))];
}

export function ReportsPage() {
  const toast = useToast();
  const batches = useQuery({ queryKey: ['batches'], queryFn: api.batches.list });
  const [range, setRange] = useState<Range>('month');
  const [[from, to], setDates] = useState(rangeDates('month'));
  const [batchId, setBatchId] = useState('');
  const [recent, setRecent] = useState<Export[]>([]);
  const rangeError = from > to ? 'Start date must be before end date' : null;

  const exp = useMutation({
    mutationFn: ({ report, format }: { report: string; format: 'Excel' | 'PDF' }) =>
      api.reports.export(report, format),
    onSuccess: (r) => {
      setRecent((x) => [r, ...x].slice(0, 6));
      toast(`${r.format} ready · ${r.report}`, {
        sub: 'Download will work once the server is connected',
      });
    },
    onError: () => toast('Export failed. Try again.', { tone: 'bad' }),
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
        {REPORTS.map((r) => (
          <Card key={r.name} className="flex flex-col p-4">
            <span className="grid size-10 place-items-center rounded-lg bg-brand-50 text-brand">
              {r.icon}
            </span>
            <div className="mt-3 font-semibold">{r.name}</div>
            <div className="flex-1 text-xs text-muted">{r.desc}</div>
            <div className="mt-3 flex gap-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={!!rangeError}
                onClick={() => exp.mutate({ report: r.name, format: 'Excel' })}
              >
                <FileSpreadsheet className="size-4" /> Excel
              </Button>
              {r.pdf && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!!rangeError}
                  onClick={() => exp.mutate({ report: r.name, format: 'PDF' })}
                >
                  <FileText className="size-4" /> PDF
                </Button>
              )}
            </div>
          </Card>
        ))}
      </div>

      <Card className="mt-5">
        <div className="border-b border-line p-4 font-semibold">Recent exports</div>
        {recent.length === 0 && !exp.isPending ? (
          <p className="p-4 text-sm text-muted">Nothing exported in this session yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {exp.isPending && (
              <li className="flex items-center gap-3 p-3 text-sm">
                <span className="flex-1">{exp.variables?.report}</span>
                <span className="text-xs text-muted">Generating…</span>
              </li>
            )}
            {recent.map((r, i) => (
              <li key={i} className="flex items-center gap-3 p-3 text-sm">
                <span className="flex-1">{r.report}</span>
                <Badge tone={r.format === 'Excel' ? 'ok' : 'bad'}>{r.format}</Badge>
                <span className="w-24 text-xs text-muted">
                  {new Date(r.createdAt).toLocaleTimeString('en-IN', {
                    hour: 'numeric',
                    minute: '2-digit',
                  })}
                </span>
                <Button size="sm" variant="ghost" disabled>
                  <Download className="size-4" /> Download
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </Page>
  );
}
