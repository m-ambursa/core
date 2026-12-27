import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { Role } from '@prisma/client';

export const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const ROLES = 'roles';
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

export const MANAGEMENT: Role[] = ['FOUNDER', 'PARTNER', 'FINANCE_ADMIN'];
export const FINANCE: Role[] = ['FOUNDER', 'FINANCE_ADMIN'];

/**
 * Roles added for NexCove Hardware. They are deny-by-default: a route without @Roles
 * is open to the original four roles only, unless it is marked @AnyRole().
 */
export const HARDWARE_ONLY: Role[] = ['SALES', 'PROCUREMENT', 'VIEWER'];
export const ANY_ROLE = 'anyRole';
/** For routes every signed-in person needs (their own profile, password, two-factor). */
export const AnyRole = () => SetMetadata(ANY_ROLE, true);

/** Hardware catalogue: who may read products (public-facing fields and selling prices). */
export const HW_VIEW: Role[] = ['FOUNDER', 'PARTNER', 'FINANCE_ADMIN', 'SALES', 'PROCUREMENT', 'VIEWER'];
/** Who may create and edit products, categories and suppliers. */
export const HW_EDIT: Role[] = ['FOUNDER', 'PROCUREMENT'];
/** Who may change a product's selling price. */
export const HW_PRICE: Role[] = ['FOUNDER', 'FINANCE_ADMIN'];
/** Who may see suppliers, supplier prices, procurement costs, margins and internal notes. */
export const HW_COSTS: Role[] = ['FOUNDER', 'PARTNER', 'FINANCE_ADMIN', 'PROCUREMENT'];
export const canSeeCosts = (r: Role) => HW_COSTS.includes(r);

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  totpEnabled: boolean;
}

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest().user;
});

export const Ip = createParamDecorator((_: unknown, ctx: ExecutionContext): string | undefined => {
  const req = ctx.switchToHttp().getRequest();
  return (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() || req.ip;
});
