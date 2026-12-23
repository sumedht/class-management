import { useState } from 'react';
import { Search } from 'lucide-react';
import { api } from '../../api/client';
import { Pager, usePaged } from '../../components/Paging';
import { Avatar, EmptyState, Input, ListSkeleton, Modal } from '../../components/ui';

/** Find a student to record a payment for. */
export function StudentPicker({
  onPick,
  onClose,
}: {
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const [list, setPage] = usePaged(['students', 'pick', q], (page) =>
    api.students.list({ q, page }),
  );
  return (
    <Modal open onClose={onClose} title="Record payment for…">
      <div className="relative mb-3">
        <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
        <Input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          maxLength={50}
          placeholder="Search name, roll no or phone"
          className="pl-9"
        />
      </div>
      {list.isPending ? (
        <ListSkeleton rows={4} />
      ) : list.data?.total === 0 ? (
        <EmptyState title="No students match" />
      ) : (
        <ul className="max-h-80 divide-y divide-line overflow-y-auto">
          {list.data?.items.map((s) => (
            <li key={s.id}>
              <button
                className="flex w-full items-center gap-3 p-2 text-left hover:bg-canvas"
                onClick={() => onPick(s.id)}
              >
                <Avatar name={s.name} />
                <div>
                  <div className="font-medium">{s.name}</div>
                  <div className="num text-xs text-muted">
                    {s.rollNo} · {s.batchName}
                  </div>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
      <Pager data={list.data} onPage={setPage} />
    </Modal>
  );
}
