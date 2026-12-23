import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { EyeOff, Search } from 'lucide-react';
import { api } from '../../api/client';
import { useSession } from '../../auth/useSession';
import { Page } from '../../components/AppShell';
import { Pager, usePaged } from '../../components/Paging';
import {
  Avatar,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  ListSkeleton,
  Tabs,
} from '../../components/ui';

/** Design M03c: teacher's restricted directory of their own batches. */
export function BatchDirectoryPage() {
  const user = useSession();
  const search = useSearch({ from: '/app/batches' });
  const navigate = useNavigate({ from: '/batches' });
  const [q, setQ] = useState(search.q ?? '');
  const batches = useQuery({ queryKey: ['batches'], queryFn: api.batches.list });
  const batchId = search.batch ?? batches.data?.[0]?.id;
  const [students, setPage] = usePaged(
    ['students', batchId, search.q],
    (page) => api.students.list({ batchId, q: search.q, page }),
    { enabled: !!batchId },
  );
  useEffect(() => setQ(search.q ?? ''), [search.q]);

  const batch = batches.data?.find((b) => b.id === batchId);

  return (
    <Page
      title="Batch Directory"
      subtitle={batch ? `${batch.name} · ${batch.studentCount} students` : undefined}
    >
      {user?.role === 'teacher' && (
        <div className="mb-4 hidden items-center gap-2 rounded-lg bg-warn-50 px-3 py-2 text-sm text-warn md:flex">
          <EyeOff className="size-4" /> Teacher view · fees and parent phone numbers are hidden
        </div>
      )}
      {batches.isError ? (
        <Card>
          <ErrorState error={batches.error} onRetry={() => batches.refetch()} />
        </Card>
      ) : batches.data?.length === 0 ? (
        <Card>
          <EmptyState
            title="No batches assigned yet"
            body="Ask the owner to assign you to a batch in Staff Access."
          />
        </Card>
      ) : (
        <>
          {batches.data && (
            <Tabs
              value={batchId ?? ''}
              onChange={(v) => navigate({ search: (s) => ({ ...s, batch: v }) })}
              items={batches.data.map((b) => ({
                value: b.id,
                label: b.name,
                count: b.studentCount,
              }))}
            />
          )}
          <form
            role="search"
            className="relative my-4"
            onSubmit={(e) => {
              e.preventDefault();
              navigate({ search: (s) => ({ ...s, q: q.trim() || undefined }) });
            }}
          >
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              maxLength={50}
              placeholder="Search name or roll no"
              className="pl-9"
            />
          </form>
          <Card>
            {students.isPending ? (
              <ListSkeleton />
            ) : students.isError ? (
              <ErrorState error={students.error} onRetry={() => students.refetch()} />
            ) : students.data.total === 0 ? (
              <EmptyState
                icon={<Search className="size-7" />}
                title={search.q ? 'No students match' : 'No students in this batch'}
                body={search.q ? `Nothing found for "${search.q}".` : undefined}
                action={
                  search.q && (
                    <Button
                      variant="secondary"
                      onClick={() => navigate({ search: (s) => ({ ...s, q: undefined }) })}
                    >
                      Clear search
                    </Button>
                  )
                }
              />
            ) : (
              <ul className="divide-y divide-line">
                {students.data.items.map((s) => (
                  <li key={s.id}>
                    <Link
                      to="/students/$studentId"
                      params={{ studentId: s.id }}
                      className="flex items-center gap-3 p-3 hover:bg-canvas"
                    >
                      <Avatar name={s.name} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold">{s.name}</div>
                        <div className="num text-xs text-muted">{s.rollNo}</div>
                      </div>
                      <div className="text-right">
                        <div
                          className={`num font-semibold ${s.attendancePct < 75 ? 'text-bad' : ''}`}
                        >
                          {s.attendancePct}%
                        </div>
                        <div className="text-xs text-muted">attendance</div>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <Pager data={students.data} onPage={setPage} />
          </Card>
        </>
      )}
    </Page>
  );
}
