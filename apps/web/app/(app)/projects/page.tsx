'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { post } from '@/lib/api';
import { money, pct } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useUser } from '@/lib/user';
import { canEdit } from '@/lib/roles';
import { Icon } from '@/components/Icon';
import { Modal } from '@/components/Modal';
import { Page } from '@/components/Page';
import { useToast } from '@/components/Toast';
import { Bar, Card, Chip, Empty, ErrorBox, Skeleton, Tone } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Project status colours.
const STATUS: Record<string, Tone> = {
  ACTIVE: 'info',
  ON_HOLD: 'warn',
  COMPLETED: 'ok',
  CANCELLED: 'neutral',
};

// NewProject: the create popup.
function NewProject({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const toast = useToast();
  // Clients to choose from.
  const { data: clients } = useApi<any[]>('/clients');
  // Form values.
  const [f, setF] = useState({
    clientId: '',
    name: '',
    contractValue: '',
    budget: '',
    startDate: '',
    description: '',
  });
  // Error.
  const [error, setError] = useState<string | null>(null);
  // Saving.
  const [busy, setBusy] = useState(false);
  // save: create and open the project.
  const save = async () => {
    setBusy(true);
    try {
      const p = await post<any>('/projects', {
        clientId: f.clientId,
        name: f.name,
        description: f.description || undefined,
        contractValue: Number(f.contractValue) || 0,
        budget: f.budget ? Number(f.budget) : undefined,
        startDate: f.startDate || undefined,
      });
      toast(`Project ${p.code} created.`);
      router.push(`/projects/${p.id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  // The popup.
  return (
    <Modal
      title="New project"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !f.clientId || !f.name} onClick={save}>
            Create project
          </button>
        </>
      }
    >
      <div className="form-grid">
        {/* The boxes. */}
        {error && <div className="alert bad full">{error}</div>}
        <div className="field full">
          <label htmlFor="p-c">Client</label>
          <select
            id="p-c"
            className="input"
            value={f.clientId}
            onChange={(e) => setF({ ...f, clientId: e.target.value })}
          >
            <option value="">Choose a client</option>
            {clients?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field full">
          <label htmlFor="p-n">Project name</label>
          <input
            id="p-n"
            className="input"
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
          />
        </div>
        <div className="field">
          <label htmlFor="p-v">Contract value</label>
          <input
            id="p-v"
            className="input num"
            inputMode="decimal"
            value={f.contractValue}
            onChange={(e) => setF({ ...f, contractValue: e.target.value })}
          />
        </div>
        <div className="field">
          <label htmlFor="p-b">Cost budget</label>
          <input
            id="p-b"
            className="input num"
            inputMode="decimal"
            value={f.budget}
            onChange={(e) => setF({ ...f, budget: e.target.value })}
          />
        </div>
        <div className="field">
          <label htmlFor="p-s">Start date</label>
          <input
            id="p-s"
            type="date"
            className="input"
            value={f.startDate}
            onChange={(e) => setF({ ...f, startDate: e.target.value })}
          />
        </div>
        <div className="field full">
          <label htmlFor="p-d">Description</label>
          <textarea
            id="p-d"
            className="input"
            value={f.description}
            onChange={(e) => setF({ ...f, description: e.target.value })}
          />
        </div>
      </div>
    </Modal>
  );
}

// The projects list.
export default function Projects() {
  const router = useRouter();
  const { user } = useUser();
  const { data, error, loading, reload } = useApi<any[]>('/projects');
  // Is the popup open?
  const [creating, setCreating] = useState(false);
  // Staff don't see money.
  const showMoney = user.role !== 'STAFF';
  return (
    <Page
      title="Projects"
      sub="Contract value, billing progress, costs and margin"
      eyebrow="01 — Business"
      actions={
        // Only editors can add one.
        canEdit(user.role) && (
          <button className="btn primary" onClick={() => setCreating(true)}>
            <Icon name="plus" />
            New project
          </button>
        )
      }
    >
      <Card pad={false}>
        {error ? (
          <div className="card-body">
            <ErrorBox message={error} onRetry={reload} />
          </div>
        ) : loading ? (
          <Skeleton rows={6} cols={6} />
        ) : !data?.length ? (
          <Empty title="No projects yet. Convert an accepted quotation or create one." />
        ) : (
          // Loading, empty, or the table.
          <div className="table-wrap">
            <table className="t">
              <thead>
                <tr>
                  <th>Project</th>
                  <th>Status</th>
                  {showMoney && (
                    <>
                      <th className="num">Contract</th>
                      <th style={{ width: 160 }}>Invoiced</th>
                      <th className="num">Outstanding</th>
                      <th style={{ width: 170 }}>Costs vs budget</th>
                      <th className="num">Margin</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {data.map((p) => {
                  // Money figures for this project.
                  const f = p.financials;
                  return (
                    <tr key={p.id} className="click" onClick={() => router.push(`/projects/${p.id}`)}>
                      <td>
                        <Link href={`/projects/${p.id}`} onClick={(e) => e.stopPropagation()}>
                          <strong>{p.name}</strong>
                        </Link>
                        <div className="sub">
                          {p.client.name} · <span className="mono">{p.code}</span>
                        </div>
                      </td>
                      <td>
                        <Chip tone={STATUS[p.status]}>
                          {p.status
                            .replace('_', ' ')
                            .toLowerCase()
                            .replace(/^\w/, (c: string) => c.toUpperCase())}
                        </Chip>
                      </td>
                      {/* Contract, billing, costs and margin. */}
                      {showMoney && f && (
                        <>
                          <td className="num">{money(f.contractValue, p.currency)}</td>
                          <td>
                            <Bar value={f.percentInvoiced} max={100} thin label="Invoiced" />
                            <div className="sub mt8">{pct(f.percentInvoiced, 0)}</div>
                          </td>
                          <td className="num">{money(f.outstanding, p.currency)}</td>
                          <td>
                            {f.budget ? (
                              <>
                                <Bar
                                  value={f.costs}
                                  max={f.budget}
                                  thin
                                  color={Number(f.costs) > Number(f.budget) ? 'var(--bad-fg)' : undefined}
                                  label="Budget used"
                                />
                                <div className="sub mt8">
                                  {money(f.costs)} of {money(f.budget)}
                                </div>
                              </>
                            ) : (
                              <span className="muted small">{money(f.costs)} · no budget</span>
                            )}
                          </td>
                          <td className="num">{pct(f.marginPercent, 0)}</td>
                        </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {/* New project popup. */}
      {creating && <NewProject onClose={() => setCreating(false)} />}
    </Page>
  );
}
