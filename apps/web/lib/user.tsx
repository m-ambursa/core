'use client';
import { createContext, useContext } from 'react';
import type { Role } from './roles';

export interface Me {
  id: string;
  email: string;
  name: string;
  role: Role;
  totpEnabled: boolean;
  lastLoginAt: string | null;
}
export interface Badges {
  overdueInvoices: number;
  unmatchedTransactions: number;
  pendingApprovals: number;
}

export const UserCtx = createContext<{
  user: Me;
  mustEnrolTotp: boolean;
  badges: Badges;
  refreshBadges: () => void;
} | null>(null);

/** The signed-in person and the counts shown in the menu. */
export function useUser() {
  const c = useContext(UserCtx);
  if (!c) throw new Error('useUser must be used inside the app layout');
  return c;
}
