'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useUser } from '@/lib/user';
import { isFinance, isManagement } from '@/lib/roles';
import { Icon } from './Icon';
import { Logo } from './Logo';

type Item = { href: string; label: string; icon: string; badge?: number; show?: boolean };

export function Sidebar() {
  const path = usePathname();
  const { user, badges } = useUser();
  const m = isManagement(user.role);
  const groups: { title: string; items: Item[] }[] = [
    { title: 'Overview', items: [{ href: '/dashboard', label: 'Dashboard', icon: 'dashboard', show: m }] },
    { title: 'Business', items: [
      { href: '/clients', label: 'Clients', icon: 'clients', show: m },
      { href: '/projects', label: 'Projects', icon: 'projects' },
      { href: '/quotations', label: 'Quotations', icon: 'quote', show: m },
      { href: '/invoices', label: 'Invoices', icon: 'invoice', show: m, badge: badges.overdueInvoices },
    ] },
    { title: 'Finance', items: [
      { href: '/payments', label: 'Payments', icon: 'payments', show: m },
      { href: '/transactions', label: 'Transactions', icon: 'transactions', show: m, badge: badges.unmatchedTransactions },
      { href: '/expenses', label: 'Expenses', icon: 'expenses' },
      { href: '/accounting', label: 'Accounting', icon: 'accounting', show: m },
      { href: '/reconciliation', label: 'Reconciliation', icon: 'reconcile', show: isFinance(user.role) || user.role === 'PARTNER' },
    ] },
    { title: 'Insights', items: [{ href: '/reports', label: 'Reports', icon: 'reports', show: m }] },
    { title: 'Administration', items: [
      { href: '/team', label: 'Team & Permissions', icon: 'team', show: m },
      { href: '/approvals', label: 'Approvals', icon: 'approvals', show: m, badge: badges.pendingApprovals },
      { href: '/settings', label: 'Settings', icon: 'settings', show: m },
    ] },
  ];
  return (
    <aside className="sidebar" aria-label="Main navigation">
      <div className="sidebar-brand">
        <Link href={m ? '/dashboard' : '/projects'} aria-label="NexCove Ledger home"><Logo variant="light" size={18} /></Link>
        <span className="word">LEDGER</span>
      </div>
      <nav className="nav">
        {groups.map((g) => {
          const items = g.items.filter((i) => i.show !== false);
          if (!items.length) return null;
          return (
            <div className="nav-group" key={g.title}>
              <span className="eyebrow">{g.title}</span>
              {items.map((i) => {
                const active = path === i.href || (path.startsWith(i.href + '/') && !(i.href === '/accounting' && false));
                return (
                  <Link key={i.href} href={i.href} aria-current={active ? 'page' : undefined}>
                    <Icon name={i.icon} />
                    <span>{i.label}</span>
                    {!!i.badge && <span className="badge" aria-label={`${i.badge} need attention`}>{i.badge}</span>}
                  </Link>
                );
              })}
            </div>
          );
        })}
      </nav>
      <div className="sidebar-foot">Reporting currency NGN · ₦</div>
    </aside>
  );
}
