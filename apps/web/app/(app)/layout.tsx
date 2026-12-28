'use client';
import { usePathname, useRouter } from 'next/navigation';
import { ReactNode, useCallback, useEffect, useState } from 'react';
import { ApiError, get } from '@/lib/api';
import { startAmounts } from '@/lib/amounts';
import { allowedPath, homeFor, isHardwareOnly } from '@/lib/roles';
import { Badges, Me, UserCtx } from '@/lib/user';
import { NAV_DRAWER_QUERY, NAV_STORAGE_KEY, NavCtx } from '@/lib/nav';
import { Sidebar } from '@/components/Sidebar';
import { ToastProvider } from '@/components/Toast';
import { SessionGate } from '@/components/SignIn';
import { ErrorBox } from '@/components/ui';
import { Emblem } from '@/components/Logo';

// The frame around every signed-in page.
export default function AppLayout({ children }: { children: ReactNode }) {
  // Who is signed in.
  const [me, setMe] = useState<{ user: Me; mustEnrolTotp: boolean } | null>(null);
  // Menu counts.
  const [badges, setBadges] = useState<Badges>({
    overdueInvoices: 0,
    unmatchedTransactions: 0,
    pendingApprovals: 0,
  });
  // Load error.
  const [error, setError] = useState<string | null>(null);
  // Current address.
  const path = usePathname();
  const router = useRouter();
  // Menu narrowed on desktop.
  const [collapsed, setCollapsed] = useState(false);
  // Menu open on phones.
  const [mobileOpen, setMobileOpen] = useState(false);

  // Restore the desktop rail choice after mount (localStorage is not available during prerender).
  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(NAV_STORAGE_KEY) === '1');
    } catch {
      /* private mode */
    }
  }, []);
  // A link tap in the drawer navigates; close it so the page is visible.
  useEffect(() => {
    setMobileOpen(false);
  }, [path]);
  // While the phone menu is open: Escape closes it and the page stays still.
  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [mobileOpen]);
  // toggle: open or narrow the menu.
  const toggle = useCallback(() => {
    if (window.matchMedia(NAV_DRAWER_QUERY).matches) {
      setMobileOpen((o) => !o);
      return;
    }
    setCollapsed((c) => {
      try {
        localStorage.setItem(NAV_STORAGE_KEY, c ? '0' : '1');
      } catch {
        /* private mode */
      }
      return !c;
    });
  }, []);
  const closeMobile = useCallback(() => setMobileOpen(false), []);

  // load: ask who is signed in.
  const load = useCallback(() => {
    setError(null);
    get<{ user: Me; mustEnrolTotp: boolean }>('/auth/me')
      .then(setMe)
      .catch((e: ApiError) => {
        // A 401 is handled by the sign-in gate.
        if (e.status !== 401) setError(e.message);
      });
  }, []);
  // refreshBadges: fetch the menu counts.
  const refreshBadges = useCallback(() => {
    get<Badges>('/badges')
      .then(setBadges)
      .catch(() => undefined);
  }, []);

  // Restore the show or hide choice for amounts.
  useEffect(startAmounts, []);
  useEffect(load, [load]);
  // Badges count invoices, bank lines and approvals: hardware-only roles have none of these.
  useEffect(() => {
    if (me && !isHardwareOnly(me.user.role)) refreshBadges();
  }, [me, path, refreshBadges]);
  // Send people away from pages their role can't open.
  useEffect(() => {
    if (me && !allowedPath(me.user.role, path)) router.replace(homeFor(me.user.role));
  }, [me, path, router]);

  // Error, loading, or the app itself.
  const content = error ? (
    <div style={{ padding: 40, maxWidth: 560 }}>
      <ErrorBox message={error} onRetry={load} />
    </div>
  ) : !me ? (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: 'var(--muted)',
        gap: 12,
      }}
      aria-busy="true"
    >
      <Emblem size={20} color="#171717" /> Loading Ledger…
    </div>
  ) : (
    // Share the user and menu with every page.
    <UserCtx.Provider value={{ user: me.user, mustEnrolTotp: me.mustEnrolTotp, badges, refreshBadges }}>
      <NavCtx.Provider value={{ collapsed, mobileOpen, toggle, closeMobile }}>
        <ToastProvider>
          <a href="#main" className="sr-only">
            Skip to content
          </a>
          <div className={`shell${collapsed ? ' collapsed' : ''}${mobileOpen ? ' nav-open' : ''}`}>
            <Sidebar />
            {mobileOpen && <div className="nav-scrim" onClick={closeMobile} aria-hidden />}
            <div className="main">{children}</div>
          </div>
        </ToastProvider>
      </NavCtx.Provider>
    </UserCtx.Provider>
  );
  // Asks to sign in again when the session ends.
  return <SessionGate user={me?.user}>{content}</SessionGate>;
}
