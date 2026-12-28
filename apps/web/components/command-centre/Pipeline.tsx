'use client';
import { ReactNode, useState } from 'react';
import { post } from '@/lib/api';
import { veil } from '@/lib/amounts';
import { date } from '@/lib/format';
import { Icon } from '@/components/Icon';
import { Drawer } from '@/components/Modal';
import { useToast } from '@/components/Toast';
import { ErrorBox, Field } from '@/components/ui';
import { STAGES, orMissing, day, EmptyNote, Tag } from './shared';
import type { Lead } from './types';

// nameKey: compare names loosely.
const nameKey = (l: Lead) => (l.name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Leads by stage. Follow-ups that are due come first, then the best fit. */
// The pipeline view.
export function Pipeline({
  rows,
  more,
  today,
  open,
}: {
  rows: Lead[];
  more: boolean;
  today: string;
  open: (l: Lead) => void;
}) {
  // Chosen stage.
  const [stage, setStage] = useState<string | null>(null);
  // Showing all.
  const [all, setAll] = useState(false);
  if (!rows.length) return <EmptyNote>No leads yet.</EmptyNote>;
  // Count names, to spot duplicates.
  const seen = new Map<string, number>();
  rows.forEach((l) => {
    if (nameKey(l)) seen.set(nameKey(l), (seen.get(nameKey(l)) ?? 0) + 1);
  });
  // Leads being worked on, or in the chosen stage.
  const inPlay = rows.filter((l) =>
    stage ? l.stage === stage : l.stage !== 'Won' && l.stage !== 'Lost or later',
  );
  // Follow-ups that are due come first, then the best fit.
  // Due for follow-up.
  const isDue = (l: Lead) => !!l.nextDate && l.nextDate <= today;
  const list = [...inPlay].sort(
    (a, b) => Number(isDue(b)) - Number(isDue(a)) || (b.fit ?? -1) - (a.fit ?? -1),
  );
  // For bar widths.
  const max = Math.max(1, ...STAGES.map((s) => rows.filter((l) => l.stage === s).length));
  // Leads with no stage.
  const lost = rows.filter((l) => !l.stage || !STAGES.includes(l.stage)).length;
  return (
    <>
      {/* Stage filter buttons. */}
      <div className="cc-stages" role="group" aria-label="Filter by stage">
        {STAGES.map((s) => {
          const c = rows.filter((l) => l.stage === s).length;
          return (
            <button
              key={s}
              aria-pressed={stage === s}
              onClick={() => {
                setStage(stage === s ? null : s);
                setAll(false);
              }}
            >
              <span className="n">{c}</span>
              <span className="s">{s}</span>
              <span className="b">
                <i style={{ width: `${(c / max) * 100}%` }} />
              </span>
            </button>
          );
        })}
      </div>
      {/* Warnings. */}
      {(lost > 0 || more) && (
        <p className="cc-none">
          {lost > 0 && `${lost} lead${lost === 1 ? ' has' : 's have'} no stage. `}
          {more && 'Only the first 500 leads are shown.'}
        </p>
      )}
      {!list.length ? (
        <EmptyNote>No leads {stage ? `in “${stage}”` : 'in play'}.</EmptyNote>
      ) : (
        <ul className="cc-list cc-two">
          {/* Each lead, eight at first. */}
          {list.slice(0, all ? undefined : 8).map((l) => (
            <li key={l.id}>
              <button className="cc-row" onClick={() => open(l)}>
                <span className="cc-fit" title="Fit score out of 10">
                  {l.fit ?? '?'}
                </span>
                <span className="grow">
                  <strong>{orMissing(l.name)}</strong>
                  <span className="cc-meta">{veil(l.nextStep) ?? 'Next step MISSING'}</span>
                </span>
                {l.consent === 'Opted out' ? (
                  <Tag solid>Opted out</Tag>
                ) : (seen.get(nameKey(l)) ?? 0) > 1 ? (
                  <Tag>Possible duplicate</Tag>
                ) : isDue(l) ? (
                  <Tag solid>Follow up</Tag>
                ) : l.nextDate ? (
                  <Tag>{day(l.nextDate, today)}</Tag>
                ) : null}
                <Icon name="chevron" size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {/* Show all or fewer. */}
      {list.length > 8 && (
        <button className="cc-more" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${list.length}`}
        </button>
      )}
    </>
  );
}

// One lead, with editing.
export function LeadDrawer({
  l,
  today,
  close,
  done,
}: {
  l: Lead;
  today: string;
  close: () => void;
  done: () => void;
}) {
  const toast = useToast();
  // Editable values.
  const [f, setF] = useState({
    stage: l.stage ?? '',
    nextStep: l.nextStep ?? '',
    nextDate: l.nextDate ?? '',
    contactedOn: '',
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // They asked not to be contacted.
  const out = l.consent === 'Opted out';
  // contacted: mark contact made today.
  const contacted = () =>
    setF((x) => ({
      ...x,
      contactedOn: today,
      stage: x.stage === 'Researched' || !x.stage ? 'Contacted' : x.stage,
    }));
  // save: send the changes.
  const save = async () => {
    setBusy(true);
    setErr(null);
    // Only what you changed is sent, so nothing an agent wrote meanwhile is overwritten.
    const body: Record<string, unknown> = {};
    if (f.stage && f.stage !== l.stage) body.stage = f.stage;
    if (f.nextStep.trim() !== (l.nextStep ?? '')) body.nextStep = f.nextStep.trim();
    if (f.nextDate !== (l.nextDate ?? '')) body.nextDate = f.nextDate || null;
    if (f.contactedOn) body.contactedOn = f.contactedOn;
    // Nothing changed.
    if (!Object.keys(body).length) return close();
    try {
      await post(`/command-centre/leads/${l.id}`, body);
      toast('Lead updated.');
      done();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };
  // The panel.
  return (
    <Drawer
      title="Lead"
      onClose={close}
      footer={
        <>
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button className="btn primary" onClick={save} disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </>
      }
    >
      <div className="stack">
        <h3 className="cc-title">{orMissing(l.name)}</h3>
        {err && <ErrorBox message={err} />}
        {out && (
          <div className="cc-strip" style={{ margin: 0 }}>
            <Icon name="alert" />
            <div>This business asked not to be contacted.</div>
          </div>
        )}
        {/* The facts. */}
        <dl className="cc-facts">
          {(
            [
              ['Problem seen', l.problem],
              ['Contact', l.contact],
              ['Fit', l.fit === null ? null : `${l.fit} out of 10`],
              ['Consent', l.consent],
              ['First contacted', l.firstContacted ? date(l.firstContacted) : 'Not yet'],
              [
                'Source',
                l.source ? (
                  <a className="link" href={l.source} target="_blank" rel="noreferrer noopener">
                    Open source
                  </a>
                ) : null,
              ],
            ] as [string, ReactNode][]
          ).map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{orMissing(v)}</dd>
            </div>
          ))}
        </dl>
        {/* Mark first contact. */}
        {!l.firstContacted && !out && (
          <button className="btn" onClick={contacted} disabled={!!f.contactedOn}>
            {f.contactedOn ? 'Marked as contacted today. Save to keep it.' : 'I contacted them today'}
          </button>
        )}
        {/* Stage. */}
        <Field label="Stage">
          {(id) => (
            <select
              id={id}
              className="input"
              value={f.stage}
              onChange={(e) => setF({ ...f, stage: e.target.value })}
            >
              {!l.stage && <option value="">MISSING</option>}
              {STAGES.map((s) => (
                <option key={s} disabled={out && s !== 'Lost or later' && s !== l.stage}>
                  {s}
                </option>
              ))}
            </select>
          )}
        </Field>
        {/* Next step. */}
        <Field label="Next step">
          {(id) => (
            <textarea
              id={id}
              className="input"
              maxLength={500}
              value={f.nextStep}
              onChange={(e) => setF({ ...f, nextStep: e.target.value })}
            />
          )}
        </Field>
        {/* Next date. */}
        <Field label="Next date">
          {(id) => (
            <input
              id={id}
              type="date"
              className="input"
              value={f.nextDate}
              onChange={(e) => setF({ ...f, nextDate: e.target.value })}
            />
          )}
        </Field>
      </div>
    </Drawer>
  );
}
