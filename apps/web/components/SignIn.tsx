'use client';
import { FormEvent, ReactNode, useEffect, useId, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { onSessionEnd } from '@/lib/session';
import type { Role } from '@/lib/roles';
import { Logo } from './Logo';
import { PasswordInput } from './PasswordInput';

export interface SignedIn {
  user: { id: string; role: Role };
  mustEnrolTotp: boolean;
}

/** The sign-in popup itself. It has no close button: nothing behind it can be used without signing in. */
export function SignInPopup({
  title,
  sub,
  email: known = '',
  onDone,
  foot,
}: {
  title: string;
  sub: string;
  email?: string;
  onDone: (r: SignedIn) => void;
  foot?: ReactNode;
}) {
  const id = useId();
  const [email, setEmail] = useState(known);
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [needTotp, setNeedTotp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(
        await api<SignedIn>('/auth/login', {
          method: 'POST',
          body: { email, password, ...(needTotp && totp ? { totp } : {}) },
          noRedirect: true,
        }),
      );
    } catch (err) {
      const e2 = err as ApiError;
      const first = !!e2.data?.requiresTotp && !needTotp;
      if (first) setNeedTotp(true);
      // Being asked for the code the first time is the next step, not a mistake.
      setError(first ? null : e2.message);
      setBusy(false);
    }
  };

  return (
    <div className="signin" role="dialog" aria-modal="true" aria-labelledby={`${id}t`}>
      <form onSubmit={submit} noValidate>
        <div>
          <Logo size={18} />
          <h1 id={`${id}t`}>{title}</h1>
          <p className="muted">{sub}</p>
        </div>
        {error && (
          <div className="alert bad" role="alert">
            {error}
          </div>
        )}
        <div className="field">
          <label htmlFor={`${id}e`}>Email</label>
          <input
            id={`${id}e`}
            className="input"
            type="email"
            inputMode="email"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            autoFocus={!known}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@nexcove.ng"
          />
        </div>
        <div className="field">
          <label htmlFor={`${id}p`}>Password</label>
          <PasswordInput
            id={`${id}p`}
            autoComplete="current-password"
            required
            autoFocus={!!known}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        {needTotp && (
          <div className="field">
            <label htmlFor={`${id}c`}>Authenticator code</label>
            <input
              id={`${id}c`}
              className="input mono"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              pattern="\d{6}"
              value={totp}
              onChange={(e) => setTotp(e.target.value.replace(/\D/g, ''))}
              autoFocus
            />
            <span className="hint">Enter the 6-digit code from your authenticator app.</span>
          </div>
        )}
        <button
          className="btn primary lg block"
          disabled={busy || !email || !password || (needTotp && totp.length !== 6)}
        >
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        {foot && <p className="muted small">{foot}</p>}
      </form>
    </div>
  );
}

/** Wraps the app: shows the popup over the current page when the session ends, and keeps what you were doing. */
export function SessionGate({
  user,
  children,
}: {
  user?: { id: string; email: string };
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const finish = useRef<(() => void) | null>(null);
  useEffect(
    () =>
      onSessionEnd(
        () =>
          new Promise<void>((resolve) => {
            finish.current = resolve;
            setOpen(true);
          }),
      ),
    [],
  );

  // Escape must not close the form behind the popup and lose what was typed there.
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [open]);

  const done = (r: SignedIn) => {
    // Someone else signed in: start fresh, so nothing of the first person's page or unsent work is used.
    if (user && r.user.id !== user.id) {
      window.location.href = '/';
      return;
    }
    setOpen(false);
    finish.current?.();
    finish.current = null;
  };
  return (
    <>
      <div inert={open} aria-hidden={open || undefined}>
        {children}
      </div>
      {open && (
        <div className="signin-over">
          <SignInPopup
            title="Sign in again"
            sub="Your session has ended. Your page is still here."
            email={user?.email}
            onDone={done}
          />
        </div>
      )}
    </>
  );
}
