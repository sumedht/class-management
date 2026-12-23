import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { Ban, Download, MessageCircle, Printer, ReceiptText, Search } from 'lucide-react';
import { TEXT_MAX, voidReason, type Receipt, formatINR } from '@kc/shared';
import { ApiError, api } from '../../api/client';
import { Page } from '../../components/AppShell';
import { type SavedFile, downloadReceiptPdf, warmUpFiles } from '../../lib/files';
import { inWords } from '../../lib/inWords';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Input,
  ListSkeleton,
  Modal,
  cx,
  useToast,
} from '../../components/ui';

const fmt = (d: string) =>
  new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/** Design 07 / M07. `/receipts` shows the list; `/receipts/KC-0587` also shows that receipt. */
export function ReceiptsPage() {
  const params = useParams({ strict: false }) as { receiptNo?: string };
  const [q, setQ] = useState('');
  const list = useQuery({ queryKey: ['receipts', q], queryFn: () => api.receipts.list(q) });
  const selectedNo = params.receiptNo ?? list.data?.[0]?.no;

  return (
    <Page
      title="Receipts"
      subtitle="Numbered receipts, in order"
      back={params.receiptNo ? '/receipts' : undefined}
    >
      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
        <Card className={cx(params.receiptNo && 'hidden lg:block')}>
          <div className="relative border-b border-line p-3">
            <Search className="absolute left-6 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              maxLength={50}
              placeholder="Search receipt, student or roll no"
              className="pl-9"
            />
          </div>
          {list.isPending ? (
            <ListSkeleton />
          ) : list.isError ? (
            <ErrorState error={list.error} onRetry={() => list.refetch()} />
          ) : list.data.length === 0 ? (
            <EmptyState
              icon={<ReceiptText className="size-7" />}
              title={q ? 'No receipts match' : 'No receipts yet'}
              body={q ? undefined : 'Receipts appear here after you record a payment.'}
            />
          ) : (
            <ul className="max-h-[70vh] divide-y divide-line overflow-y-auto">
              {list.data.map((r) => (
                <li key={r.no}>
                  <Link
                    to="/receipts/$receiptNo"
                    params={{ receiptNo: r.no }}
                    className={cx(
                      'flex items-center justify-between p-3 text-sm',
                      r.no === selectedNo
                        ? 'border-l-2 border-brand bg-brand-50'
                        : 'hover:bg-canvas',
                    )}
                  >
                    <div>
                      <div className="num font-semibold text-brand">{r.no}</div>
                      <div className="text-xs text-muted">
                        {r.studentName} · {r.mode}
                      </div>
                    </div>
                    <div className="text-right">
                      <div
                        className={cx('num font-semibold', r.voided && 'text-muted line-through')}
                      >
                        {formatINR(r.amount)}
                      </div>
                      <div className="text-xs text-muted">{fmt(r.date)}</div>
                    </div>
                  </Link>
                </li>
              ))}
              {list.data.length >= 500 && (
                <li className="p-3 text-center text-xs text-muted">
                  Showing the latest 500. Search to find older receipts.
                </li>
              )}
            </ul>
          )}
        </Card>
        <div className={cx(!params.receiptNo && 'hidden lg:block')}>
          {selectedNo && <ReceiptDetail no={selectedNo} />}
        </div>
      </div>
    </Page>
  );
}

function ReceiptDetail({ no }: { no: string }) {
  const toast = useToast();
  const [voiding, setVoiding] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdf, setPdf] = useState<SavedFile | null>(null);
  useEffect(warmUpFiles, []);
  useEffect(() => setPdf(null), [no]);
  const r = useQuery({ queryKey: ['receipts', 'one', no], queryFn: () => api.receipts.get(no) });
  if (r.isPending)
    return (
      <Card>
        <ListSkeleton rows={8} />
      </Card>
    );
  if (r.isError)
    return (
      <Card>
        <ErrorState error={r.error} onRetry={() => r.refetch()} />
      </Card>
    );
  const x = r.data;
  const share = () => {
    const text = `Receipt ${x.no} · ${x.studentName} · ${formatINR(x.amount)} received on ${fmt(x.date)}. Thank you, Kshirsagar Classes`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  };
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-2 print:hidden">
        <Button
          variant="secondary"
          size="sm"
          loading={pdfBusy}
          onClick={async () => {
            setPdfBusy(true);
            try {
              const f = await downloadReceiptPdf(x);
              setPdf(f);
              toast(`Saved ${f.name}`, { sub: 'In your Downloads folder' });
            } catch {
              toast('Could not make the PDF. Try again.', { tone: 'bad' });
            } finally {
              setPdfBusy(false);
            }
          }}
        >
          <Download className="size-4" /> Download PDF
        </Button>
        {pdf && (
          <a
            href={pdf.url}
            download={pdf.name}
            className="inline-flex h-8 items-center rounded-lg px-2 text-xs font-semibold text-brand underline"
          >
            Didn't save? Click here
          </a>
        )}
        <Button variant="secondary" size="sm" onClick={() => window.print()}>
          <Printer className="size-4" /> Print
        </Button>
        <Button variant="whatsapp" size="sm" disabled={x.voided} onClick={share}>
          <MessageCircle className="size-4" /> Share on WhatsApp
        </Button>
        {!x.voided && (
          <Button variant="danger" size="sm" className="ml-auto" onClick={() => setVoiding(true)}>
            <Ban className="size-4" /> Void
          </Button>
        )}
      </div>
      <ReceiptCard r={x} />
      {voiding && <VoidModal r={x} onClose={() => setVoiding(false)} />}
    </div>
  );
}

function ReceiptCard({ r }: { r: Receipt }) {
  const row = (k: string, v: React.ReactNode) => (
    <div className="flex justify-between py-1 text-sm">
      <span className="text-muted">{k}</span>
      <span className="text-right">{v}</span>
    </div>
  );
  return (
    <Card className="relative overflow-hidden border-t-4 border-t-brand p-6">
      {r.voided && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <span className="-rotate-12 rounded-lg border-4 border-bad px-6 py-2 font-display text-5xl font-extrabold text-bad/70">
            VOID
          </span>
        </div>
      )}
      <div className="flex items-start justify-between">
        <div>
          <img src="/logo.png" alt="Kshirsagar Classes" className="h-10" />
          <div className="mt-1 text-xs text-muted">Kshirsagar Classes · JEE & Board coaching</div>
        </div>
        <div className="text-right">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-muted">
            Fee receipt
          </div>
          <div className="num text-lg font-semibold text-brand">{r.no}</div>
        </div>
      </div>
      <div className="mt-5 divide-y divide-line/0">
        {row('Date', fmt(r.date))}
        {row('Student', <span className="font-semibold">{r.studentName}</span>)}
        {row('Roll no', <span className="num">{r.rollNo}</span>)}
        {row('Batch', r.batchName)}
        {row('Installment', r.installmentLabel)}
        {row('Payment mode', `${r.mode}${r.reference ? ' · ref ' + r.reference : ''}`)}
      </div>
      <div className="my-4 flex items-center justify-between rounded-xl bg-ok-50 p-4">
        <div>
          <div className="text-sm font-semibold text-ok-dark">Amount received</div>
          <div className="text-xs text-ok-dark/80">{inWords(r.amount)}</div>
        </div>
        <div className="num text-2xl font-semibold text-ok-dark">{formatINR(r.amount)}</div>
      </div>
      {row('Total course fee', <span className="num">{formatINR(r.totalFee)}</span>)}
      {row('Paid to date', <span className="num">{formatINR(r.paidToDate)}</span>)}
      {row(
        'Balance',
        <span className="num font-semibold text-bad">{formatINR(r.totalFee - r.paidToDate)}</span>,
      )}
      <div className="mt-4 flex justify-between border-t border-dashed border-line pt-3 text-xs text-muted">
        <span>Computer-generated receipt. No signature required.</span>
        <span>Received by: Owner</span>
      </div>
      {r.voided && (
        <div className="mt-3">
          <Badge tone="bad">This receipt was voided</Badge>
          {r.voidReason && <p className="mt-1 text-xs text-muted">Reason: {r.voidReason}</p>}
        </div>
      )}
    </Card>
  );
}

function VoidModal({ r, onClose }: { r: Receipt; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const qc = useQueryClient();
  const toast = useToast();
  const m = useMutation({
    mutationFn: () => api.receipts.void(r.no, reason),
    onSuccess: () => {
      qc.invalidateQueries();
      toast(`Receipt ${r.no} voided`);
      onClose();
    },
    onError: (e) =>
      setErr(
        e instanceof ApiError ? (e.fieldErrors?.reason ?? e.message) : 'Could not void. Try again.',
      ),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={`Void receipt ${r.no}?`}
      subtitle={`${r.studentName} · ${formatINR(r.amount)}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Keep receipt
          </Button>
          <Button
            variant="danger"
            className="flex-1"
            loading={m.isPending}
            onClick={() => {
              const v = voidReason.safeParse(reason);
              if (v.success) m.mutate();
              else setErr(v.error.issues[0]!.message);
            }}
          >
            Void receipt
          </Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-muted">
        The receipt stays in the list marked VOID, and the amount goes back on the student's
        balance. This cannot be undone.
      </p>
      <Field label="Reason *" htmlFor="reason" error={err ?? undefined}>
        <Input
          id="reason"
          limit={TEXT_MAX.reason}
          value={reason}
          invalid={!!err}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. Cheque bounced"
        />
      </Field>
    </Modal>
  );
}
