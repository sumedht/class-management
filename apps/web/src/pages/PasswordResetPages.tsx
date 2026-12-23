import { type ReactNode, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { TEXT_MAX, newPasswordSchema } from '@kc/shared';
import { ApiError, api } from '../api/client';
import { session } from '../auth/session';
import { Button, Field, Input } from '../components/ui';

const messageOf = (e: unknown) =>
  e instanceof ApiError
    ? (Object.values(e.fieldErrors ?? {})[0] ?? e.message)
    : 'Something went wrong. Please try again.';

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="grid min-h-full place-items-center bg-canvas px-4 py-10">
      <div className="w-full max-w-sm">
        <img src="/logo.png" alt="Kshirsagar Classes" className="mx-auto h-10" />
        <div className="mt-6 space-y-4 rounded-2xl bg-white p-5 shadow-lg">
          <h1 className="font-display text-xl font-bold">{title}</h1>
          {children}
        </div>
        <p className="mt-4 text-center text-sm">
          <Link to="/login" className="font-semibold text-brand">
            Back to sign in
          </Link>
        </p>
      </div>
    </div>
  );
}

const ErrorLine = ({ error }: { error: unknown }) => (
  <div role="alert" className="rounded-lg bg-bad-50 px-3 py-2 text-sm text-bad">
    {messageOf(error)}
  </div>
);

/** Owner only: teachers get a new PIN from the owner. */
export function ForgotPasswordPage() {
  const [username, setUsername] = useState('');
  const m = useMutation({ mutationFn: () => api.auth.forgotPassword(username) });
  if (m.isSuccess)
    return (
      <Panel title="Check the institute's email">
        <p className="text-sm text-muted">
          If this is an owner username, a link to set a new password is on its way to the
          institute's email address. It works once, for 30 minutes. If it does not arrive, look in
          Spam.
        </p>
      </Panel>
    );
  return (
    <Panel title="Reset owner password">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        <p className="text-sm text-muted">
          We send a reset link to the institute's email address. Teachers: ask the owner for a new
          PIN.
        </p>
        <Field label="Owner username" htmlFor="username">
          <Input
            id="username"
            limit={TEXT_MAX.username}
            autoComplete="username"
            autoFocus
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </Field>
        {m.isError && <ErrorLine error={m.error} />}
        <Button
          type="submit"
          variant="accent"
          className="w-full"
          loading={m.isPending}
          disabled={!username.trim()}
        >
          Email me a reset link
        </Button>
      </form>
    </Panel>
  );
}

export function ResetPasswordPage() {
  const [token] = useState(() => window.location.hash.slice(1));
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [show, setShow] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: () => api.auth.resetPassword(token, password),
    // Every session was ended on the server, including one in this browser.
    onSuccess: () => session.set(null),
  });
  if (m.isSuccess)
    return (
      <Panel title="Password changed">
        <p className="text-sm text-muted">
          Sign in with your new password. Every other device was signed out.
        </p>
      </Panel>
    );
  if (!token)
    return (
      <Panel title="This link is not complete">
        <p className="text-sm text-muted">
          Open the link from the email again, or{' '}
          <Link to="/forgot-password" className="font-semibold text-brand">
            ask for a new one
          </Link>
          .
        </p>
      </Panel>
    );
  return (
    <Panel title="Choose a new password">
      <form
        className="space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const v = newPasswordSchema.safeParse(password);
          const p = !v.success
            ? v.error.issues[0]!.message
            : password !== again
              ? 'The two passwords are not the same'
              : null;
          setProblem(p);
          if (!p) m.mutate();
        }}
      >
        <Field label="New password" htmlFor="password" hint="At least 8 characters">
          <Input
            id="password"
            limit={TEXT_MAX.password}
            type={show ? 'text' : 'password'}
            autoComplete="new-password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <Field label="Type it again" htmlFor="again" error={problem ?? undefined}>
          <Input
            id="again"
            limit={TEXT_MAX.password}
            type={show ? 'text' : 'password'}
            autoComplete="new-password"
            value={again}
            onChange={(e) => setAgain(e.target.value)}
          />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-brand"
            checked={show}
            onChange={(e) => setShow(e.target.checked)}
          />
          Show password
        </label>
        {m.isError && <ErrorLine error={m.error} />}
        <Button type="submit" variant="accent" className="w-full" loading={m.isPending}>
          Save new password
        </Button>
      </form>
    </Panel>
  );
}
