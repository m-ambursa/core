// The roles.
export type Role = 'FOUNDER' | 'PARTNER' | 'FINANCE_ADMIN' | 'STAFF' | 'SALES' | 'PROCUREMENT' | 'VIEWER';

// Their names on screen.
export const ROLE_LABEL: Record<Role, string> = {
  FOUNDER: 'Founder / Studio Lead',
  PARTNER: 'Business Partner',
  FINANCE_ADMIN: 'Finance Admin',
  STAFF: 'Staff',
  SALES: 'Hardware Sales',
  PROCUREMENT: 'Hardware Procurement',
  VIEWER: 'Hardware Viewer',
};

// isManagement: founder, partner or finance.
export const isManagement = (r?: Role) => r === 'FOUNDER' || r === 'PARTNER' || r === 'FINANCE_ADMIN';
// isFinance: founder or finance.
export const isFinance = (r?: Role) => r === 'FOUNDER' || r === 'FINANCE_ADMIN';
// isFounder: founder only.
export const isFounder = (r?: Role) => r === 'FOUNDER';
/** Partners can view finance screens but not act on them. */
// canEdit: may change things.
export const canEdit = (r?: Role) => isManagement(r);

// ---------- NexCove Hardware (mirrors the API's HW_* role lists) ----------
// isHardwareOnly: hardware staff.
export const isHardwareOnly = (r?: Role) => r === 'SALES' || r === 'PROCUREMENT' || r === 'VIEWER';
// hwView: may see hardware.
export const hwView = (r?: Role) => !!r && r !== 'STAFF';
// hwEdit: may edit the catalogue.
export const hwEdit = (r?: Role) => r === 'FOUNDER' || r === 'PROCUREMENT';
// hwPrice: may set prices.
export const hwPrice = (r?: Role) => r === 'FOUNDER' || r === 'FINANCE_ADMIN';
/** Suppliers, supplier prices, landed costs, margins and internal notes. Sales and Viewer never see these. */
// hwCosts: may see costs.
export const hwCosts = (r?: Role) =>
  r === 'FOUNDER' || r === 'PARTNER' || r === 'FINANCE_ADMIN' || r === 'PROCUREMENT';

// hwSell: may sell.
export const hwSell = (r?: Role) => r === 'FOUNDER' || r === 'SALES';
// hwBuy: may buy.
export const hwBuy = (r?: Role) => r === 'FOUNDER' || r === 'PROCUREMENT';
// hwCollect: may take money.
export const hwCollect = (r?: Role) => r === 'FOUNDER' || r === 'FINANCE_ADMIN';
// hwLinks: may send payment links.
export const hwLinks = (r?: Role) => hwSell(r) || hwCollect(r) || r === 'PROCUREMENT';
// hwReports: may see reports.
export const hwReports = (r?: Role) => isManagement(r) || r === 'SALES';

/** Where each role lands after signing in. */
// homeFor: the first page after sign-in.
export const homeFor = (r?: Role) =>
  r === 'FOUNDER'
    ? '/command-centre'
    : isManagement(r)
      ? '/dashboard'
      : isHardwareOnly(r)
        ? '/hardware/orders'
        : '/expenses';

/** Screens a role may open; management roles may open everything. */
// allowedPath: whether a role may open a page.
export function allowedPath(r: Role | undefined, path: string) {
  // Management sees all.
  if (isManagement(r)) return true;
  // Everyone has their account page.
  if (path.startsWith('/settings/account')) return true;
  // Staff: projects and expenses.
  if (r === 'STAFF') return ['/projects', '/expenses'].some((p) => path.startsWith(p));
  // Pages for hardware staff.
  const sales = [
    '/hardware/products',
    '/hardware/categories',
    '/hardware/enquiries',
    '/hardware/quotes',
    '/hardware/orders',
  ];
  // Procurement also sees suppliers and pricing.
  if (r === 'PROCUREMENT')
    return [...sales, '/hardware/suppliers', '/hardware/pricing'].some((p) => path.startsWith(p));
  // Sales also sees reports.
  if (r === 'SALES') return [...sales, '/hardware/reports'].some((p) => path.startsWith(p));
  // Viewers see the basics.
  if (r === 'VIEWER') return sales.some((p) => path.startsWith(p));
  return false;
}
