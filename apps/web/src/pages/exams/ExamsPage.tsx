import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { MonitorCheck, Plus } from 'lucide-react';
import type { ExamSummary } from '@kc/shared';
import { api } from '../../api/client';
import { Page } from '../../components/AppShell';
import { Pager, usePaged } from '../../components/Paging';
import { Badge, Button, Card, EmptyState, ErrorState, ListSkeleton } from '../../components/ui';
import { ExamForm } from './ExamForm';

export function ExamStatusBadge({ e }: { e: ExamSummary }) {
  if (e.status === 'live')
    return (
      <Badge tone="ok" dot>
        Running now
      </Badge>
    );
  if (e.status === 'ended')
    return e.resultsReleased ? (
      <Badge tone="brand">Results out</Badge>
    ) : (
      <Badge tone="accent">Ended</Badge>
    );
  return e.readyCount === e.questionCount ? (
    <Badge tone="brand">Ready to start</Badge>
  ) : (
    <Badge tone="warn">
      {e.readyCount} / {e.questionCount} questions ready
    </Badge>
  );
}

export function ExamsPage() {
  const [exams, setPage] = usePaged(['exams', 'list'], api.exams.list);
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();
  const qc = useQueryClient();
  return (
    <Page
      title="Online Exams"
      subtitle="Computer-based mock tests for your lab, marked automatically"
      actions={
        <Button variant="accent" onClick={() => setCreating(true)}>
          <Plus className="size-4" /> New exam
        </Button>
      }
    >
      <Card>
        {exams.isPending ? (
          <ListSkeleton />
        ) : exams.isError ? (
          <ErrorState error={exams.error} onRetry={() => exams.refetch()} />
        ) : exams.data.total === 0 ? (
          <EmptyState
            icon={<MonitorCheck className="size-7" />}
            title="No online exams yet"
            body="Create one, add the questions and answer key, then print a PIN slip for each student."
            action={<Button onClick={() => setCreating(true)}>New exam</Button>}
          />
        ) : (
          <ul className="divide-y divide-line">
            {exams.data.items.map((e) => (
              <li key={e.id}>
                <Link
                  to="/exams/$examId"
                  params={{ examId: e.id }}
                  className="flex items-center gap-3 p-4 hover:bg-canvas"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold">{e.name}</div>
                    <div className="truncate text-xs text-muted">
                      {new Date(e.date + 'T00:00:00').toLocaleDateString('en-IN', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                      })}{' '}
                      · {e.batchNames.join(', ')} · {e.students} students
                    </div>
                  </div>
                  <ExamStatusBadge e={e} />
                </Link>
              </li>
            ))}
          </ul>
        )}
        <Pager data={exams.data} onPage={setPage} />
      </Card>
      {creating && (
        <ExamForm
          onClose={() => setCreating(false)}
          onSaved={(e) => {
            qc.invalidateQueries({ queryKey: ['exams'] });
            qc.setQueryData(['exam', e.id], e);
            navigate({ to: '/exams/$examId', params: { examId: e.id } });
          }}
        />
      )}
    </Page>
  );
}
