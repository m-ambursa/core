'use client';
import { FormEvent, Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import { Logo } from '@/components/Logo';
import { PasswordInput } from '@/components/PasswordInput';

function LoginArt() {
  // Monochrome isometric ledger blocks.
  const block = (x: number, y: number, h: number, k: number) => (
    <g key={k} transform={`translate(${x} ${y})`}>
      <path d={`M0 ${-h} L40 ${-h - 20} L80 ${-h} L40 ${-h + 20}Z`} fill="#3A3A3A" />
      <path d={`M0 ${-h} L40 ${-h + 20} L40 20 L0 0Z`} fill="#262626" />
      <path d={`M80 ${-h} L40 ${-h + 20} L40 20 L80 0Z`} fill="#0E0E0E" />
      <path d={`M0 ${-h} L40 ${-h - 20} L80 ${-h} L40 ${-h + 20}Z M0 ${-h} V0 L40 20 L80 0 V${-h} M40 ${-h + 20} V20`} fill="none" stroke="#5C5C5C" strokeWidth="1" />
    </g>
  );
  return (
    <svg viewBox="0 0 420 260" width="100%" style={{ maxWidth: 460 }} aria-hidden>
      <g stroke="#262626" strokeWidth="1">
        {Array.from({ length: 9 }).map((_, i) => <path key={`a${i}`} d={`M${i * 50 - 40} 260 L${i * 50 + 160} 160`} />)}
        {Array.from({ length: 9 }).map((_, i) => <path key={`b${i}`} d={`M${i * 50 + 20} 260 L${i * 50 - 180} 160`} />)}
      </g>
      {[[60, 210, 40], [140, 230, 90], [220, 210, 140], [300, 190, 70]].map(([x, y, h], i) => block(x, y, h, i))}
    </svg>
  );
}

function LoginForm() {
  const params = useSearchParams();
  const [email, setEmail] = useState('');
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
      const r = await api<{ user: { role: string }; mustEnrolTotp: boolean }>('/auth/login', { method: 'POST', body: { email, password, ...(needTotp && totp ? { totp } : {}) }, noRedirect: true });
      const next = params.get('next');
      const safe = next && next.startsWith('/') && !next.startsWith('//') ? next : null;
      window.location.href = r.mustEnrolTotp ? '/settings/account?enrol=1' : safe ?? (r.user.role === 'STAFF' ? '/expenses' : r.user.role === 'FOUNDER' ? '/command-centre' : '/dashboard');
    } catch (err) {
      const e2 = err as ApiError;
      if (e2.data?.requiresTotp) setNeedTotp(true);
      setError(e2.message);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate>
      <div className="head">
        <div className="eyebrow">01 — Sign in</div>
        <h1 style={{ marginTop: 10 }}>NexCove Ledger</h1>
        <p className="muted mt8">Sign in with your NexCove work account.</p>
      </div>
      {error && <div className="alert bad" role="alert">{error}</div>}
      <div className="field">
        <label htmlFor="email">Email</label>
        <input id="email" className="input" type="email" inputMode="email" autoComplete="username" autoCapitalize="none" spellCheck={false} required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@nexcove.ng" />
      </div>
      <div className="field">
        <label htmlFor="password">Password</label>
        <PasswordInput id="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      </div>
      {needTotp && (
        <div className="field">
          <label htmlFor="totp">Authenticator code</label>
          <input id="totp" className="input mono" inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="\d{6}" value={totp} onChange={(e) => setTotp(e.target.value.replace(/\D/g, ''))} autoFocus />
          <span className="hint">Enter the 6-digit code from your authenticator app.</span>
        </div>
      )}
      <button className="btn primary lg block" disabled={busy || !email || !password}>{busy ? 'Signing in…' : 'Sign in'}</button>
      <p className="muted small help">Forgotten your password? Ask the Founder to reset it from Team &amp; Permissions.</p>
    </form>
  );
}

export default function LoginPage() {
  return (
    <div className="login">
      <section className="login-art">
        <Logo variant="light" size={22} />
        <div>
          <div className="art"><LoginArt /></div>
          <h1 className="mt24">Every naira accounted for.</h1>
        </div>
        <p className="eyebrow foot" style={{ color: 'var(--titanium)' }}>Internal system · access is logged</p>
      </section>
      <section className="login-form">
        <Suspense fallback={null}><LoginForm /></Suspense>
      </section>
    </div>
  );
}
