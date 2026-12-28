'use client';
import Link from 'next/link';
import { use, useState } from 'react';
import { date, initials, money } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { useUser } from '@/lib/user';
import { canEdit } from '@/lib/roles';
import { ClientDrawer } from '@/components/ClientDrawer';
import { Icon } from '@/components/Icon';
import { Page } from '@/components/Page';
import { Card, Chip, Empty, ErrorBox, InvoiceChip, Kpi, Money, Skeleton } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
// One client's profile.
export default function ClientProfile({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { user } = useUser();
  // The client.
  const { data: c, error, loading, reload } = useApi<any>(`/clients/${id}`);
  // Editing?
  const [edit, setEdit] = useState(false);
  // Breadcrumbs.
  const crumbs = [{ label: 'Clients', href: '/clients' }, { label: c?.name ?? 'Client' }];
  // Load failed.
  if (error)
    return (
      <Page title="Client" crumbs={crumbs}>
        <ErrorBox message={error} onRetry={reload} />
      </Page>
    );
  // Still loading.
  if (loading || !c)
    return (
      <Page title="Loading…" crumbs={crumbs}>
        <div className="card">
          <Skeleton rows={6} />
        </div>
      </Page>
    );
  // Money summary.
  const s = c.summary;
  return (
    <Page
      crumbs={crumbs}
      title={
        <span className="row" style={{ gap: 14 }}>
          <span className="avatar lg">{initials(c.name)}</span>
          <span>
            {c.name}
            <div className="sub muted" style={{ fontSize: 13, fontWeight: 400 }}>
              <span className="mono">{c.code}</span> · {c.industry ?? 'Client'} · {c.city ?? ''}
            </div>
          </span>
        </span>
      }
      // Buttons for editors.
      actions={
        canEdit(user.role) && (
          <>
            <button className="btn" onClick={() => setEdit(true)}>
              Edit details
            </button>
            <Link className="btn" href={`/quotations/new?clientId=${c.id}`}>
              New quotation
            </Link>
            <Link className="btn primary" href={`/invoices/new?clientId=${c.id}`}>
              <Icon name="plus" />
              New invoice
            </Link>
          </>
        )
      }
    >
      <div className="grid g4">
        <Kpi
          // Headline figures.
          label="Billed"
          value={money(s.billed, c.currency)}
          foot={
            c.currency !== 'NGN'
              ? money(s.billedNgn)
              : `${c.invoices.filter((i: any) => i.status !== 'DRAFT' && i.status !== 'VOID').length} invoices`
          }
        />
        <Kpi
          label="Received"
          value={money(s.received, c.currency)}
          foot={
            s.paidOnTime ? `${s.paidOnTime.count} of ${s.paidOnTime.of} paid on time` : 'No paid invoices yet'
          }
        />
        <Kpi
          label="Outstanding"
          value={money(s.outstanding, c.currency)}
          foot={
            s.overdueCount ? (
              <span className="neg">{money(s.overdue, c.currency)} overdue</span>
            ) : s.nextDue ? (
              `Next due ${date(s.nextDue.dueDate)}`
            ) : (
              'Nothing due'
            )
          }
        />
        <Kpi
          label="Average days to pay"
          value={s.averageDaysToPay ?? '—'}
          foot={`Terms: ${c.paymentTermsDays} days`}
        />
      </div>
      <div className="grid g-1-2 mt16">
        <div className="stack">
          {/* Left: details, contacts and projects. */}
          <Card
            title={c.kind === 'INDIVIDUAL' ? 'Customer and billing' : 'Company and billing'}
            actions={
              <Chip tone="neutral" plain>
                {c.kind === 'INDIVIDUAL' ? 'Individual (B2C)' : 'Business (B2B)'}
              </Chip>
            }
          >
            {/* Warn when company details are missing. */}
            {c.missingCompanyDetails?.length > 0 && (
              <div className="alert warn" role="status" style={{ marginBottom: 12 }}>
                <div>
                  Missing for invoices and receipts: {c.missingCompanyDetails.join(', ')}.
                  {canEdit(user.role) && (
                    <>
                      {' '}
                      <button className="btn sm" onClick={() => setEdit(true)}>
                        Add details
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
            {/* Billing details. */}
            <dl className="kv">
              {c.kind !== 'INDIVIDUAL' && (
                <>
                  <dt>Registered name</dt>
                  <dd>{c.legalName ?? '—'}</dd>
                  <dt>RC number</dt>
                  <dd className="mono">{c.rcNumber ?? '—'}</dd>
                  <dt>TIN</dt>
                  <dd className="mono">{c.tin ?? '—'}</dd>
                </>
              )}
              <dt>Phone</dt>
              <dd>{c.phone ?? '—'}</dd>
              <dt>Address</dt>
              <dd>{[c.address, c.city, c.country].filter(Boolean).join(', ') || '—'}</dd>
              <dt>Accounts email</dt>
              <dd>{c.email ?? '—'}</dd>
              <dt>Currency</dt>
              <dd className="mono">{c.currency}</dd>
              <dt>VAT</dt>
              <dd>{c.vatApplicable ? 'Charged at 7.5%' : 'Not charged'}</dd>
            </dl>
          </Card>
          <Card title="Contacts" pad={false}>
            {!c.contacts.length ? (
              // Contacts.
              <Empty title="No contacts recorded." />
            ) : (
              <table className="t compact">
                <tbody>
                  {c.contacts.map((p: any) => (
                    <tr key={p.id}>
                      <td>
                        <strong>{p.name}</strong>
                        {p.isBilling && (
                          <>
                            {' '}
                            <Chip tone="neutral" plain>
                              Billing
                            </Chip>
                          </>
                        )}
                        <div className="sub">{p.title}</div>
                      </td>
                      <td className="small">
                        {p.email}
                        <div className="sub">{p.phone}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          <Card title="Projects" pad={false}>
            {!c.projects.length ? (
              // Projects.
              <Empty title="No projects yet." />
            ) : (
              <table className="t compact">
                <tbody>
                  {c.projects.map((p: any) => (
                    <tr key={p.id}>
                      <td>
                        <Link className="link" href={`/projects/${p.id}`}>
                          {p.name}
                        </Link>
                        <div className="sub mono">{p.code}</div>
                      </td>
                      <td className="num">
                        {money(p.netInvoiced, p.currency)}
                        <div className="sub">of {money(p.contractValue, p.currency)}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
        <div className="stack">
          <Card title="Invoice history" pad={false}>
            {/* Right: invoices and payments. */}
            {!c.invoices.length ? (
              <Empty
                title="No invoices yet."
                action={
                  canEdit(user.role) && (
                    <Link className="btn" href={`/invoices/new?clientId=${c.id}`}>
                      Create invoice
                    </Link>
                  )
                }
              />
            ) : (
              <div className="table-wrap">
                <table className="t">
                  <thead>
                    <tr>
                      <th>Invoice</th>
                      <th>Issued</th>
                      <th>Due</th>
                      <th className="num">Total</th>
                      <th className="num">Balance</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {c.invoices.map((i: any) => (
                      <tr key={i.id}>
                        <td>
                          <Link className="link mono" href={`/invoices/${i.id}`}>
                            {i.number}
                          </Link>
                          <div className="sub">{i.project?.name}</div>
                        </td>
                        <td className="nowrap">{date(i.issueDate)}</td>
                        <td className="nowrap">{date(i.dueDate)}</td>
                        <td className="num">
                          <Money v={i.total} currency={i.currency} />
                        </td>
                        <td className="num">{money(i.balance, i.currency)}</td>
                        <td>
                          <InvoiceChip status={i.status} overdueDays={i.overdueDays} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          <Card title="Payment history" pad={false}>
            {!c.payments.length ? (
              // Payments.
              <Empty title="No payments received yet." />
            ) : (
              <div className="table-wrap">
                <table className="t">
                  <thead>
                    <tr>
                      <th>Receipt</th>
                      <th>Invoice</th>
                      <th>Paid on</th>
                      <th>Method</th>
                      <th className="num">Amount</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {c.payments.map((p: any) => (
                      <tr key={p.id}>
                        <td className="mono">{p.receiptNumber}</td>
                        <td className="mono">{p.invoice?.number ?? 'Hardware deposit'}</td>
                        <td className="nowrap">{date(p.paidAt)}</td>
                        <td className="small">{p.method.replace('_', ' ').toLowerCase()}</td>
                        <td className="num">{money(p.amount, p.currency)}</td>
                        <td>
                          <a
                            className="btn sm"
                            href={`/api/invoices/receipts/${p.id}/pdf`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <Icon name="download" size={14} />
                            PDF
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      </div>
      {edit && <ClientDrawer client={c} onClose={() => setEdit(false)} onSaved={reload} />}
    </Page>
    // Edit panel.
  );
}
