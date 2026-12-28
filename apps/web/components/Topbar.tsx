'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, Fragment, useEffect, useRef, useState } from 'react';
import { post } from '@/lib/api';
import { initials } from '@/lib/format';
import { ROLE_LABEL, isManagement } from '@/lib/roles';
import { useUser } from '@/lib/user';
import { useNav } from '@/lib/nav';
import { AmountsButton } from './Amounts';
import { Icon } from './Icon';

// One step of the breadcrumb.
export type Crumb = { label: string; href?: string };

/** Route a search term: INV… → invoices, QT… → quotations, TXN/PSK/NIP → transactions, otherwise clients. */
// searchTarget: where a search goes.
export function searchTarget(q: string) {
  const s = q.trim();
  const u = s.toUpperCase();
  // Invoice numbers.
  if (u.startsWith('INV')) return `/invoices?search=${encodeURIComponent(s)}`;
  // Quotation numbers.
  if (u.startsWith('QT')) return `/quotations?search=${encodeURIComponent(s)}`;
  // Payment references.
  if (/^(TXN|PSK|NIP|NCL)/.test(u)) return `/transactions?search=${encodeURIComponent(s)}`;
  // Otherwise a client.
  return `/clients?search=${encodeURIComponent(s)}`;
}

// The top bar.
export function Topbar({ crumbs }: { crumbs: Crumb[] }) {
  const { user, badges } = useUser();
  const nav = useNav();
  const router = useRouter();
  // Account menu open.
  const [open, setOpen] = useState(false);
  // Search text.
  const [q, setQ] = useState('');
  const menuRef = useRef<HTMLDivElement>(null);

  // Close the menu on a click outside.
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);

  // submit: run the search.
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (q.trim()) router.push(searchTarget(q));
  };

  // signOut: end the session.
  const signOut = async () => {
    await post('/auth/logout').catch(() => undefined);
    window.location.href = '/login';
  };

  return (
    <header className="topbar">
      {/* Phone menu button. */}
      <button
        type="button"
        className="icon-btn nav-toggle"
        onClick={nav.toggle}
        aria-controls="sidebar"
        aria-label={nav.mobileOpen ? 'Close menu' : 'Open menu'}
        aria-expanded={nav.mobileOpen}
      >
        <Icon name={nav.mobileOpen ? 'x' : 'menu'} />
      </button>
      {/* Collapse sidebar button. */}
      <button
        type="button"
        className="icon-btn rail-toggle-top"
        onClick={nav.toggle}
        aria-controls="sidebar"
        aria-label={nav.collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        title={nav.collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        aria-expanded={!nav.collapsed}
      >
        <Icon name="panel" />
      </button>
      {/* Breadcrumb. */}
      <nav className="crumbs" aria-label="Breadcrumb">
        {crumbs.map((c, i) => (
          <Fragment key={i}>
            {i > 0 && <span className="sep">/</span>}
            {c.href && i < crumbs.length - 1 ? (
              <Link href={c.href}>{c.label}</Link>
            ) : (
              <span className={i === crumbs.length - 1 ? 'here' : ''}>{c.label}</span>
            )}
          </Fragment>
        ))}
      </nav>
      {/* Search, for management. */}
      {isManagement(user.role) ? (
        <form className="search" role="search" onSubmit={submit}>
          <Icon name="search" size={14} />
          <label className="sr-only" htmlFor="global-search">
            Search
          </label>
          <input
            id="global-search"
            placeholder="Search clients, INV-, QT-, TXN- references"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </form>
      ) : (
        <div style={{ marginLeft: 'auto' }} />
      )}
      {/* Hide amounts. */}
      <AmountsButton />
      {/* Approvals waiting. */}
      {isManagement(user.role) && (
        <Link
          href="/approvals"
          className="icon-btn"
          aria-label={`Approvals, ${badges.pendingApprovals} pending`}
        >
          <Icon name="bell" />
          {badges.pendingApprovals > 0 && <span className="dot">{badges.pendingApprovals}</span>}
        </Link>
      )}
      {/* Account menu. */}
      <div style={{ position: 'relative' }} ref={menuRef}>
        <button
          className="icon-btn"
          style={{ width: 40 }}
          onClick={() => setOpen((o) => !o)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="Account menu"
        >
          <span className="avatar">{initials(user.name)}</span>
        </button>
        {open && (
          <div className="menu" role="menu">
            <div className="who">
              <strong>{user.name}</strong>
              <div className="muted small">{ROLE_LABEL[user.role]}</div>
              <div className="muted small">{user.email}</div>
            </div>
            {/* Account page. */}
            <Link href="/settings/account" role="menuitem" onClick={() => setOpen(false)}>
              Account &amp; security
            </Link>
            {/* Sign out. */}
            <button role="menuitem" onClick={signOut}>
              Sign out
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
