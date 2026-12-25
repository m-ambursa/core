'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ReactNode, useEffect, useState } from 'react';
import { post } from '@/lib/api';
import { compact, date, money, n, pct } from '@/lib/format';
import { amountsHidden, MASK, useAmountsHidden, veil } from '@/lib/amounts';
import { useApi } from '@/lib/hooks';
import { isFounder } from '@/lib/roles';
import { useUser } from '@/lib/user';
import { ShowFirst } from '@/components/Amounts';
import { Icon } from '@/components/Icon';
import { Confirm, Drawer, Modal } from '@/components/Modal';
import { Page } from '@/components/Page';
import { useToast } from '@/components/Toast';
import { ErrorBox, Field, Kpi, Skeleton } from '@/components/ui';
import type { AgentsData, Block, Decision, Lead, MoneyData, NotifyData, Overview, Project, Rows, Task } from './types';

const STAGES = ['Researched', 'Contacted', 'Qualified', 'Consultation', 'Proposal', 'Won', 'Lost or later'];
const MISSING = <span className="cc-missing">MISSING</span>;
const or = (v: ReactNode) => (v === null || v === undefined || v === '' ? MISSING : veil(v));
const clock = (v: string | null) => (v ? new Date(v).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' }) : '');
const when = (v: string | null) => (!v ? null : v.length === 10 ? date(v) : `${date(new Date(v).toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }))}, ${clock(v)}`);
const day = (d: string, today: string) => {
  const diff = Math.round((Date.parse(d) - Date.parse(today)) / 86_400_000);
  return diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : diff === -1 ? 'Yesterday' : date(d);
};

/** A block with its own time and its own error, so one failed source never hides or fakes the others. */
function Panel<T>({ title, block, loading, retry, children, actions, id, note }: { title: string; block?: Block<T>; loading: boolean; retry: () => void; children: (d: T) => ReactNode; actions?: ReactNode; id?: string; note?: ReactNode }) {
  return (
    <section className="card cc-panel" id={id} aria-label={title}>
      <div className="card-head">
        <div><h2>{title}</h2>{block?.ok && <div className="sub">{note ? <>{note} · </> : null}Updated {clock(block.updatedAt)}</div>}</div>
        {actions && block?.ok && <div className="actions">{actions}</div>}
      </div>
      {!block ? (loading ? <Skeleton rows={3} cols={2} /> : null) : block.ok ? children(block.data) : (
        <div className="cc-fail" role="alert"><Icon name="alert" /><div className="grow"><strong>Not available</strong><div className="muted">{block.error}</div></div><button className="btn sm" onClick={retry}>Try again</button></div>
      )}
    </section>
  );
}
const None = ({ children }: { children: ReactNode }) => <p className="cc-none">{children}</p>;
const Tag = ({ solid, children }: { solid?: boolean; children: ReactNode }) => <span className={`cc-tag${solid ? ' solid' : ''}`}>{children}</span>;

export default function CommandCentre() {
  const { user, mustEnrolTotp, badges } = useUser();
  const router = useRouter();
  const founder = isFounder(user.role);
  useEffect(() => { if (!founder) router.replace('/dashboard'); }, [founder, router]);
  const { data, error, loading, reload } = useApi<Overview>(founder ? '/command-centre' : null);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [lead, setLead] = useState<Lead | null>(null);
  const [pausing, setPausing] = useState(false);
  const [telegram, setTelegram] = useState(false);

  // Coming back to the iPad tab shows current records, not this morning's.
  useEffect(() => {
    const h = () => { if (document.visibilityState === 'visible') reload(); };
    document.addEventListener('visibilitychange', h);
    return () => document.removeEventListener('visibilitychange', h);
  }, [reload]);

  if (!founder) return null;
  const today = data?.today ?? '';
  const open = data?.decisions.ok ? data.decisions.data.rows.filter((d) => !d.expired) : null;
  const due = data?.tasks.ok ? data.tasks.data.rows.filter((t) => t.due && t.due <= today) : null;
  const m = data?.money.ok ? data.money.data : null;
  const paused = data?.agents.ok ? data.agents.data.paused : null;
  const first = loading && !data;
  const p = { loading: first, retry: reload };
  const count = (v: unknown[] | null) => (v ? v.length : '—');

  return (
    <Page title="Command centre" eyebrow="NexCove Studio" sub={today ? new Date(`${today}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : ' '}
      actions={<>
        <button className="btn" onClick={() => setTelegram(true)} disabled={!data}><Icon name="bell" />Notifications</button>
        <button className="btn" onClick={reload} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button>
      </>}>
      {mustEnrolTotp && <div className="cc-strip"><Icon name="lock" /><div className="grow">Turn on two-step sign-in. This screen can approve requests and control your agents. <Link className="link" href="/settings/account?enrol=1">Set it up</Link></div></div>}
      {error && <div style={{ marginBottom: 16 }}><ErrorBox message={data ? `${error} The figures below are from the last successful load.` : error} onRetry={reload} /></div>}
      {data && !data.notionConnected && <div className="cc-strip"><Icon name="alert" /><div className="grow"><strong>Studio records are not connected yet.</strong> Money works now. Decisions, tasks, leads, projects and agents appear once the Notion key is added.</div></div>}
      {m?.sampleData && <div className="cc-strip"><Icon name="alert" /><div className="grow"><strong>Sample data.</strong> The money figures below are not real.</div></div>}

      <div className="grid g4 cc-kpis">
        <a href="#decisions"><Kpi loading={first} dark label="Decisions waiting" value={count(open)} foot={open ? (badges.pendingApprovals ? `Plus ${badges.pendingApprovals} in Ledger` : open.length ? 'No answer means no' : 'Nothing needs you') : 'Not available'} /></a>
        <a href="#today"><Kpi loading={first} label="Tasks due" value={count(due)} foot={due ? `${due.filter((t) => t.due! < today).length} late` : 'Not available'} /></a>
        <a href="#money"><Kpi loading={first} label="Cash in bank" value={m ? compact(m.cash.total) : '—'} foot={m ? (m.provisional ? 'Provisional' : 'From Ledger') : 'Not available'} /></a>
        <a href="#money"><Kpi loading={first} label="Overdue invoices" value={m ? compact(m.overdue.total) : '—'} foot={m ? `${m.overdue.count} invoice${m.overdue.count === 1 ? '' : 's'}` : 'Not available'} /></a>
      </div>

      <div className="grid cc-main mt16">
        <div className="stack">
          <Panel<Rows<Decision>> title="Decisions" id="decisions" block={data?.decisions} {...p}>{(d) => <Decisions rows={d.rows} today={today} open={setDecision} />}</Panel>
          {badges.pendingApprovals > 0 && <Link className="card cc-row" href="/approvals"><span className="grow"><strong>Expenses and discounts to approve in Ledger</strong><span className="cc-meta">These can also be waiting for a Finance Admin</span></span><Tag solid>{badges.pendingApprovals}</Tag><Icon name="chevron" size={14} /></Link>}
          <Panel<Rows<Task>> title="Today" id="today" block={data?.tasks} {...p}>{(d) => <Tasks rows={d.rows} today={today} reload={reload} />}</Panel>
          <Panel<Rows<Project>> title="Projects" block={data?.projects} {...p}>{(d) => <Projects rows={d.rows} today={today} ledger={m?.projects ?? null} />}</Panel>
        </div>
        <div className="stack">
          <Panel<AgentsData> title="Agents" block={data?.agents} {...p} actions={<button className={`btn sm${paused ? '' : ' primary'}`} onClick={() => setPausing(true)}>{paused ? 'Let them run' : 'Pause all'}</button>}>{(d) => <Agents d={d} />}</Panel>
          <Panel<MoneyData> title="Money" id="money" block={data?.money} {...p} actions={<Link className="btn sm" href="/dashboard">Open</Link>}>{(d) => <Money d={d} />}</Panel>
        </div>
      </div>
      <div className="stack mt16">
        <Panel<Rows<Lead>> title="Pipeline" block={data?.leads} {...p}>{(d) => <Pipeline rows={d.rows} more={d.more} today={today} open={setLead} />}</Panel>
      </div>

      {decision && <DecisionDrawer d={decision} today={today} close={() => setDecision(null)} done={() => { setDecision(null); reload(); }} />}
      {lead && <LeadDrawer l={lead} today={today} close={() => setLead(null)} done={() => { setLead(null); reload(); }} />}
      {pausing && paused !== null && <PauseDialog paused={paused} close={() => setPausing(false)} done={() => { setPausing(false); reload(); }} />}
      {telegram && data && <TelegramDialog block={data.notifications} close={() => setTelegram(false)} reload={reload} />}
    </Page>
  );
}

const amount = (d: Decision) => (d.amount === null ? null : d.currency ? money(d.amount, d.currency) : `${amountsHidden() ? MASK : d.amount.toLocaleString('en-GB')} (currency MISSING)`);

function Decisions({ rows, today, open }: { rows: Decision[]; today: string; open: (d: Decision) => void }) {
  if (!rows.length) return <None>Nothing is waiting for you.</None>;
  const sorted = [...rows].sort((a, b) => Number(a.expired) - Number(b.expired));
  return (
    <ul className="cc-list">{sorted.map((d) => (
      <li key={d.id}>
        <button className="cc-row" onClick={() => open(d)}>
          <span className="grow"><strong>{or(d.action)}</strong><span className="cc-meta">{[d.department, amount(d)].filter(Boolean).join(' · ')}</span></span>
          {d.expired ? <Tag>Expired</Tag> : d.dueDate ? <Tag solid={d.dueDate <= today}>{day(d.dueDate, today)}</Tag> : <Tag>No date</Tag>}
          <Icon name="chevron" size={14} />
        </button>
      </li>
    ))}</ul>
  );
}

function DecisionDrawer({ d, today, close, done }: { d: Decision; today: string; close: () => void; done: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sure, setSure] = useState<'Approved' | 'Declined' | 'Changes requested' | null>(null);
  const blocked = d.expired ? 'This request has expired, which means no. The agent must ask again.' : d.missing.length ? `It cannot be approved yet. Missing: ${d.missing.join(', ')}.` : null;
  const hidden = useAmountsHidden();
  // Never approve an amount you cannot see.
  const blind = hidden && (d.amount !== null || [d.action, d.reason, d.evidence, d.risk, d.recommendation, d.ifDeclined].some((x) => veil(x) !== x));
  const send = async () => {
    setBusy(true); setErr(null);
    try {
      await post(`/command-centre/decisions/${d.id}`, { decision: sure, version: d.version });
      toast(sure === 'Approved' ? 'Approved and recorded.' : sure === 'Declined' ? 'Declined and recorded.' : 'Changes requested.');
      done();
    } catch (e) { setErr((e as Error).message); setSure(null); }
    setBusy(false);
  };
  const facts: [string, ReactNode][] = [
    ['Asked by', d.department], ['For', d.recipient], ['Amount', amount(d) ?? 'None'], ['Answer by', d.dueDate ? day(d.dueDate, today) : null],
    ['Why', d.reason], ['Evidence', d.evidence], ['Risk', d.risk], ['Agent suggests', d.recommendation], ['If you decline', d.ifDeclined],
  ];
  return (
    <Drawer title="Decision" onClose={close} footer={sure ? (
      <><span className="grow">{sure === 'Approved' ? 'Approve exactly this?' : sure === 'Declined' ? 'Decline this?' : 'Send it back for changes?'}</span><button className="btn" onClick={() => setSure(null)} disabled={busy}>Back</button><button className="btn primary" onClick={send} disabled={busy || (blind && sure === 'Approved')}>{busy ? 'Saving…' : 'Yes, confirm'}</button></>
    ) : (
      <><button className="btn ghost" onClick={() => setSure('Changes requested')}>Ask for changes</button><button className="btn" onClick={() => setSure('Declined')}>Decline</button><button className="btn primary" disabled={!!blocked || blind} onClick={() => setSure('Approved')}>Approve</button></>
    )}>
      <div className="stack">
        <h3 className="cc-title">{or(d.action)}</h3>
        {err && <ErrorBox message={err} />}
        {blocked && <div className="cc-strip" style={{ margin: 0 }}><Icon name="alert" /><div>{blocked}</div></div>}
        {blind && !blocked && <ShowFirst />}
        <dl className="cc-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{or(v)}</dd></div>)}</dl>
        <p className="muted small">Approving records your decision. It does not send, pay or publish anything.</p>
      </div>
    </Drawer>
  );
}

function Tasks({ rows, today, reload }: { rows: Task[]; today: string; reload: () => void }) {
  const toast = useToast();
  const [done, setDone] = useState<string[]>([]);
  const [all, setAll] = useState(false);
  const mine = rows.filter((t) => t.assignee !== 'Agent');
  const due = mine.filter((t) => t.due && t.due <= today);
  const list = all ? mine : due;
  const set = async (t: Task, v: boolean) => {
    setDone((x) => (v ? [...x, t.id] : x.filter((i) => i !== t.id)));
    try { await post(`/command-centre/tasks/${t.id}`, { done: v }); toast(v ? 'Task done.' : 'Task reopened.'); if (!v) reload(); }
    catch (e) { setDone((x) => (v ? x.filter((i) => i !== t.id) : [...x, t.id])); toast((e as Error).message, 'bad'); }
  };
  return (
    <>
      {!list.length ? <None>{all ? 'No open tasks.' : 'Nothing is due today.'}</None> : (
        <ul className="cc-list">{list.map((t) => {
          const off = done.includes(t.id);
          return (
            <li key={t.id}><label className="cc-row cc-task" data-done={off || undefined}>
              <input type="checkbox" checked={off} onChange={(e) => set(t, e.target.checked)} />
              <span className="grow"><strong>{or(t.title)}</strong>{(t.priority || t.status === 'Waiting' || t.assignee === 'Freelancer') && <span className="cc-meta">{[t.priority && `${t.priority} priority`, t.status === 'Waiting' && 'Waiting', t.assignee === 'Freelancer' && 'Freelancer'].filter(Boolean).join(' · ')}</span>}</span>
              {t.due ? <Tag solid={t.due < today}>{t.due < today ? `Late · ${date(t.due)}` : day(t.due, today)}</Tag> : <Tag>No date</Tag>}
            </label></li>
          );
        })}</ul>
      )}
      {mine.length > due.length && <button className="cc-more" onClick={() => setAll(!all)}>{all ? 'Show only what is due' : `Show all ${mine.length} open tasks`}</button>}
    </>
  );
}

function Money({ d }: { d: MoneyData }) {
  const rows: [string, ReactNode][] = [
    ['Cash in bank', money(d.cash.total)], ['Awaiting settlement', money(d.cash.awaitingSettlement)],
    [`Overdue (${d.overdue.count})`, money(d.overdue.total)], [`Unpaid, not yet due (${d.notYetDue.count})`, money(d.notYetDue.total)],
    ['Revenue this month', money(d.thisMonth.revenue)], ['Expenses this month', money(d.thisMonth.expenses)],
    [`Lowest cash in 13 weeks (week ${d.lowest.week}, estimate)`, money(d.lowest.closing)],
  ];
  const age = d.latestLedgerEntry ? Math.floor((Date.now() - Date.parse(d.latestLedgerEntry)) / 86_400_000) : null;
  return (
    <div className="card-body">
      <dl className="cc-money">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <ul className="cc-notes">
        <li>{age === null ? 'Ledger has no entries yet.' : age > 7 ? <strong>The last Ledger entry was {age} days ago, so these figures may be out of date.</strong> : `Last Ledger entry: ${when(d.latestLedgerEntry)}`}</li>
        {d.warnings.filter((w) => !w.includes('sample data')).map((w) => <li key={w}>{veil(w)}</li>)}
      </ul>
      {d.overdue.invoices.length > 0 && <><div className="label mt16">Overdue</div><ul className="cc-list flush">{d.overdue.invoices.slice(0, 5).map((i) => (
        <li key={i.number}><Link className="cc-row" href={`/invoices?search=${encodeURIComponent(i.number)}`}><span className="grow"><strong>{i.client}</strong><span className="cc-meta">{i.number} · {i.daysOverdue} days late</span></span><span className="num">{money(i.balance, i.currency)}</span></Link></li>
      ))}</ul></>}
    </div>
  );
}

function Agents({ d }: { d: AgentsData }) {
  const on = d.departments.filter((x) => x.on).map((x) => x.name);
  return (
    <>
      <div className={`cc-state${d.paused ? ' off' : ''}`}>
        <i aria-hidden /><div><strong>{d.paused ? 'All agents are paused' : 'Agents may run'}</strong><div className="small">{d.paused ? 'They stop as soon as they start.' : 'They follow their schedule.'} Extra departments on: {on.length ? on.join(', ') : 'none'}.</div></div>
      </div>
      {!d.runs.length ? <None>No agent has run yet.</None> : (
        <ul className="cc-list">{d.runs.slice(0, 5).map((r) => (
          <li key={r.id} className="cc-row"><span className="grow"><strong>{or(r.title)}</strong><span className="cc-meta">{when(r.time) ?? 'Time MISSING'}</span>{r.result !== 'Success' && r.error && <span className="cc-meta">{veil(r.error)}</span>}</span><Tag solid={r.result === 'Failed' || r.result === 'Partial'}>{r.result === 'Skipped - paused' ? 'Skipped' : or(r.result)}</Tag></li>
        ))}</ul>
      )}
    </>
  );
}

function PauseDialog({ paused, close, done }: { paused: boolean; close: () => void; done: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const go = async () => {
    setBusy(true); setErr(null);
    try { await post('/command-centre/agents/pause', { paused: !paused }); toast(paused ? 'Agents may run again.' : 'All agents are paused.'); done(); }
    catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <Confirm title={paused ? 'Let the agents run?' : 'Pause all agents?'} confirmLabel={paused ? 'Let them run' : 'Pause all'} busy={busy} onClose={close} onConfirm={go}
      body={paused ? 'Scheduled agents will work again at their next set time. They still cannot pay, send or publish.' : 'Every agent stops at its next check of this switch. Nothing is deleted.'}>
      {err && <ErrorBox message={err} />}
    </Confirm>
  );
}

const key = (l: Lead) => (l.name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
function Pipeline({ rows, more, today, open }: { rows: Lead[]; more: boolean; today: string; open: (l: Lead) => void }) {
  const [stage, setStage] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  if (!rows.length) return <None>No leads yet.</None>;
  const seen = new Map<string, number>();
  rows.forEach((l) => { if (key(l)) seen.set(key(l), (seen.get(key(l)) ?? 0) + 1); });
  const inPlay = rows.filter((l) => (stage ? l.stage === stage : l.stage !== 'Won' && l.stage !== 'Lost or later'));
  // Follow-ups that are due come first, then the best fit.
  const isDue = (l: Lead) => !!l.nextDate && l.nextDate <= today;
  const list = [...inPlay].sort((a, b) => Number(isDue(b)) - Number(isDue(a)) || (b.fit ?? -1) - (a.fit ?? -1));
  const max = Math.max(1, ...STAGES.map((s) => rows.filter((l) => l.stage === s).length));
  const lost = rows.filter((l) => !l.stage || !STAGES.includes(l.stage)).length;
  return (
    <>
      <div className="cc-stages" role="group" aria-label="Filter by stage">{STAGES.map((s) => {
        const c = rows.filter((l) => l.stage === s).length;
        return <button key={s} aria-pressed={stage === s} onClick={() => { setStage(stage === s ? null : s); setAll(false); }}><span className="n">{c}</span><span className="s">{s}</span><span className="b"><i style={{ width: `${(c / max) * 100}%` }} /></span></button>;
      })}</div>
      {(lost > 0 || more) && <p className="cc-none">{lost > 0 && `${lost} lead${lost === 1 ? ' has' : 's have'} no stage. `}{more && 'Only the first 500 leads are shown.'}</p>}
      {!list.length ? <None>No leads {stage ? `in “${stage}”` : 'in play'}.</None> : (
        <ul className="cc-list cc-two">{list.slice(0, all ? undefined : 8).map((l) => (
          <li key={l.id}><button className="cc-row" onClick={() => open(l)}>
            <span className="cc-fit" title="Fit score out of 10">{l.fit ?? '?'}</span>
            <span className="grow"><strong>{or(l.name)}</strong><span className="cc-meta">{veil(l.nextStep) ?? 'Next step MISSING'}</span></span>
            {l.consent === 'Opted out' ? <Tag solid>Opted out</Tag> : (seen.get(key(l)) ?? 0) > 1 ? <Tag>Possible duplicate</Tag> : isDue(l) ? <Tag solid>Follow up</Tag> : l.nextDate ? <Tag>{day(l.nextDate, today)}</Tag> : null}
            <Icon name="chevron" size={14} />
          </button></li>
        ))}</ul>
      )}
      {list.length > 8 && <button className="cc-more" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${list.length}`}</button>}
    </>
  );
}

function LeadDrawer({ l, today, close, done }: { l: Lead; today: string; close: () => void; done: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ stage: l.stage ?? '', nextStep: l.nextStep ?? '', nextDate: l.nextDate ?? '', contactedOn: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const out = l.consent === 'Opted out';
  const contacted = () => setF((x) => ({ ...x, contactedOn: today, stage: x.stage === 'Researched' || !x.stage ? 'Contacted' : x.stage }));
  const save = async () => {
    setBusy(true); setErr(null);
    // Only what you changed is sent, so nothing an agent wrote meanwhile is overwritten.
    const body: Record<string, unknown> = {};
    if (f.stage && f.stage !== l.stage) body.stage = f.stage;
    if (f.nextStep.trim() !== (l.nextStep ?? '')) body.nextStep = f.nextStep.trim();
    if (f.nextDate !== (l.nextDate ?? '')) body.nextDate = f.nextDate || null;
    if (f.contactedOn) body.contactedOn = f.contactedOn;
    if (!Object.keys(body).length) return close();
    try { await post(`/command-centre/leads/${l.id}`, body); toast('Lead updated.'); done(); } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  return (
    <Drawer title="Lead" onClose={close} footer={<><button className="btn" onClick={close}>Cancel</button><button className="btn primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></>}>
      <div className="stack">
        <h3 className="cc-title">{or(l.name)}</h3>
        {err && <ErrorBox message={err} />}
        {out && <div className="cc-strip" style={{ margin: 0 }}><Icon name="alert" /><div>This business asked not to be contacted.</div></div>}
        <dl className="cc-facts">{([['Problem seen', l.problem], ['Contact', l.contact], ['Fit', l.fit === null ? null : `${l.fit} out of 10`], ['Consent', l.consent], ['First contacted', l.firstContacted ? date(l.firstContacted) : 'Not yet'], ['Source', l.source ? <a className="link" href={l.source} target="_blank" rel="noreferrer noopener">Open source</a> : null]] as [string, ReactNode][]).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{or(v)}</dd></div>)}</dl>
        {!l.firstContacted && !out && <button className="btn" onClick={contacted} disabled={!!f.contactedOn}>{f.contactedOn ? 'Marked as contacted today. Save to keep it.' : 'I contacted them today'}</button>}
        <Field label="Stage">{(id) => <select id={id} className="input" value={f.stage} onChange={(e) => setF({ ...f, stage: e.target.value })}>{!l.stage && <option value="">MISSING</option>}{STAGES.map((s) => <option key={s} disabled={out && s !== 'Lost or later' && s !== l.stage}>{s}</option>)}</select>}</Field>
        <Field label="Next step">{(id) => <textarea id={id} className="input" maxLength={500} value={f.nextStep} onChange={(e) => setF({ ...f, nextStep: e.target.value })} />}</Field>
        <Field label="Next date">{(id) => <input id={id} type="date" className="input" value={f.nextDate} onChange={(e) => setF({ ...f, nextDate: e.target.value })} />}</Field>
      </div>
    </Drawer>
  );
}

function Projects({ rows, today, ledger }: { rows: Project[]; today: string; ledger: MoneyData['projects'] | null }) {
  if (!rows.length) return <None>No active projects.</None>;
  return (
    <ul className="cc-list">{rows.map((p) => {
      const l = p.ledgerProject ? ledger?.find((x) => x.code === p.ledgerProject) : undefined;
      return (
        <li key={p.id} className="cc-row cc-project">
          <span className="grow">
            <strong>{or(p.name)}</strong>
            <span className="cc-meta">{[p.client, p.status].filter(Boolean).join(' · ')}</span>
            <span className="cc-meta">Next: {veil(p.nextMilestone) ?? 'MISSING'}{p.blocker && <><br />Blocker: {veil(p.blocker)}</>}</span>
            <span className="cc-meta">{l ? `Contract ${money(l.contractValue, l.currency)} · margin ${l.marginPercent === null ? 'no revenue yet' : pct(n(l.marginPercent), 0)}` : p.ledgerProject ? `${p.ledgerProject} was not found in Ledger` : 'Ledger project number MISSING'}</span>
          </span>
          <span className="cc-side"><Tag solid={p.health !== 'On track' && !!p.health}>{or(p.health)}</Tag><span className="cc-meta">{p.deadline ? `${p.deadline < today ? 'Was due' : 'Due'} ${day(p.deadline, today)}` : 'Deadline MISSING'}</span></span>
        </li>
      );
    })}</ul>
  );
}

function TelegramDialog({ block, close, reload }: { block: Block<NotifyData>; close: () => void; reload: () => void }) {
  const toast = useToast();
  const [link, setLink] = useState<{ url: string; bot: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const act = async (path: string, ok?: string) => {
    setBusy(true); setErr(null);
    try { const r = await post<{ url: string; bot: string }>(`/command-centre/telegram/${path}`); if (path === 'start') setLink(r); if (ok) toast(ok); if (path !== 'start' && path !== 'test') { setLink(null); reload(); } }
    catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  const d = block.ok ? block.data : null;
  return (
    <Modal title="Telegram notifications" onClose={close}>
      <div className="stack">
        {err && <ErrorBox message={err} />}
        {!d ? <ErrorBox message={block.ok ? '' : block.error} onRetry={reload} /> : !d.botReady ? <p><strong>Not set up yet.</strong> The Telegram bot token has to be added in Vercel first.</p> : d.connected ? (
          <>
            <p><strong>Connected.</strong> You are told about decisions, due tasks and follow-ups, payments, overdue invoices, project risks and agent runs. Each one is sent once.</p>
            <dl className="cc-facts">
              <div><dt>Last sent</dt><dd>{when(d.lastSentAt) ?? 'Nothing yet'}</dd></div>
              <div><dt>Studio changes</dt><dd>{d.instant ? 'Sent when Notion reports a change' : 'Once a day only'}</dd></div>
              <div><dt>Daily check</dt><dd>{d.daily ? 'On, about 06:00' : 'Off'}</dd></div>
              {d.lastError && <div><dt>Last problem</dt><dd>{d.lastError.slice(25)} ({when(d.lastError.slice(0, 24))})</dd></div>}
            </dl>
            <div className="row"><button className="btn primary" disabled={busy} onClick={() => act('test', 'Test message sent.')}>Send a test</button><button className="btn" disabled={busy} onClick={() => act('disconnect', 'Telegram disconnected.')}>Disconnect</button></div>
          </>
        ) : link ? (
          <>
            <p>1. Open the bot and press <strong>Start</strong>.</p><a className="btn" href={link.url} target="_blank" rel="noreferrer noopener">Open @{link.bot}</a>
            <p>2. Come back here and finish.</p><button className="btn primary" disabled={busy} onClick={() => act('finish', 'Telegram is connected.')}>{busy ? 'Checking…' : 'I pressed Start'}</button>
          </>
        ) : <><p>Connect your own Telegram. Only your chat gets the messages, and nothing can be approved from Telegram.</p><button className="btn primary" disabled={busy} onClick={() => act('start')}>Connect Telegram</button></>}
        {d?.notionToken && <div><div className="label">Code from Notion</div><p className="small muted">Paste this into Notion to confirm the connection, then save it in Vercel as NOTION_WEBHOOK_TOKEN.</p><code className="cc-code">{d.notionToken}</code></div>}
        <p className="muted small">Messages contain request titles, invoice numbers and amounts. Client names from invoices are left out.</p>
      </div>
    </Modal>
  );
}
