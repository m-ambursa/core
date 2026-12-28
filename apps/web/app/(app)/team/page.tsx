'use client';
import { useState } from 'react';
import { api, post } from '@/lib/api';
import { dateTime, initials } from '@/lib/format';
import { veil } from '@/lib/amounts';
import { useApi } from '@/lib/hooks';
import { useUser } from '@/lib/user';
import { isFounder, Role, ROLE_LABEL } from '@/lib/roles';
import { Icon } from '@/components/Icon';
import { Confirm, Modal } from '@/components/Modal';
import { Page } from '@/components/Page';
import { useToast } from '@/components/Toast';
import { Card, Chip, Empty, ErrorBox, Skeleton, Tabs } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Every role.
const ROLES: Role[] = ['FOUNDER', 'PARTNER', 'FINANCE_ADMIN', 'STAFF', 'SALES', 'PROCUREMENT', 'VIEWER'];
// Columns: Founder, Partner, Finance Admin, Staff, Hardware Sales, Hardware Procurement, Hardware Viewer.
// What each role can do, for the permissions table.
const MATRIX: [string, boolean[]][] = [
  ['See dashboard, clients, invoices and reports', [true, true, true, false, false, false, false]],
  ['Create quotations, invoices and payment links', [true, true, true, false, false, false, false]],
  [
    'Record payments, match bank lines, settle Bachs payouts',
    [true, false, true, false, false, false, false],
  ],
  ['Approve expenses up to the threshold', [true, false, true, false, false, false, false]],
  ['Approve expenses above the threshold and discounts', [true, false, false, false, false, false, false]],
  ['Post and reverse manual journals', [true, false, true, false, false, false, false]],
  ['Lock and unlock periods', [true, false, false, false, false, false, false]],
  ['Invite people, change roles, edit settings', [true, false, false, false, false, false, false]],
  ['Submit own expenses with receipts', [true, true, true, true, false, false, false]],
  ['Hardware: browse the catalogue with selling prices and VAT', [true, true, true, false, true, true, true]],
  [
    'Hardware: see suppliers, supplier prices, landed costs and margins',
    [true, true, true, false, false, true, false],
  ],
  [
    'Hardware: add and edit products, categories, suppliers and supplier prices',
    [true, false, false, false, false, true, false],
  ],
  ['Hardware: set selling prices', [true, false, true, false, false, false, false]],
];

// The team page.
export default function TeamPage() {
  // Who is signed in.
  const { user } = useUser();
  const toast = useToast();
  // Open tab.
  const [tab, setTab] = useState<'members' | 'permissions' | 'audit'>('members');
  // The team.
  const { data: users, error, loading, reload } = useApi<any[]>('/users');
  // The audit log, only when that tab is open.
  const { data: audit, loading: aLoading } = useApi<any[]>(tab === 'audit' ? '/audit' : null);
  // Is the invite popup open?
  const [invite, setInvite] = useState(false);
  // Invite form.
  const [form, setForm] = useState({ name: '', email: '', role: 'STAFF' as Role });
  // One-time password to show once.
  const [secret, setSecret] = useState<null | { name: string; email: string; password: string }>(null);
  // Action awaiting confirmation.
  const [confirm, setConfirm] = useState<null | { kind: 'reset' | 'deactivate' | 'activate'; u: any }>(null);
  // Working.
  const [busy, setBusy] = useState(false);
  // Error.
  const [err, setErr] = useState<string | null>(null);
  // Only the Founder can manage people.
  const founder = isFounder(user.role);

  // doInvite: create the account.
  const doInvite = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await post<any>('/users', form);
      setInvite(false);
      setSecret({ name: r.user.name, email: r.user.email, password: r.oneTimePassword });
      setForm({ name: '', email: '', role: 'STAFF' });
      reload();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  // changeRole: give someone a different role.
  const changeRole = async (u: any, role: Role) => {
    try {
      await api(`/users/${u.id}`, { method: 'PATCH', body: { role } });
      toast(`${u.name} is now ${ROLE_LABEL[role]}.`);
      reload();
    } catch (e) {
      toast((e as Error).message, 'bad');
      reload();
    }
  };
  // doConfirm: reset, deactivate or reactivate.
  const doConfirm = async () => {
    if (!confirm) return;
    setBusy(true);
    try {
      if (confirm.kind === 'reset') {
        const r = await post<any>(`/users/${confirm.u.id}/reset`);
        setSecret({ name: r.user.name, email: r.user.email, password: r.oneTimePassword });
      } else {
        await api(`/users/${confirm.u.id}`, {
          method: 'PATCH',
          body: { active: confirm.kind === 'activate' },
        });
        toast(`${confirm.u.name} ${confirm.kind === 'activate' ? 'reactivated' : 'deactivated'}.`);
      }
      setConfirm(null);
      reload();
    } catch (e) {
      toast((e as Error).message, 'bad');
    }
    setBusy(false);
  };

  // Invite button.
  return (
    <Page
      title="Team"
      sub="People with access, what each role can do, and the audit trail"
      eyebrow="04 — Admin"
      actions={
        founder && (
          <button
            className="btn primary"
            onClick={() => {
              setErr(null);
              setInvite(true);
            }}
          >
            <Icon name="plus" />
            Invite person
          </button>
        )
      }
    >
      {/* Tabs. */}
      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { value: 'members', label: 'Members', count: users?.length },
          { value: 'permissions', label: 'Permissions' },
          { value: 'audit', label: 'Audit log' },
        ]}
      />
      {/* Members. */}
      {tab === 'members' && (
        <Card pad={false}>
          {error ? (
            <div className="card-body">
              <ErrorBox message={error} onRetry={reload} />
            </div>
          ) : loading && !users ? (
            <Skeleton rows={4} cols={5} />
          ) : !users?.length ? (
            <Empty title="No members yet." />
          ) : (
            <div className="table-wrap">
              <table className="t">
                <thead>
                  <tr>
                    <th>Person</th>
                    <th>Role</th>
                    <th>Two-factor</th>
                    <th>Last sign-in</th>
                    <th>Status</th>
                    {founder && <th />}
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td>
                        <div className="row">
                          <span className="avatar" aria-hidden>
                            {initials(u.name)}
                          </span>
                          <div>
                            {u.name}
                            {u.id === user.id && <span className="muted"> (you)</span>}
                            <div className="sub">{u.email}</div>
                          </div>
                        </div>
                      </td>
                      <td>
                        {founder && u.id !== user.id ? (
                          <select
                            className="input"
                            aria-label={`Role for ${u.name}`}
                            value={u.role}
                            onChange={(e) => changeRole(u, e.target.value as Role)}
                          >
                            {ROLES.map((r) => (
                              <option key={r} value={r}>
                                {ROLE_LABEL[r]}
                              </option>
                            ))}
                          </select>
                        ) : (
                          ROLE_LABEL[u.role as Role]
                        )}
                      </td>
                      <td>
                        {u.totpEnabled ? (
                          <Chip tone="ok">On</Chip>
                        ) : (
                          <Chip tone={u.role === 'STAFF' ? 'neutral' : 'warn'}>Off</Chip>
                        )}
                      </td>
                      <td className="nowrap small">{u.lastLoginAt ? dateTime(u.lastLoginAt) : 'Never'}</td>
                      <td>
                        {u.active ? (
                          <Chip tone="ok" plain>
                            Active
                          </Chip>
                        ) : (
                          <Chip>Deactivated</Chip>
                        )}
                      </td>
                      {founder && (
                        <td className="nowrap">
                          {u.id !== user.id && (
                            <>
                              <button className="btn sm" onClick={() => setConfirm({ kind: 'reset', u })}>
                                Reset sign-in
                              </button>
                              <button
                                className="btn sm ghost"
                                onClick={() => setConfirm({ kind: u.active ? 'deactivate' : 'activate', u })}
                              >
                                {u.active ? 'Deactivate' : 'Reactivate'}
                              </button>
                            </>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
      {/* What each role can do. */}
      {tab === 'permissions' && (
        <Card pad={false} sub="Enforced by the API on every request, not just hidden in the interface.">
          <div className="table-wrap">
            <table className="t matrix">
              <thead>
                <tr>
                  <th>Can…</th>
                  {ROLES.map((r) => (
                    <th key={r}>{ROLE_LABEL[r]}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {MATRIX.map(([label, row]) => (
                  <tr key={label}>
                    <td>{label}</td>
                    {row.map((ok, i) => (
                      <td key={i} aria-label={ok ? 'Yes' : 'No'}>
                        {ok ? <Icon name="check" /> : <span className="muted">—</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {/* Audit log. */}
      {tab === 'audit' && (
        <Card pad={false} sub="The latest 200 changes. Every state change is recorded with who made it.">
          {aLoading && !audit ? (
            <Skeleton rows={8} cols={3} />
          ) : !audit?.length ? (
            <Empty title="No activity recorded yet." />
          ) : (
            <div className="table-wrap">
              <table className="t compact">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Who</th>
                    <th>What happened</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {audit.map((a) => (
                    <tr key={a.id}>
                      <td className="nowrap small">{dateTime(a.createdAt)}</td>
                      <td className="nowrap">{a.userName}</td>
                      <td>{veil(a.summary)}</td>
                      <td className="mono small muted">{a.action}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
      {/* Invite popup. */}
      {invite && (
        <Modal
          title="Invite a person"
          onClose={() => setInvite(false)}
          footer={
            <>
              <button className="btn" onClick={() => setInvite(false)}>
                Cancel
              </button>
              <button className="btn primary" disabled={busy} onClick={doInvite}>
                Create account
              </button>
            </>
          }
        >
          <div className="form-grid">
            {err && <div className="alert bad full">{err}</div>}
            <div className="field full">
              <label htmlFor="i-n">Full name</label>
              <input
                id="i-n"
                className="input"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div className="field full">
              <label htmlFor="i-e">Work email</label>
              <input
                id="i-e"
                type="email"
                className="input"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </div>
            <div className="field full">
              <label htmlFor="i-r">Role</label>
              <select
                id="i-r"
                className="input"
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value as Role })}
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </option>
                ))}
              </select>
            </div>
            <p className="full small muted">
              We show a one-time password once. Share it with them in person or over a secure channel; they
              change it at first sign-in. Email invitations are coming soon.
            </p>
          </div>
        </Modal>
      )}
      {/* Show the one-time password. */}
      {secret && (
        <Modal
          title="One-time password"
          onClose={() => setSecret(null)}
          footer={
            <button className="btn primary" onClick={() => setSecret(null)}>
              I have shared it
            </button>
          }
        >
          <div className="stack">
            <p>
              For <strong>{secret.name}</strong> ({secret.email}). This is the only time it is shown.
            </p>
            <div className="copy-row">
              <code className="mono" style={{ fontSize: 18 }}>
                {secret.password}
              </code>
              <button
                className="btn sm"
                onClick={async () => {
                  await navigator.clipboard.writeText(secret.password).catch(() => undefined);
                  toast('Password copied.');
                }}
              >
                <Icon name="copy" size={14} />
                Copy
              </button>
            </div>
            <div className="alert warn">
              Two-factor sign-in has been cleared for this person. Management roles must set it up again after
              signing in.
            </div>
          </div>
        </Modal>
      )}
      {/* Confirm reset or deactivate. */}
      {confirm && (
        <Confirm
          title={
            confirm.kind === 'reset'
              ? `Reset sign-in for ${confirm.u.name}`
              : `${confirm.kind === 'activate' ? 'Reactivate' : 'Deactivate'} ${confirm.u.name}`
          }
          destructive={confirm.kind !== 'activate'}
          busy={busy}
          onClose={() => setConfirm(null)}
          onConfirm={doConfirm}
          confirmLabel={
            confirm.kind === 'reset'
              ? 'Reset password'
              : confirm.kind === 'activate'
                ? 'Reactivate'
                : 'Deactivate'
          }
          body={
            confirm.kind === 'reset'
              ? 'Their current password and authenticator stop working immediately. You will get a new one-time password to share.'
              : confirm.kind === 'activate'
                ? 'They will be able to sign in again with their existing password.'
                : 'They are signed out at their next request and cannot sign in. Their history stays in the audit log.'
          }
        />
      )}
    </Page>
  );
}
