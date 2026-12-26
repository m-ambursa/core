'use client';
import { useState } from 'react';
import { post } from '@/lib/api';
import { veil } from '@/lib/amounts';
import { Confirm } from '@/components/Modal';
import { useToast } from '@/components/Toast';
import { ErrorBox } from '@/components/ui';
import { orMissing, when, EmptyNote, Tag } from './shared';
import type { AgentsData } from './types';

/** Shows whether the AI agents may run, and their latest runs. */
export function Agents({ d }: { d: AgentsData }) {
  const on = d.departments.filter((x) => x.on).map((x) => x.name);
  return (
    <>
      <div className={`cc-state${d.paused ? ' off' : ''}`}>
        <i aria-hidden />
        <div>
          <strong>{d.paused ? 'All agents are paused' : 'Agents may run'}</strong>
          <div className="small">
            {d.paused ? 'They stop as soon as they start.' : 'They follow their schedule.'} Extra departments
            on: {on.length ? on.join(', ') : 'none'}.
          </div>
        </div>
      </div>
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

export function PauseDialog({
  paused,
  close,
  done,
}: {
  paused: boolean;
  close: () => void;
  done: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      await post('/command-centre/agents/pause', { paused: !paused });
      toast(paused ? 'Agents may run again.' : 'All agents are paused.');
      done();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Confirm
      title={paused ? 'Let the agents run?' : 'Pause all agents?'}
      confirmLabel={paused ? 'Let them run' : 'Pause all'}
      busy={busy}
      onClose={close}
      onConfirm={go}
      body={
        paused
          ? 'Scheduled agents will work again at their next set time. They still cannot pay, send or publish.'
          : 'Every agent stops at its next check of this switch. Nothing is deleted.'
      }
    >
      {err && <ErrorBox message={err} />}
    </Confirm>
  );
}
