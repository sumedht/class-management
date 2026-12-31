import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { RoomQuestion } from '@kc/shared';
import { picture } from '../../api/examRoom';
import { Button } from '../../components/ui';

/** Question picture, from memory when it was loaded before. */
export function Picture({ id, no }: { id: string; no: number }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [n, again] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    picture(id).then(
      (u) => live && setUrl(u),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [id, n]);
  if (url)
    return <img src={url} alt={`Question ${no}`} className="max-w-full rounded-lg bg-[#fff] p-2" />;
  if (failed)
    return (
      <div className="rounded-lg bg-warn-50 p-4 text-sm text-warn">
        The picture did not load.{' '}
        <Button size="sm" variant="secondary" onClick={() => again((x) => x + 1)}>
          Try again
        </Button>
      </div>
    );
  return <Loader2 className="size-6 animate-spin text-muted" aria-label="Loading picture" />;
}

export const QuestionBody = ({ q }: { q: RoomQuestion }) => (
  <div className="space-y-4">
    {q.text && <p className="whitespace-pre-wrap text-base leading-relaxed">{q.text}</p>}
    {q.imageId && <Picture key={q.imageId} id={q.imageId} no={q.no} />}
  </div>
);
