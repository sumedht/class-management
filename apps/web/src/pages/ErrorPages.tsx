import { Link, type ErrorComponentProps } from '@tanstack/react-router';
import { AlertTriangle, Lock, SearchX } from 'lucide-react';
import { session } from '../auth/session';
import { Button, EmptyState } from '../components/ui';

const homePath = () => {
  const u = session.get();
  return !u ? '/login' : u.role === 'owner' ? '/' : u.role === 'teacher' ? '/batches' : '/parent';
};

export function NotFoundPage() {
  return (
    <div className="grid min-h-[70vh] place-items-center">
      <EmptyState
        icon={<SearchX className="size-7" />}
        title="Page not found"
        body="The page you opened does not exist or has moved. Check the link, or go back to the start."
        action={
          <Link to={homePath()}>
            <Button>Go to home</Button>
          </Link>
        }
      />
    </div>
  );
}

export function NoAccessPage() {
  return (
    <div className="grid min-h-[70vh] place-items-center">
      <EmptyState
        icon={<Lock className="size-7" />}
        title="You don't have access to this page"
        body="This page is for the owner only. If you need it, ask the owner to change your access."
        action={
          <Link to={homePath()}>
            <Button variant="secondary">Back to my batches</Button>
          </Link>
        }
      />
    </div>
  );
}

/** Catches unexpected render errors so the app never shows a blank screen. */
export function RouteErrorPage({ error, reset }: ErrorComponentProps) {
  if (import.meta.env.DEV) console.error(error);
  return (
    <div className="grid min-h-[70vh] place-items-center">
      <EmptyState
        icon={<AlertTriangle className="size-7" />}
        title="Something went wrong"
        body="This screen hit an unexpected problem. Try again; if it keeps happening, tell the office."
        action={
          <>
            <Button onClick={reset}>Try again</Button>
            <Link to={homePath()}>
              <Button variant="secondary">Go to home</Button>
            </Link>
          </>
        }
      />
    </div>
  );
}
