export type Role = 'FOUNDER' | 'PARTNER' | 'FINANCE_ADMIN' | 'STAFF' | 'SALES' | 'PROCUREMENT' | 'VIEWER';

export const ROLE_LABEL: Record<Role, string> = {
  FOUNDER: 'Founder / Studio Lead',
  PARTNER: 'Business Partner',
  FINANCE_ADMIN: 'Finance Admin',
  STAFF: 'Staff',
  SALES: 'Hardware Sales',
  PROCUREMENT: 'Hardware Procurement',
  VIEWER: 'Hardware Viewer',
};

export const isManagement = (r?: Role) => r === 'FOUNDER' || r === 'PARTNER' || r === 'FINANCE_ADMIN';
export const isFinance = (r?: Role) => r === 'FOUNDER' || r === 'FINANCE_ADMIN';
export const isFounder = (r?: Role) => r === 'FOUNDER';
/** Partners can view finance screens but not act on them. */
export const canEdit = (r?: Role) => isManagement(r);

// ---------- NexCove Hardware (mirrors the API's HW_* role lists) ----------
export const isHardwareOnly = (r?: Role) => r === 'SALES' || r === 'PROCUREMENT' || r === 'VIEWER';
export const hwView = (r?: Role) => !!r && r !== 'STAFF';
export const hwEdit = (r?: Role) => r === 'FOUNDER' || r === 'PROCUREMENT';
export const hwPrice = (r?: Role) => r === 'FOUNDER' || r === 'FINANCE_ADMIN';
/** Suppliers, supplier prices, landed costs, margins and internal notes. Sales and Viewer never see these. */
export const hwCosts = (r?: Role) =>
  r === 'FOUNDER' || r === 'PARTNER' || r === 'FINANCE_ADMIN' || r === 'PROCUREMENT';

export const hwSell = (r?: Role) => r === 'FOUNDER' || r === 'SALES';
export const hwBuy = (r?: Role) => r === 'FOUNDER' || r === 'PROCUREMENT';
export const hwCollect = (r?: Role) => r === 'FOUNDER' || r === 'FINANCE_ADMIN';
export const hwLinks = (r?: Role) => hwSell(r) || hwCollect(r) || r === 'PROCUREMENT';
export const hwReports = (r?: Role) => isManagement(r) || r === 'SALES';

/** Where each role lands after signing in. */
export const homeFor = (r?: Role) =>
  r === 'FOUNDER'
    ? '/command-centre'
    : isManagement(r)
      ? '/dashboard'
      : isHardwareOnly(r)
        ? '/hardware/orders'
        : '/expenses';

/** Screens a role may open; management roles may open everything. */
export function allowedPath(r: Role | undefined, path: string) {
  if (isManagement(r)) return true;
  if (path.startsWith('/settings/account')) return true;
  if (r === 'STAFF') return ['/projects', '/expenses'].some((p) => path.startsWith(p));
  const sales = ['/hardware/products', '/hardware/categories', '/hardware/enquiries', '/hardware/quotes', '/hardware/orders'];
  if (r === 'PROCUREMENT')
    return [...sales, '/hardware/suppliers', '/hardware/pricing'].some((p) => path.startsWith(p));
  if (r === 'SALES') return [...sales, '/hardware/reports'].some((p) => path.startsWith(p));
  if (r === 'VIEWER') return sales.some((p) => path.startsWith(p));
  return false;
}
