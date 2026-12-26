export type Role = 'FOUNDER' | 'PARTNER' | 'FINANCE_ADMIN' | 'STAFF';

export const ROLE_LABEL: Record<Role, string> = {
  FOUNDER: 'Founder / Studio Lead',
  PARTNER: 'Business Partner',
  FINANCE_ADMIN: 'Finance Admin',
  STAFF: 'Staff',
};

export const isManagement = (r?: Role) => r === 'FOUNDER' || r === 'PARTNER' || r === 'FINANCE_ADMIN';
export const isFinance = (r?: Role) => r === 'FOUNDER' || r === 'FINANCE_ADMIN';
export const isFounder = (r?: Role) => r === 'FOUNDER';
/** Partners can view finance screens but not act on them. */
export const canEdit = (r?: Role) => isManagement(r);
