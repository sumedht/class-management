import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearch } from '@tanstack/react-router';
import { ChevronLeft, Info, MessageCircle, PartyPopper, Pencil } from 'lucide-react';
import { REMINDERS_ENABLED, formatINR } from '@kc/shared';
import { api } from '../api/client';
import { Page } from '../components/AppShell';
import {
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  ListSkeleton,
  Segmented,
  cx,
} from '../components/ui';

type Lang = 'en' | 'mr';
type Kind = 'absent' | 'fees' | 'attendance';
type Recipient = Awaited<ReturnType<typeof api.whatsapp.queue>>[number];

const TITLES: Record<Kind, string> = {
  absent: 'Send absent alerts',
  fees: 'Send fee reminders',
  attendance: 'Send low-attendance alerts',
};

const today = () => new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long' });

/** Draft wording until the Meta-approved templates exist (plan step D7). */
function message(kind: Kind, lang: Lang, r: Recipient) {
  if (lang === 'mr') {
    if (kind === 'absent')
      return `नमस्कार, आपला पाल्य ${r.studentName} (${r.rollNo}) आज दि. ${today()} रोजी वर्गात गैरहजर होता. कारण कृपया या नंबरवर कळवावे. धन्यवाद, क्षीरसागर क्लासेस`;
    if (kind === 'fees')
      return `नमस्कार, ${r.studentName} (${r.rollNo}) यांची ${formatINR(r.dueAmount)} फी थकीत आहे. कृपया लवकरात लवकर भरावी. धन्यवाद, क्षीरसागर क्लासेस`;
    return `नमस्कार, ${r.studentName} (${r.rollNo}) यांची या महिन्याची उपस्थिती ${r.attendancePct}% आहे, जी ७५% पेक्षा कमी आहे. धन्यवाद, क्षीरसागर क्लासेस`;
  }
  if (kind === 'absent')
    return `Hello, your ward ${r.studentName} (${r.rollNo}) was absent from class today, ${today()}. Please reply to this number with the reason. Thank you, Kshirsagar Classes`;
  if (kind === 'fees')
    return `Hello, a fee of ${formatINR(r.dueAmount)} is overdue for ${r.studentName} (${r.rollNo}). Please pay at the office by cash, UPI or bank transfer. Thank you, Kshirsagar Classes`;
  return `Hello, ${r.studentName}'s (${r.rollNo}) attendance this month is ${r.attendancePct}%, below the required 75%. Thank you, Kshirsagar Classes`;
}

export function WhatsAppQueuePage() {
  if (!REMINDERS_ENABLED)
    return (
      <Page title="WhatsApp Queue" back="/">
        <Card>
          <EmptyState
            icon={<MessageCircle className="size-7" />}
            title="WhatsApp reminders are paused"
            body="No absence, fee or attendance reminder can be sent to any parent. The queue comes back when reminders are turned on again."
          />
        </Card>
      </Page>
    );
  return <Queue />;
}

function Queue() {
  const { kind = 'absent', ids } = useSearch({ from: '/app/whatsapp' });
  const queue = useQuery({
    queryKey: ['wa-queue', kind, ids],
    queryFn: () => api.whatsapp.queue(kind, ids?.split(',').filter(Boolean)),
  });
  const [i, setI] = useState(0);
  const [lang, setLang] = useState<Lang>(() => (localStorage.getItem('kc.waLang') as Lang) ?? 'en');
  const [text, setText] = useState('');
  const [editing, setEditing] = useState(false);
  const [sent, setSent] = useState(0);
  const [skipped, setSkipped] = useState(0);

  const list = queue.data ?? [];
  const current = list[i];
  useEffect(() => {
    if (current) setText(message(kind, lang, current));
    setEditing(false);
  }, [current, kind, lang]);
  useEffect(() => {
    setI(0);
    setSent(0);
    setSkipped(0);
  }, [kind, ids]);

  const next = () => setI((x) => x + 1);
  const send = () => {
    if (!current) return;
    window.open(
      `https://wa.me/91${current.phone}?text=${encodeURIComponent(text)}`,
      '_blank',
      'noopener',
    );
    api.whatsapp.logSend(current.studentId, kind);
    setSent((s) => s + 1);
    next();
  };

  return (
    <Page
      title="WhatsApp Queue"
      subtitle="Opens WhatsApp with the message ready — you just press send"
      back="/"
    >
      <div className="mb-4 flex gap-2">
        {(['absent', 'fees', 'attendance'] as const).map((k) => (
          <Link key={k} to="/whatsapp" search={{ kind: k }}>
            <Button size="sm" variant={k === kind && !ids ? 'primary' : 'secondary'}>
              {k === 'absent' ? 'Absent today' : k === 'fees' ? 'Fee overdue' : 'Attendance < 75%'}
            </Button>
          </Link>
        ))}
      </div>
      <Card className="mx-auto max-w-xl">
        {queue.isPending ? (
          <ListSkeleton rows={4} />
        ) : queue.isError ? (
          <ErrorState error={queue.error} onRetry={() => queue.refetch()} />
        ) : list.length === 0 ? (
          <EmptyState
            title="Nobody to message"
            body="There are no parents in this queue right now."
          />
        ) : !current ? (
          <EmptyState
            icon={<PartyPopper className="size-7" />}
            title="Queue finished"
            body={`${sent} sent · ${skipped} skipped`}
            action={
              <Button variant="secondary" onClick={() => setI(0)}>
                Start again
              </Button>
            }
          />
        ) : (
          <div className="p-5">
            <div className="flex items-center justify-between text-sm">
              <span className="font-display text-lg font-bold">{TITLES[kind]}</span>
              <span className="text-xs text-muted">
                {sent} sent · {skipped} skipped
              </span>
            </div>
            <div className="mt-1 text-sm font-semibold text-ink-2">
              Parent {i + 1} of {list.length}
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-subtle">
              <div
                className="h-full bg-ok transition-all"
                style={{ width: `${(i / list.length) * 100}%` }}
              />
            </div>

            <div className="mt-4 flex items-center gap-3 rounded-xl border border-line p-3">
              <Avatar name={current.studentName} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate font-semibold">{current.studentName}</span>
                  {kind === 'absent' && (
                    <Badge tone="bad" dot>
                      Absent today
                    </Badge>
                  )}
                </div>
                <div className="num text-xs text-muted">
                  {current.rollNo} · {current.batchName}
                </div>
              </div>
              <div className="text-right text-xs">
                <div className="text-muted">To: {current.guardianName}</div>
                <div className="num">+91 {current.phone}</div>
              </div>
            </div>

            {!current.consent && (
              <div role="alert" className="mt-3 rounded-lg bg-warn-50 px-3 py-2 text-sm text-warn">
                This parent has not given WhatsApp consent. Skip, or record consent on the student
                first.
              </div>
            )}

            <div className="mt-4 flex items-center justify-between">
              <span className="text-xs font-semibold text-ink-2">Message language</span>
              <Segmented
                className="w-48"
                value={lang}
                onChange={(v) => {
                  setLang(v);
                  localStorage.setItem('kc.waLang', v);
                }}
                items={[
                  { value: 'en', label: 'English' },
                  { value: 'mr', label: <span className="font-deva">मराठी</span> },
                ]}
              />
            </div>
            <div className="mt-3 rounded-xl border border-ok/30 bg-ok-50/60 p-3">
              <div className="mb-1 text-xs font-semibold text-ink-2">
                Message preview · editable
              </div>
              {editing ? (
                <textarea
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  rows={5}
                  className={cx(
                    'w-full rounded-lg border border-line-2 bg-white p-2 text-sm',
                    lang === 'mr' && 'font-deva',
                  )}
                  maxLength={1000}
                />
              ) : (
                <p className={cx('whitespace-pre-wrap text-sm', lang === 'mr' && 'font-deva')}>
                  {text}
                </p>
              )}
              <div className="mt-1 text-right">
                <button
                  className="inline-flex items-center gap-1 text-xs font-semibold text-brand"
                  onClick={() => setEditing((e) => !e)}
                >
                  <Pencil className="size-3" /> {editing ? 'Done' : 'Edit'}
                </button>
              </div>
            </div>
            {text.trim().length === 0 && (
              <p className="mt-1 text-xs text-bad">Message cannot be empty.</p>
            )}
            <div className="mt-3 flex items-center gap-2 rounded-lg bg-brand-50 px-3 py-2 text-xs text-brand">
              <Info className="size-4" /> Language is saved — switch once and the rest of the queue
              follows.
            </div>

            {list.length > i + 1 && (
              <div className="mt-4 text-xs text-muted">
                <div className="mb-1 font-semibold uppercase tracking-wider">Up next</div>
                {list.slice(i + 1, i + 3).map((r, j) => (
                  <div key={r.studentId} className="flex justify-between py-0.5">
                    <span>
                      {i + j + 2}. {r.studentName}
                    </span>
                    <span className="num">+91 {r.phone}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="mt-5 flex items-center gap-2 border-t border-line pt-4">
              <Button
                variant="secondary"
                disabled={i === 0}
                onClick={() => setI((x) => Math.max(0, x - 1))}
              >
                <ChevronLeft className="size-4" /> Previous
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setSkipped((s) => s + 1);
                  next();
                }}
              >
                Skip
              </Button>
              <Button
                variant="whatsapp"
                className="ml-auto"
                disabled={!current.consent || text.trim().length === 0}
                onClick={send}
              >
                <MessageCircle className="size-4" /> Open WhatsApp & Next
              </Button>
            </div>
          </div>
        )}
      </Card>
    </Page>
  );
}
