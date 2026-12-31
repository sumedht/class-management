import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { Download, Eye, EyeOff, X } from 'lucide-react';
import { TEXT_MAX, indianMobile, type LoginInput, loginSchema } from '@kc/shared';
import { ApiError, DEMO_MODE, api } from '../api/client';
import { Button, Field, Input, Segmented } from '../components/ui';

/** Sign-ins created by `pnpm --filter @kc/api db:seed` (and in demo mode). Shown in dev and demo builds. */
const DEMO_LOGINS = {
  owner: { username: 'owner', password: 'owner123' },
  teacher: { username: '9822012345', password: '1234' },
  parent: { username: 'KC11A-003', password: '1234' },
};

type As = 'owner' | 'teacher' | 'parent';

const LABELS: Record<As, { user: string; userPh: string; pass: string }> = {
  owner: { user: 'Username or mobile number', userPh: 'Your username', pass: 'Password' },
  teacher: { user: 'Mobile number', userPh: '10-digit mobile', pass: '4-digit PIN' },
  parent: { user: 'Student ID', userPh: 'e.g. KC11A-003', pass: 'PIN' },
};

export function LoginPage() {
  const navigate = useNavigate();
  const { redirect } = useSearch({ from: '/login' });
  const [as, setAs] = useState<As>('owner');
  const [show, setShow] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    getValues,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { username: '', password: '', keepSignedIn: true },
  });

  const onSubmit = async (v: LoginInput) => {
    setFormError(null);
    if (as === 'teacher') {
      const mobile = indianMobile.safeParse(v.username);
      if (!mobile.success)
        return setError('username', { message: mobile.error.issues[0]!.message });
      if (!/^\d{4}$/.test(v.password))
        return setError('password', { message: 'The PIN is 4 digits' });
    }
    try {
      const user = await api.auth.login(v, as);
      const home = user.role === 'owner' ? '/' : user.role === 'teacher' ? '/batches' : '/parent';
      // Only follow same-app redirects.
      const target =
        redirect && redirect.startsWith('/') && !redirect.startsWith('//') ? redirect : home;
      navigate({ to: user.role === 'parent' ? '/parent' : target });
    } catch (e) {
      setFormError(e instanceof ApiError ? e.message : 'Could not sign in. Please try again.');
    }
  };

  const l = LABELS[as];
  return (
    <div className="min-h-full bg-canvas">
      <div className="bg-brand px-6 pb-24 pt-10 text-white md:pb-32">
        <div className="mx-auto max-w-sm">
          <div className="inline-block rounded-xl bg-white px-3 py-2">
            <img src="/logo.png" alt="Kshirsagar Classes" className="h-9" />
          </div>
          <h1 className="mt-6 font-display text-3xl font-extrabold">Kshirsagar Admin</h1>
          <p className="mt-1 text-white/80">Attendance, fees & parent updates</p>
        </div>
      </div>
      <div className="mx-auto -mt-16 max-w-sm px-4 pb-10 md:-mt-24">
        <form
          onSubmit={handleSubmit(onSubmit)}
          noValidate
          className="space-y-4 rounded-2xl bg-white p-5 shadow-lg"
        >
          <div>
            <div className="mb-1.5 text-xs font-semibold text-ink-2">Sign in as</div>
            <Segmented
              value={as}
              onChange={(v) => {
                setAs(v);
                reset({ username: '', password: '', keepSignedIn: getValues('keepSignedIn') });
                setFormError(null);
              }}
              items={[
                { value: 'owner', label: 'Owner' },
                { value: 'teacher', label: 'Teacher' },
                {
                  value: 'parent',
                  label: (
                    <span>
                      Parent{' '}
                      <span className="ml-0.5 rounded-full bg-warn-50 px-1.5 text-[10px] font-semibold text-warn">
                        Soon
                      </span>
                    </span>
                  ),
                },
              ]}
            />
          </div>
          {as === 'parent' && (
            <p role="status" className="rounded-lg bg-warn-50 px-3 py-2 text-xs text-warn">
              The parent portal is coming soon. Until then, the office shares updates with you on
              WhatsApp.
            </p>
          )}
          <Field label={l.user} htmlFor="username" error={errors.username?.message}>
            <Input
              id="username"
              key={as}
              {...(as === 'teacher' ? { digits: 10 } : { limit: TEXT_MAX.username })}
              autoComplete="username"
              placeholder={l.userPh}
              invalid={!!errors.username}
              {...register('username')}
            />
          </Field>
          <Field label={l.pass} htmlFor="password" error={errors.password?.message}>
            <div className="relative">
              <Input
                id="password"
                key={as}
                {...(as === 'teacher' ? { digits: 4 } : { limit: TEXT_MAX.password })}
                type={show ? 'text' : 'password'}
                autoComplete="current-password"
                inputMode={as === 'owner' ? undefined : 'numeric'}
                invalid={!!errors.password}
                className="pr-10"
                {...register('password')}
              />
              <button
                type="button"
                onClick={() => setShow((s) => !s)}
                aria-label={show ? 'Hide password' : 'Show password'}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-muted"
              >
                {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
          </Field>
          <div className="flex items-center justify-between text-sm">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                className="size-4 accent-brand"
                {...register('keepSignedIn')}
              />
              Keep me signed in
            </label>
            <button
              type="button"
              className="font-semibold text-brand"
              onClick={() =>
                as === 'owner'
                  ? navigate({ to: '/forgot-password' })
                  : setFormError(
                      as === 'teacher'
                        ? 'Ask the owner for a new PIN. They can make one in Staff Access.'
                        : 'The parent portal is not open yet.',
                    )
              }
            >
              Forgot?
            </button>
          </div>
          {formError && (
            <div role="alert" className="rounded-lg bg-bad-50 px-3 py-2 text-sm text-bad">
              {formError}
            </div>
          )}
          <Button type="submit" variant="accent" className="w-full" loading={isSubmitting}>
            Sign in
          </Button>
          <p className="text-center text-xs text-muted">
            Parents: use the Student ID & PIN from the office
          </p>
        </form>
        <Link
          to="/exam"
          className="mt-4 block rounded-2xl border border-line bg-white p-4 text-center text-sm font-semibold text-brand hover:bg-brand-50"
        >
          Student? Open the online exam
        </Link>
        {(import.meta.env.DEV || DEMO_MODE) && (
          <p className="mt-4 rounded-lg border border-dashed border-line-2 p-3 text-xs text-muted">
            Demo sign-in ({as}): <span className="num">{DEMO_LOGINS[as].username}</span> /{' '}
            <span className="num">{DEMO_LOGINS[as].password}</span>
            {DEMO_MODE && (
              <span className="mt-1 block">
                Demo mode: sample data only. Changes are not saved and reset on reload.
              </span>
            )}
          </p>
        )}
      </div>
      <InstallBanner />
    </div>
  );
}

/** "Add to Home Screen" prompt, shown only when the browser offers installation. */
type InstallEvent = Event & { prompt: () => Promise<void> };
function InstallBanner() {
  const [evt, setEvt] = useState<InstallEvent | null>(null);
  useEffect(() => {
    const h = (e: Event) => {
      e.preventDefault();
      if (!localStorage.getItem('kc.installDismissed')) setEvt(e as InstallEvent);
    };
    window.addEventListener('beforeinstallprompt', h);
    return () => window.removeEventListener('beforeinstallprompt', h);
  }, []);
  if (!evt) return null;
  const dismiss = () => {
    localStorage.setItem('kc.installDismissed', '1');
    setEvt(null);
  };
  return (
    <div className="fixed inset-x-3 bottom-3 z-50 rounded-2xl bg-ink p-4 text-white shadow-xl md:left-auto md:w-96">
      <div className="flex gap-3">
        <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-white font-bold text-brand">
          KC
        </span>
        <div className="flex-1">
          <div className="font-semibold">Install Kshirsagar Admin on your Home Screen</div>
          <div className="text-xs text-white/70">Opens like an app · loads fast on 4G</div>
        </div>
        <button aria-label="Dismiss" onClick={dismiss} className="self-start text-white/60">
          <X className="size-4" />
        </button>
      </div>
      <div className="mt-3 flex gap-2">
        <Button variant="ghost" className="flex-1 text-white hover:bg-white/10" onClick={dismiss}>
          Not now
        </Button>
        <Button
          variant="accent"
          className="flex-1"
          onClick={() => evt.prompt().then(() => setEvt(null))}
        >
          <Download className="size-4" /> Install app
        </Button>
      </div>
    </div>
  );
}
