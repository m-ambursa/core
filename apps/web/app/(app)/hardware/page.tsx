'use client';
import Link from 'next/link';
import { date, money } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { stageLabel } from '@/lib/sales';
import { Page } from '@/components/Page';
import { Card, ErrorBox, Kpi } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
// The Hardware overview page.
export default function HardwareOverview() {
  // This month's figures.
  const { data: d, error, loading, reload } = useApi<any>('/hardware/overview');
  return (
    <Page
      title="Hardware overview"
      eyebrow="Hardware"
      sub={d ? `Sales since ${date(d.from)}, and what needs attention now` : 'This month at a glance'}
    >
      {error && <ErrorBox message={error} onRetry={reload} />}
      {/* Headline numbers. */}
      <div className="grid g4">
        <Kpi
          loading={loading}
          label="Sales this month"
          value={money(d?.sales, 'NGN', { dp: 0 })}
          foot="Delivered and invoiced, before VAT"
        />
        <Kpi
          loading={loading}
          label="Gross profit"
          value={money(d?.grossProfit, 'NGN', { dp: 0 })}
          foot={d?.margin === null || d?.margin === undefined ? 'No sales yet' : `${d.margin}% margin`}
        />
        <Kpi
          loading={loading}
          label="Deposits held"
          value={money(d?.depositsHeld, 'NGN', { dp: 0 })}
          foot="Owed as goods or money back"
        />
        <Kpi
          loading={loading}
          label="Overdue"
          value={money(d?.overdue, 'NGN', { dp: 0 })}
          foot="Invoices past their due date"
        />
      </div>
      <div className="grid g2 mt16">
        {/* Things waiting for someone. */}
        <Card title="Needs attention">
          <dl className="kv">
            <dt>New enquiries</dt>
            <dd>
              <Link className="link" href="/hardware/enquiries">
                {d?.newEnquiries ?? '—'}
              </Link>
            </dd>
            <dt>Open orders</dt>
            <dd>
              <Link className="link" href="/hardware/orders">
                {d?.openOrders ?? '—'}
              </Link>
            </dd>
          </dl>
        </Card>
        {/* Orders counted by stage. */}
        <Card title="Orders by stage">
          <dl className="kv">
            {Object.entries(d?.byStage ?? {}).map(([k, v]) => (
              <div key={k} style={{ display: 'contents' }}>
                <dt>{stageLabel(k)[1]}</dt>
                <dd>{String(v)}</dd>
              </div>
            ))}
            {d && !Object.keys(d.byStage).length && <dd className="muted">No orders yet.</dd>}
          </dl>
        </Card>
      </div>
    </Page>
  );
}
