'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { compact } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { isFounder } from '@/lib/roles';
import { useUser } from '@/lib/user';
import { Icon } from '@/components/Icon';
import { Page } from '@/components/Page';
import { ErrorBox, Kpi } from '@/components/ui';
import { Agents, AgentSwitch, AgentSwitchDialog } from '@/components/command-centre/Agents';
import { DecisionDrawer, Decisions } from '@/components/command-centre/Decisions';
import { Money } from '@/components/command-centre/Money';
import { LeadDrawer, Pipeline } from '@/components/command-centre/Pipeline';
import { Projects } from '@/components/command-centre/Projects';
import { Tasks } from '@/components/command-centre/Tasks';
import { TelegramDialog } from '@/components/command-centre/TelegramDialog';
import { Panel, Tag } from '@/components/command-centre/shared';
import type {
  AgentsData,
  Decision,
  Lead,
  MoneyData,
  Overview,
  Project,
  Rows,
  Task,
} from '@/components/command-centre/types';

/** The founder's home screen. Each panel loads and fails on its own, so one broken source never hides the rest. */
// The command centre page.
export default function CommandCentre() {
  // Who is signed in, and menu counts.
  const { user, mustEnrolTotp, badges } = useUser();
  const router = useRouter();
  // Founder only.
  const founder = isFounder(user.role);
  // Send others to the dashboard.
  useEffect(() => {
    if (!founder) router.replace('/dashboard');
  }, [founder, router]);
  // Everything on the screen, in one call.
  const { data, error, loading, reload } = useApi<Overview>(founder ? '/command-centre' : null);
  // Open decision.
  const [decision, setDecision] = useState<Decision | null>(null);
  // Open lead.
  const [lead, setLead] = useState<Lead | null>(null);
  // Is the agent switch popup open?
  const [switching, setSwitching] = useState(false);
  // Is the Telegram popup open?
  const [telegram, setTelegram] = useState(false);

  // Coming back to the iPad tab shows current records, not this morning's.
  // Reload when the tab is shown again.
  useEffect(() => {
    const h = () => {
      if (document.visibilityState === 'visible') reload();
    };
    document.addEventListener('visibilitychange', h);
    return () => document.removeEventListener('visibilitychange', h);
  }, [reload]);

  if (!founder) return null;
  // Today's date from the server.
  const today = data?.today ?? '';
  // Decisions still open.
  const open = data?.decisions.ok ? data.decisions.data.rows.filter((d) => !d.expired) : null;
  // Tasks due or late.
  const due = data?.tasks.ok ? data.tasks.data.rows.filter((t) => t.due && t.due <= today) : null;
  // Money figures.
  const m = data?.money.ok ? data.money.data : null;
  // Are the agents paused?
  const paused = data?.agents.ok ? data.agents.data.paused : null;
  // First load.
  const first = loading && !data;
  // Props shared by every panel.
  const p = { loading: first, retry: reload };
  // count: a number, or a dash when unavailable.
  const count = (v: unknown[] | null) => (v ? v.length : '—');

  return (
    // Agent switch, notifications, refresh.
    <Page
      title="Command centre"
      eyebrow="NexCove Studio"
      sub={
        today
          ? new Date(`${today}T12:00:00Z`).toLocaleDateString('en-GB', {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            })
          : ' '
      }
      actions={
        <>
          {data && <AgentSwitch paused={paused} open={() => setSwitching(true)} />}
          <button className="btn" onClick={() => setTelegram(true)} disabled={!data}>
            <Icon name="bell" />
            Notifications
          </button>
          <button className="btn" onClick={reload} disabled={loading}>
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </>
      }
    >
      {/* Reminder to turn on two-step sign-in. */}
      {mustEnrolTotp && (
        <div className="cc-strip">
          <Icon name="lock" />
          <div className="grow">
            Turn on two-step sign-in. This screen can approve requests and control your agents.{' '}
            <Link className="link" href="/settings/account?enrol=1">
              Set it up
            </Link>
          </div>
        </div>
      )}
      {/* Load error. */}
      {error && (
        <div style={{ marginBottom: 16 }}>
          <ErrorBox
            message={data ? `${error} The figures below are from the last successful load.` : error}
            onRetry={reload}
          />
        </div>
      )}
      {/* Notion not connected yet. */}
      {data && !data.notionConnected && (
        <div className="cc-strip">
          <Icon name="alert" />
          <div className="grow">
            <strong>Studio records are not connected yet.</strong> Money works now. Decisions, tasks, leads,
            projects and agents appear once the Notion key is added.
          </div>
        </div>
      )}
      {/* Sample data warning. */}
      {m?.sampleData && (
        <div className="cc-strip">
          <Icon name="alert" />
          <div className="grow">
            <strong>Sample data.</strong> The money figures below are not real.
          </div>
        </div>
      )}

      {/* Headline numbers. */}
      <div className="grid g4 cc-kpis">
        <a href="#decisions">
          <Kpi
            loading={first}
            dark
            label="Decisions waiting"
            value={count(open)}
            foot={
              open
                ? badges.pendingApprovals
                  ? `Plus ${badges.pendingApprovals} in Ledger`
                  : open.length
                    ? 'No answer means no'
                    : 'Nothing needs you'
                : 'Not available'
            }
          />
        </a>
        <a href="#today">
          <Kpi
            loading={first}
            label="Tasks due"
            value={count(due)}
            foot={due ? `${due.filter((t) => t.due! < today).length} late` : 'Not available'}
          />
        </a>
        <a href="#money">
          <Kpi
            loading={first}
            label="Cash in bank"
            value={m ? compact(m.cash.total) : '—'}
            foot={m ? (m.provisional ? 'Provisional' : 'From Ledger') : 'Not available'}
          />
        </a>
        <a href="#money">
          <Kpi
            loading={first}
            label="Overdue invoices"
            value={m ? compact(m.overdue.total) : '—'}
            foot={m ? `${m.overdue.count} invoice${m.overdue.count === 1 ? '' : 's'}` : 'Not available'}
          />
        </a>
      </div>

      {/* Main columns. */}
      <div className="grid cc-main mt16">
        <div className="stack">
          {/* Decisions. */}
          <Panel<Rows<Decision>> title="Decisions" id="decisions" block={data?.decisions} {...p}>
            {(d) => <Decisions rows={d.rows} today={today} open={setDecision} />}
          </Panel>
          {/* Approvals waiting in Ledger. */}
          {badges.pendingApprovals > 0 && (
            <Link className="card cc-row" href="/approvals">
              <span className="grow">
                <strong>Expenses and discounts to approve in Ledger</strong>
                <span className="cc-meta">These can also be waiting for a Finance Admin</span>
              </span>
              <Tag solid>{badges.pendingApprovals}</Tag>
              <Icon name="chevron" size={14} />
            </Link>
          )}
          {/* Today's tasks. */}
          <Panel<Rows<Task>> title="Today" id="today" block={data?.tasks} {...p}>
            {(d) => <Tasks rows={d.rows} today={today} reload={reload} />}
          </Panel>
          {/* Projects. */}
          <Panel<Rows<Project>> title="Projects" block={data?.projects} {...p}>
            {(d) => <Projects rows={d.rows} today={today} ledger={m?.projects ?? null} />}
          </Panel>
        </div>
        <div className="stack">
          {/* Agents. */}
          <Panel<AgentsData> title="Agents" block={data?.agents} {...p}>
            {(d) => <Agents d={d} />}
          </Panel>
          {/* Money. */}
          <Panel<MoneyData>
            title="Money"
            id="money"
            block={data?.money}
            {...p}
            actions={
              <Link className="btn sm" href="/dashboard">
                Open
              </Link>
            }
          >
            {(d) => <Money d={d} />}
          </Panel>
        </div>
      </div>
      {/* Sales pipeline. */}
      <div className="stack mt16">
        <Panel<Rows<Lead>> title="Pipeline" block={data?.leads} {...p}>
          {(d) => <Pipeline rows={d.rows} more={d.more} today={today} open={setLead} />}
        </Panel>
      </div>

      {/* Decision panel. */}
      {decision && (
        <DecisionDrawer
          d={decision}
          today={today}
          close={() => setDecision(null)}
          done={() => {
            setDecision(null);
            reload();
          }}
        />
      )}
      {/* Lead panel. */}
      {lead && (
        <LeadDrawer
          l={lead}
          today={today}
          close={() => setLead(null)}
          done={() => {
            setLead(null);
            reload();
          }}
        />
      )}
      {/* Agent switch. */}
      {switching && data && (
        <AgentSwitchDialog
          paused={paused}
          connected={data.notionConnected}
          close={() => setSwitching(false)}
          done={() => {
            setSwitching(false);
            reload();
          }}
        />
      )}
      {/* Telegram setup. */}
      {telegram && data && (
        <TelegramDialog block={data.notifications} close={() => setTelegram(false)} reload={reload} />
      )}
    </Page>
  );
}
