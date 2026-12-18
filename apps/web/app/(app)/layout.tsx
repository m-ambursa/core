'use client';
import { usePathname, useRouter } from 'next/navigation';
import { ReactNode, useCallback, useEffect, useState } from 'react';
import { ApiError, get } from '@/lib/api';
import { isManagement } from '@/lib/roles';
import { Badges, Me, UserCtx } from '@/lib/user';
import { Sidebar } from '@/components/Sidebar';
import { ToastProvider } from '@/components/Toast';
import { ErrorBox } from '@/components/ui';
import { Emblem } from '@/components/Logo';

const STAFF_ALLOWED = ['/projects', '/expenses', '/settings/account'];

export default function AppLayout({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<{ user: Me; mustEnrolTotp: boolean } | null>(null);
  const [badges, setBadges] = useState<Badges>({ overdueInvoices: 0, unmatchedTransactions: 0, pendingApprovals: 0 });
  const [error, setError] = useState<string | null>(null);
  const path = usePathname();
  const router = useRouter();

  const load = useCallback(() => {
    setError(null);
    get<{ user: Me; mustEnrolTotp: boolean }>('/auth/me')
      .then(setMe)
      .catch((e: ApiError) => { if (e.status !== 401) setError(e.message); });
  }, []);
  const refreshBadges = useCallback(() => { get<Badges>('/badges').then(setBadges).catch(() => undefined); }, []);

  useEffect(load, [load]);
  useEffect(() => { if (me) refreshBadges(); }, [me, path, refreshBadges]);
  useEffect(() => {
    if (me && !isManagement(me.user.role) && !STAFF_ALLOWED.some((p) => path.startsWith(p))) router.replace('/expenses');
  }, [me, path, router]);

  if (error) return <div style={{ padding: 40, maxWidth: 560 }}><ErrorBox message={error} onRetry={load} /></div>;
  if (!me) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--muted)', gap: 12 }} aria-busy="true">
        <Emblem size={20} color="#171717" /> Loading Ledger…
      </div>
    );
  }
  return (
    <UserCtx.Provider value={{ user: me.user, mustEnrolTotp: me.mustEnrolTotp, badges, refreshBadges }}>
      <ToastProvider>
        <a href="#main" className="sr-only">Skip to content</a>
        <div className="shell">
          <Sidebar />
          <div className="main">{children}</div>
        </div>
      </ToastProvider>
    </UserCtx.Provider>
  );
}
