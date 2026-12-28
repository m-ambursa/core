'use client';
import { useState } from 'react';
import { post } from '@/lib/api';
import { veil } from '@/lib/amounts';
import { Confirm, Modal } from '@/components/Modal';
import { useToast } from '@/components/Toast';
import { ErrorBox } from '@/components/ui';
import { orMissing, when, EmptyNote, Tag } from './shared';
import type { AgentsData } from './types';

/** Shows whether the AI agents may run, and their latest runs. */
// The agents panel.
export function Agents({ d }: { d: AgentsData }) {
  // Departments switched on.
  const on = d.departments.filter((x) => x.on).map((x) => x.name);
  return (
    <>
      {/* On or off state. */}
      <div className={`cc-state${d.paused ? ' off' : ''}`}>
        <i aria-hidden />
        <div>
          <strong>{d.paused ? 'Agents are off' : 'Agents are on'}</strong>
          <div className="small">
            {d.paused ? 'Every job stops as soon as it starts.' : 'Each job follows its schedule.'} Extra
            departments on: {on.length ? on.join(', ') : 'none'}.{' '}
            <a className="link" href={SCHEDULE_URL} target="_blank" rel="noreferrer">
              Open the schedule
            </a>
          </div>
        </div>
      </div>
      {/* Latest five runs. */}
      {!d.runs.length ? (
        <EmptyNote>No agent has run yet.</EmptyNote>
      ) : (
        <ul className="cc-list">
          {d.runs.slice(0, 5).map((r) => (
            <li key={r.id} className="cc-row">
              <span className="grow">
                <strong>{orMissing(r.title)}</strong>
                <span className="cc-meta">{when(r.time) ?? 'Time MISSING'}</span>
                {r.result !== 'Success' && r.error && <span className="cc-meta">{veil(r.error)}</span>}
              </span>
              <Tag solid={r.result === 'Failed' || r.result === 'Partial'}>
                {r.result === 'Skipped - paused' ? 'Skipped' : orMissing(r.result)}
              </Tag>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** The page where each agent job is scheduled. Ledger cannot change those schedules. */
const SCHEDULE_URL = 'https://claude.ai/code/routines';
const NOTION_SWITCH_URL = 'https://app.notion.com/p/4414e473865e813ebb6acd58f70ef6d3';

/** The On/Off switch for every agent. `paused` is null when the switch in Notion cannot be read. */
// The switch button.
export function AgentSwitch({ paused, open }: { paused: boolean | null; open: () => void }) {
  return (
    <button
      className="btn cc-switch"
      role="switch"
      aria-checked={paused === false}
      aria-label={paused === null ? 'Agents: state not known' : 'Agents'}
      onClick={open}
    >
      Agents
      <i aria-hidden />
      <span className="cc-switch-state">{paused === null ? '—' : paused ? 'Off' : 'On'}</span>
    </button>
  );
}

/** Asks before switching every agent on or off. If the switch cannot be read, it says how to change it in Notion. */
// The confirm popup.
export function AgentSwitchDialog({
  paused,
  connected,
  close,
  done,
}: {
  paused: boolean | null;
  connected: boolean;
  close: () => void;
  done: () => void;
}) {
  // Saving.
  const toast = useToast();
  // Error.
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // State unknown: explain.
  if (paused === null)
    return (
      <Modal
        title="The switch is not available"
        onClose={close}
        footer={
          <button className="btn primary" onClick={close}>
            Close
          </button>
        }
      >
        <p style={{ marginTop: 0 }}>
          {connected
            ? 'Notion did not answer, so we cannot tell whether the agents are on. Close this and choose Refresh.'
            : 'This switch works once the Notion key is added to the API.'}
        </p>
        <p style={{ marginBottom: 0 }}>
          You can still change it in Notion:{' '}
          <a className="link" href={NOTION_SWITCH_URL} target="_blank" rel="noreferrer">
            Agents paused
          </a>
          . Ticked means off.
        </p>
      </Modal>
    );
  // go: flip the switch.
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      await post('/command-centre/agents/pause', { paused: !paused });
      toast(paused ? 'Agents are on.' : 'Agents are off.');
      done();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  // Ask to confirm.
  return (
    <Confirm
      title={paused ? 'Switch the agents on?' : 'Switch all agents off?'}
      confirmLabel={paused ? 'Switch on' : 'Switch off'}
      busy={busy}
      onClose={close}
      onConfirm={go}
      body={
        paused
          ? 'Jobs that are switched on in the schedule will work at their next set time. They still cannot pay, send or publish.'
          : 'Every job stops when it next checks this switch. A job that is already running may finish. Nothing is deleted.'
      }
    >
      {err && <ErrorBox message={err} />}
    </Confirm>
  );
}
