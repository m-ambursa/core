'use client';
import { useSearchParams } from 'next/navigation';
import { PasswordInput } from '@/components/PasswordInput';
import { Suspense, useState } from 'react';
import { post } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useUser } from '@/lib/user';
import { ROLE_LABEL } from '@/lib/roles';
import { Icon } from '@/components/Icon';
import { Page } from '@/components/Page';
import { useToast } from '@/components/Toast';
import { Card, Chip } from '@/components/ui';

// Account: password and two-step sign-in.
function Account() {
  const { user, mustEnrolTotp } = useUser();
  const toast = useToast();
  const sp = useSearchParams();
  // Password boxes.
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  // Password error.
  const [pwErr, setPwErr] = useState<string | null>(null);
  // Secret while setting up two-step.
  const [setup, setSetup] = useState<null | { secret: string; otpauthUrl: string }>(null);
  // The 6-digit code.
  const [code, setCode] = useState('');
  // Two-step error.
  const [tErr, setTErr] = useState<string | null>(null);
  // Is two-step on?
  const [enabled, setEnabled] = useState(user.totpEnabled);
  // Working.
  const [busy, setBusy] = useState(false);
  // Must they set it up now?
  const enrol = sp.get('enrol') === '1' || mustEnrolTotp;

  // changePw: check and change the password.
  const changePw = async () => {
    setPwErr(null);
    if (pw.newPassword.length < 10) return setPwErr('Use at least 10 characters for the new password.');
    if (pw.newPassword !== pw.confirm) return setPwErr('The new passwords do not match.');
    setBusy(true);
    try {
      await post('/auth/password', { currentPassword: pw.currentPassword, newPassword: pw.newPassword });
      toast('Password changed.');
      setPw({ currentPassword: '', newPassword: '', confirm: '' });
    } catch (e) {
      setPwErr((e as Error).message);
    }
    setBusy(false);
  };
  // start: get a new secret.
  const start = async () => {
    setTErr(null);
    setBusy(true);
    try {
      setSetup(await post('/auth/totp/setup'));
    } catch (e) {
      setTErr((e as Error).message);
    }
    setBusy(false);
  };
  // confirm: turn two-step on with a code.
  const confirm = async () => {
    setTErr(null);
    if (!/^\d{6}$/.test(code)) return setTErr('Enter the 6-digit code from your authenticator app.');
    setBusy(true);
    try {
      await post('/auth/totp/enable', { code });
      setEnabled(true);
      setSetup(null);
      setCode('');
      toast('Two-factor sign-in is on.');
    } catch (e) {
      setTErr((e as Error).message);
    }
    setBusy(false);
  };

  // The page.
  return (
    <Page
      title="Account & security"
      crumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Account & security' }]}
      sub={`${user.name} · ${user.email} · ${ROLE_LABEL[user.role]}`}
    >
      {/* Reminder to set up two-step. */}
      {enrol && !enabled && (
        <div className="alert warn" style={{ marginBottom: 16 }}>
          Your role requires two-factor sign-in. Set it up below to keep access.
        </div>
      )}
      <div className="grid g2" style={{ alignItems: 'start' }}>
        {/* Two-step sign-in card. */}
        <Card
          title="Two-factor sign-in"
          actions={enabled ? <Chip tone="ok">On</Chip> : <Chip tone="warn">Off</Chip>}
        >
          {/* Already on, */}
          {enabled && !setup ? (
            <div className="stack">
              <p>You enter a 6-digit code from your authenticator app each time you sign in.</p>
              <button className="btn" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={start}>
                Move to a new phone
              </button>
              {tErr && <div className="alert bad">{tErr}</div>}
            </div>
          ) : // not started,
          !setup ? (
            <div className="stack">
              <p>
                Use an authenticator app such as Google Authenticator, 1Password or Authy. You will need it
                each time you sign in.
              </p>
              {tErr && <div className="alert bad">{tErr}</div>}
              <button
                className="btn primary"
                style={{ alignSelf: 'flex-start' }}
                disabled={busy}
                onClick={start}
              >
                <Icon name="lock" />
                Set up authenticator
              </button>
            </div>
          ) : (
            // or part way through setup.
            <div className="stack">
              <ol className="steps" style={{ paddingLeft: 18, margin: 0 }}>
                <li>In your authenticator app, add an account and choose to enter a key.</li>
                <li>
                  Account: <strong>NexCove Ledger</strong> ({user.email}). Key type: time-based.
                </li>
                <li>Enter the code the app shows.</li>
              </ol>
              {/* The key to copy. */}
              <div className="copy-row">
                <code className="mono" style={{ letterSpacing: 2, wordBreak: 'break-all' }}>
                  {setup.secret.match(/.{1,4}/g)?.join(' ')}
                </code>
                <button
                  className="btn sm"
                  onClick={async () => {
                    await navigator.clipboard.writeText(setup.secret).catch(() => undefined);
                    toast('Key copied.');
                  }}
                >
                  <Icon name="copy" size={14} />
                  Copy
                </button>
              </div>
              <a className="link small" href={setup.otpauthUrl}>
                Open in an authenticator app on this device
              </a>
              {tErr && <div className="alert bad">{tErr}</div>}
              {/* Enter the code to finish. */}
              <div className="row" style={{ alignItems: 'flex-end' }}>
                <div className="field">
                  <label htmlFor="t-c">6-digit code</label>
                  <input
                    id="t-c"
                    className="input mono"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    style={{ width: 140, letterSpacing: 4 }}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                  />
                </div>
                <button className="btn primary" disabled={busy} onClick={confirm}>
                  Turn on
                </button>
                <button className="btn ghost" onClick={() => setSetup(null)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
        </Card>
        {/* Change password card. */}
        <Card title="Password">
          <div className="form-grid">
            {pwErr && <div className="alert bad full">{pwErr}</div>}
            <div className="field full">
              <label htmlFor="pw-c">Current password</label>
              <PasswordInput
                id="pw-c"
                autoComplete="current-password"
                value={pw.currentPassword}
                onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="pw-n">New password</label>
              <PasswordInput
                id="pw-n"
                autoComplete="new-password"
                value={pw.newPassword}
                onChange={(e) => setPw({ ...pw, newPassword: e.target.value })}
              />
              <span className="hint">At least 10 characters</span>
            </div>
            <div className="field">
              <label htmlFor="pw-r">Repeat new password</label>
              <PasswordInput
                id="pw-r"
                autoComplete="new-password"
                value={pw.confirm}
                onChange={(e) => setPw({ ...pw, confirm: e.target.value })}
              />
            </div>
          </div>
          <div className="mt16">
            <button className="btn primary" disabled={busy || !pw.currentPassword} onClick={changePw}>
              Change password
            </button>
          </div>
          <p className="small muted mt12">
            Last sign-in {user.lastLoginAt ? dateTime(user.lastLoginAt) : '—'}. Sessions last 8 hours.
          </p>
        </Card>
      </div>
    </Page>
  );
}

// The Account page.
export default function AccountPage() {
  return (
    <Suspense fallback={null}>
      <Account />
    </Suspense>
  );
}
