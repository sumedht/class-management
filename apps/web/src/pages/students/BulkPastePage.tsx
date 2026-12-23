import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { AlertTriangle, Check, Upload } from 'lucide-react';
import {
  type BulkRow,
  fullName,
  parseBulkRows,
  NAME_MAX,
  TEXT_MAX,
  FEE_DIGITS,
  type StudentInput,
  studentSchema,
} from '@kc/shared';
import { ApiError, api } from '../../api/client';
import { Page } from '../../components/AppShell';
import { Badge, Button, Card, Field, Input, Select, cx, useToast } from '../../components/ui';

const COLUMNS = {
  firstName: 'Name',
  surname: 'Surname',
  rollNo: 'Roll no',
  guardianFirstName: 'Parent name',
  guardianSurname: 'Parent surname',
  parentPhone: 'Parent phone',
  totalFee: 'Total fee',
};
const MAX_ROWS = 500;
/** The same limits as the Add student form. */
const BULK_RULES = {
  firstName: { limit: NAME_MAX },
  surname: { limit: NAME_MAX },
  rollNo: { limit: TEXT_MAX.rollNo },
  guardianFirstName: { limit: NAME_MAX },
  guardianSurname: { limit: NAME_MAX },
  parentPhone: { digits: 10 },
  totalFee: { money: FEE_DIGITS },
};
const SAMPLE = [
  'Atharva Salunkhe KC11B-013 Sunita Salunkhe 9822011223 90000',
  'Riya Thorat KC11B-014 Ramesh Thorat 982205117 90000',
  'Soham Bhagat KC11B-001 Vandana Bhagat 9822033445 90000',
  ' Pawar KC11B-016 Anita Pawar 9822044556 90000',
  'Pallavi Ghule KC11B-017 Suresh Ghule 9822055667 90000',
]
  .join('\n')
  .replaceAll(' ', '\t');

type Row = BulkRow;
type Checked = Row & { status: 'ready' | 'error' | 'duplicate'; problem?: string };

function check(rows: Row[], batchId: string, existing: Set<string>): Checked[] {
  const seen = new Set<string>();
  return rows.map((r) => {
    const roll = r.rollNo.toLowerCase();
    if (roll && (seen.has(roll) || existing.has(roll))) {
      seen.add(roll);
      return { ...r, status: 'duplicate', problem: 'Duplicate roll no' };
    }
    seen.add(roll);
    const res = studentSchema.safeParse({ ...r, batchId, whatsappConsent: true });
    if (!res.success) {
      const issue = res.error.issues[0]!;
      const field = String(issue.path[0]);
      const msg =
        field === 'parentPhone'
          ? `Phone has ${r.parentPhone.replace(/\D/g, '').length} digits`
          : issue.message;
      return { ...r, status: 'error', problem: msg };
    }
    return { ...r, status: 'ready' };
  });
}

export function BulkPastePage() {
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const batches = useQuery({ queryKey: ['batches'], queryFn: api.batches.list });
  const [step, setStep] = useState<1 | 2>(1);
  const [batchId, setBatchId] = useState('');
  const [text, setText] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [editing, setEditing] = useState<number | null>(null);
  const [consent, setConsent] = useState(false);
  const [stepError, setStepError] = useState<string | null>(null);

  const rollNos = useQuery({ queryKey: ['roll-numbers'], queryFn: api.students.rollNumbers });
  const existing = useMemo(
    () => new Set((rollNos.data ?? []).map((r) => r.toLowerCase())),
    [rollNos.data],
  );
  const checked = useMemo(() => check(rows, batchId, existing), [rows, batchId, existing]);
  const ready = checked.filter((r) => r.status === 'ready');
  const errorsCount = checked.filter((r) => r.status === 'error').length;
  const dupCount = checked.filter((r) => r.status === 'duplicate').length;

  const importRows = useMutation({
    mutationFn: () =>
      api.students.importRows(
        ready.map<StudentInput>((r) => ({ ...r, batchId, whatsappConsent: consent })),
      ),
    onSuccess: (saved) => {
      qc.invalidateQueries();
      toast(`Imported ${saved.length} students`, {
        sub: `${checked.length - saved.length} rows skipped`,
      });
      navigate({ to: '/students' });
    },
    onError: (e) =>
      setStepError(e instanceof ApiError ? e.message : 'Import failed. Nothing was saved.'),
  });

  const review = () => {
    const parsed = parseBulkRows(text);
    if (!batchId) return setStepError('Pick the batch to import into.');
    if (parsed.length === 0) return setStepError('Paste at least one row from Excel.');
    if (parsed.length > MAX_ROWS)
      return setStepError(`You pasted ${parsed.length} rows. Import up to ${MAX_ROWS} at a time.`);
    setStepError(null);
    setRows(parsed);
    setStep(2);
  };

  const batchName = batches.data?.find((b) => b.id === batchId)?.name;

  return (
    <Page
      title="Bulk paste from Excel"
      subtitle={`Step ${step} of 2 · ${step === 1 ? 'Paste rows' : 'Review before import'}`}
      back="/students"
    >
      <Card className="max-w-3xl p-5">
        {step === 1 ? (
          <div className="space-y-4">
            <Field label="Import into batch" htmlFor="batch">
              <Select id="batch" value={batchId} onChange={(e) => setBatchId(e.target.value)}>
                <option value="">Pick a batch</option>
                {batches.data?.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label="Rows from Excel"
              htmlFor="rows"
              hint="Copy these columns in order: Name, Surname, Roll no, Parent name, Parent surname, Parent phone, Total fee. Select the cells in Excel, copy, and paste here."
            >
              <textarea
                id="rows"
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={10}
                className="num w-full rounded-lg border border-line-2 p-3 text-xs outline-none focus:border-brand focus:ring-2 focus:ring-brand-100"
                placeholder="Aarav	Patil	KC11A-012	Sunita	Patil	9822012345	90000"
              />
            </Field>
            {import.meta.env.DEV && (
              <button
                type="button"
                className="text-xs font-semibold text-brand"
                onClick={() => setText(SAMPLE)}
              >
                Fill sample rows (demo)
              </button>
            )}
            <label className="flex items-start gap-2 rounded-lg bg-brand-50 p-3 text-sm">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                className="mt-0.5 size-4 accent-brand"
              />
              These parents agreed to receive attendance, fee and result updates on WhatsApp.
            </label>
            {stepError && (
              <div role="alert" className="rounded-lg bg-bad-50 px-3 py-2 text-sm text-bad">
                {stepError}
              </div>
            )}
            <Button onClick={review}>Review rows</Button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="text-sm text-muted">Importing into {batchName}</div>
            <div className="flex flex-wrap gap-2">
              <Badge tone="ok" dot>
                {ready.length} ready
              </Badge>
              <Badge tone="bad" dot>
                {errorsCount} errors
              </Badge>
              <Badge tone="warn" dot>
                {dupCount} duplicate
              </Badge>
            </div>
            <ul className="space-y-2">
              {checked.map((r, i) => (
                <li
                  key={r.line}
                  className={cx(
                    'rounded-xl border p-3',
                    r.status === 'ready'
                      ? 'border-line'
                      : r.status === 'error'
                        ? 'border-bad/30 bg-bad-50/60'
                        : 'border-warn/30 bg-warn-50/60',
                  )}
                >
                  <button
                    type="button"
                    className="flex w-full items-center gap-3 text-left"
                    onClick={() => setEditing(editing === i ? null : i)}
                  >
                    {r.status === 'ready' ? (
                      <Check className="size-4 text-ok" />
                    ) : (
                      <AlertTriangle
                        className={cx('size-4', r.status === 'error' ? 'text-bad' : 'text-warn')}
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold">
                        {fullName(r.firstName, r.surname) || '(no name)'}
                      </div>
                      <div className="num text-xs text-muted">
                        {r.rollNo || '—'} · row {r.line}
                      </div>
                    </div>
                    {r.status === 'ready' ? (
                      <Badge tone="ok">Ready</Badge>
                    ) : (
                      <Badge tone={r.status === 'error' ? 'bad' : 'warn'}>{r.problem}</Badge>
                    )}
                  </button>
                  {editing === i && (
                    <div className="mt-3 grid gap-2 sm:grid-cols-2">
                      {(Object.keys(COLUMNS) as (keyof typeof COLUMNS)[]).map((k) => (
                        <Input
                          key={k}
                          {...BULK_RULES[k]}
                          aria-label={COLUMNS[k]}
                          placeholder={COLUMNS[k]}
                          value={r[k]}
                          onChange={(e) =>
                            setRows((rs) =>
                              rs.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)),
                            )
                          }
                        />
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted">Rows with errors are skipped. Tap a row to fix it.</p>
            {stepError && (
              <div role="alert" className="rounded-lg bg-bad-50 px-3 py-2 text-sm text-bad">
                {stepError}
              </div>
            )}
            <div className="flex gap-3">
              <Button variant="secondary" onClick={() => setStep(1)}>
                Back
              </Button>
              <Button
                variant="accent"
                disabled={ready.length === 0}
                loading={importRows.isPending}
                onClick={() => importRows.mutate()}
              >
                <Upload className="size-4" /> Import {ready.length} students
              </Button>
            </div>
          </div>
        )}
      </Card>
    </Page>
  );
}
