'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useUser } from '@/lib/user';
import { homeFor, hwCosts, hwReports, hwView, isFinance, isFounder, isManagement } from '@/lib/roles';
import { Icon } from './Icon';
import { Emblem, Logo } from './Logo';
import { useNav } from '@/lib/nav';

type Item = { href: string; label: string; icon: string; badge?: number; show?: boolean };

/** Main menu. It shows only what the person's role can open. */
export function Sidebar() {
  const path = usePathname();
  const { user, badges } = useUser();
  const { collapsed, mobileOpen, closeMobile } = useNav();
  const m = isManagement(user.role);
  const home = homeFor(user.role);
  const groups: { title: string; items: Item[] }[] = [
    {
      title: 'Overview',
      items: [
        { href: '/command-centre', label: 'Command centre', icon: 'command', show: isFounder(user.role) },
        { href: '/dashboard', label: 'Dashboard', icon: 'dashboard', show: m },
      ],
    },
    {
      title: 'Business',
      items: [
        { href: '/clients', label: 'Clients', icon: 'clients', show: m },
        { href: '/projects', label: 'Projects', icon: 'projects', show: m || user.role === 'STAFF' },
        { href: '/quotations', label: 'Quotations', icon: 'quote', show: m },
        { href: '/invoices', label: 'Invoices', icon: 'invoice', show: m, badge: badges.overdueInvoices },
      ],
    },
    {
      title: 'Finance',
      items: [
        { href: '/payments', label: 'Payments', icon: 'payments', show: m },
        {
          href: '/transactions',
          label: 'Transactions',
          icon: 'transactions',
          show: m,
          badge: badges.unmatchedTransactions,
        },
        { href: '/expenses', label: 'Expenses', icon: 'expenses', show: m || user.role === 'STAFF' },
        { href: '/accounting', label: 'Accounting', icon: 'accounting', show: m },
        {
          href: '/reconciliation',
          label: 'Reconciliation',
          icon: 'reconcile',
          show: isFinance(user.role) || user.role === 'PARTNER',
        },
      ],
    },
    {
      title: 'Hardware',
      items: [
        { href: '/hardware', label: 'Overview', icon: 'dashboard', show: m },
        { href: '/hardware/enquiries', label: 'Enquiries', icon: 'bell', show: hwView(user.role) },
        { href: '/hardware/quotes', label: 'Hardware quotes', icon: 'quote', show: hwView(user.role) },
        { href: '/hardware/orders', label: 'Orders', icon: 'invoice', show: hwView(user.role) },
        { href: '/hardware/reports', label: 'Hardware reports', icon: 'reports', show: hwReports(user.role) },
        { href: '/hardware/products', label: 'Products', icon: 'box', show: hwView(user.role) },
        { href: '/hardware/categories', label: 'Categories', icon: 'tree', show: hwView(user.role) },
        { href: '/hardware/suppliers', label: 'Suppliers', icon: 'truck', show: hwCosts(user.role) },
        { href: '/hardware/pricing', label: 'Pricing calculator', icon: 'scale', show: hwCosts(user.role) },
      ],
    },
    { title: 'Insights', items: [{ href: '/reports', label: 'Reports', icon: 'reports', show: m }] },
    {
      title: 'Administration',
      items: [
        { href: '/team', label: 'Team & Permissions', icon: 'team', show: m },
        {
          href: '/approvals',
          label: 'Approvals',
          icon: 'approvals',
          show: m,
          badge: badges.pendingApprovals,
        },
        { href: '/settings', label: 'Settings', icon: 'settings', show: m },
      ],
    },
  ];
  return (
    <aside id="sidebar" className="sidebar" aria-label="Main navigation" data-open={mobileOpen || undefined}>
      <div className="sidebar-brand">
        <Link href={home} aria-label="NexCove Ledger home" className="brand-full">
          <Logo variant="light" size={18} />
        </Link>
        <Link href={home} aria-label="NexCove Ledger home" className="brand-mark">
          <Emblem size={18} color="#FFFFFF" />
        </Link>
        <span className="word">LEDGER</span>
        <button type="button" className="sidebar-close" onClick={closeMobile} aria-label="Close menu">
          <Icon name="x" />
        </button>
      </div>
      <nav className="nav">
        {groups.map((g) => {
          const items = g.items.filter((i) => i.show !== false);
          if (!items.length) return null;
          return (
            <div className="nav-group" key={g.title}>
              <span className="eyebrow">{g.title}</span>
              {items.map((i) => {
                const active =
                  path === i.href || (path.startsWith(i.href + '/') && i.href !== '/hardware');
                return (
                  <Link
                    key={i.href}
                    href={i.href}
                    aria-current={active ? 'page' : undefined}
                    title={collapsed ? i.label : undefined}
                    aria-label={
                      collapsed ? (i.badge ? `${i.label}, ${i.badge} need attention` : i.label) : undefined
                    }
                  >
                    <Icon name={i.icon} />
                    <span className="nav-label">{i.label}</span>
                    {!!i.badge && (
                      <span className="badge" aria-label={`${i.badge} need attention`}>
                        {i.badge}
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>
          );
        })}
      </nav>
      <div className="sidebar-foot">
        <span className="nav-label">Reporting currency NGN · ₦</span>
      </div>
    </aside>
  );
}
