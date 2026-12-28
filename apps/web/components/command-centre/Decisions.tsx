'use client';
import { ReactNode, useState } from 'react';
import { post } from '@/lib/api';
import { MASK, amountsHidden, useAmountsHidden, veil } from '@/lib/amounts';
import { money } from '@/lib/format';
import { ShowFirst } from '@/components/Amounts';
import { Icon } from '@/components/Icon';
import { Drawer } from '@/components/Modal';
import { useToast } from '@/components/Toast';
import { ErrorBox } from '@/components/ui';
import { orMissing, day, EmptyNote, Tag } from './shared';
import type { Decision } from './types';

// amount: the sum asked for, if any.
const amount = (d: Decision) =>
  d.amount === null
    ? null
    : d.currency
      ? money(d.amount, d.currency)
      : `${amountsHidden() ? MASK : d.amount.toLocaleString('en-GB')} (currency MISSING)`;

/** Requests from the agents that wait for the founder. */
// The waiting list.
export function Decisions({
  rows,
  today,
  open,
}: {
  rows: Decision[];
  today: string;
  open: (d: Decision) => void;
}) {
  // Nothing waiting.
  if (!rows.length) return <EmptyNote>Nothing is waiting for you.</EmptyNote>;
  // Expired ones last.
  const sorted = [...rows].sort((a, b) => Number(a.expired) - Number(b.expired));
  return (
    <ul className="cc-list">
      {/* Each request: */}
      {sorted.map((d) => (
        <li key={d.id}>
          <button className="cc-row" onClick={() => open(d)}>
            <span className="grow">
              {/* what and who, */}
              <strong>{orMissing(d.action)}</strong>
              <span className="cc-meta">{[d.department, amount(d)].filter(Boolean).join(' · ')}</span>
            </span>
            {/* and by when. */}
            {d.expired ? (
              <Tag>Expired</Tag>
            ) : d.dueDate ? (
              <Tag solid={d.dueDate <= today}>{day(d.dueDate, today)}</Tag>
            ) : (
              <Tag>No date</Tag>
            )}
            <Icon name="chevron" size={14} />
          </button>
        </li>
      ))}
    </ul>
  );
}

// One request in full.
export function DecisionDrawer({
  d,
  today,
  close,
  done,
}: {
  d: Decision;
  today: string;
  close: () => void;
  done: () => void;
}) {
  const toast = useToast();
  // The services and data passed in.
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sure, setSure] = useState<'Approved' | 'Declined' | 'Changes requested' | null>(null);
  const blocked = d.expired
    ? 'This request has expired, which means no. The agent must ask again.'
    : d.missing.length
      ? // Saving.
        `It cannot be approved yet. Missing: ${d.missing.join(', ')}.`
      : // Error.
        null;
  // The choice awaiting confirmation.
  const hidden = useAmountsHidden();
  // Why it cannot be approved, if so.
  // Never approve an amount you cannot see.
  const blind =
    hidden &&
    (d.amount !== null ||
      [d.action, d.reason, d.evidence, d.risk, d.recommendation, d.ifDeclined].some((x) => veil(x) !== x));
  // Amounts hidden.
  const send = async () => {
    setBusy(true);
    setErr(null);
    try {
      await post(`/command-centre/decisions/${d.id}`, { decision: sure, version: d.version });
      toast(
        // send: record the decision.
        sure === 'Approved'
          ? 'Approved and recorded.'
          : sure === 'Declined'
            ? 'Declined and recorded.'
            : // Send it.
              'Changes requested.',
      );
      done();
    } catch (e) {
      setErr((e as Error).message);
      setSure(null);
    }
    setBusy(false);
  };
  const facts: [string, ReactNode][] = [
    ['Asked by', d.department],
    ['For', d.recipient],
    ['Amount', amount(d) ?? 'None'],
    ['Answer by', d.dueDate ? day(d.dueDate, today) : null],
    ['Why', d.reason],
    // The details shown.
    ['Evidence', d.evidence],
    ['Risk', d.risk],
    ['Agent suggests', d.recommendation],
    ['If you decline', d.ifDeclined],
  ];
  // The panel.
  return (
    <Drawer
      title="Decision"
      onClose={close}
      footer={
        sure ? (
          <>
            <span className="grow">
              {sure === 'Approved'
                ? 'Approve exactly this?'
                : sure === 'Declined'
                  ? 'Decline this?'
                  : // Confirm step,
                    'Send it back for changes?'}
            </span>
            <button className="btn" onClick={() => setSure(null)} disabled={busy}>
              Back
            </button>
            <button className="btn primary" onClick={send} disabled={busy || (blind && sure === 'Approved')}>
              {busy ? 'Saving…' : 'Yes, confirm'}
            </button>
          </>
        ) : (
          <>
            <button className="btn ghost" onClick={() => setSure('Changes requested')}>
              Ask for changes
            </button>
            <button className="btn" onClick={() => setSure('Declined')}>
              Decline
              {/* or the three choices. */}
            </button>
            <button className="btn primary" disabled={!!blocked || blind} onClick={() => setSure('Approved')}>
              Approve
            </button>
          </>
        )
      }
    >
      <div className="stack">
        <h3 className="cc-title">{orMissing(d.action)}</h3>
        {err && <ErrorBox message={err} />}
        {blocked && (
          <div className="cc-strip" style={{ margin: 0 }}>
            <Icon name="alert" />
            <div>{blocked}</div>
            {/* Title, errors and warnings. */}
          </div>
        )}
        {blind && !blocked && <ShowFirst />}
        <dl className="cc-facts">
          {facts.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{orMissing(v)}</dd>
            </div>
            // The details.
          ))}
        </dl>
        <p className="muted small">
          Approving records your decision. It does not send, pay or publish anything.
        </p>
      </div>
    </Drawer>
  );
  // What approving means.
}
