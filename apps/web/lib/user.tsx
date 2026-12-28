'use client';
import { createContext, useContext } from 'react';
import type { Role } from './roles';

// The signed-in person.
export interface Me {
  id: string;
  email: string;
  name: string;
  role: Role;
  totpEnabled: boolean;
  lastLoginAt: string | null;
}
// Counts shown in the menu.
export interface Badges {
  overdueInvoices: number;
  unmatchedTransactions: number;
  pendingApprovals: number;
}

// Shares these with every page.
export const UserCtx = createContext<{
  user: Me;
  mustEnrolTotp: boolean;
  badges: Badges;
  refreshBadges: () => void;
} | null>(null);

/** The signed-in person and the counts shown in the menu. */
export function useUser() {
  // Read the shared details.
  const c = useContext(UserCtx);
  // Only works inside the app layout.
  if (!c) throw new Error('useUser must be used inside the app layout');
  return c;
}
