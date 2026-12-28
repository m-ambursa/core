import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { Role } from '@prisma/client';

// Label that marks an address as open without signing in.
export const IS_PUBLIC = 'isPublic';
// @Public(): sets that label.
export const Public = () => SetMetadata(IS_PUBLIC, true);

// Label that lists the roles allowed on an address.
export const ROLES = 'roles';
// @Roles(...): sets the list.
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

// The people who run the business.
export const MANAGEMENT: Role[] = ['FOUNDER', 'PARTNER', 'FINANCE_ADMIN'];
// The people who handle money.
export const FINANCE: Role[] = ['FOUNDER', 'FINANCE_ADMIN'];

/**
 * Roles added for NexCove Hardware. They are deny-by-default: a route without @Roles
 * is open to the original four roles only, unless it is marked @AnyRole().
 */
export const HARDWARE_ONLY: Role[] = ['SALES', 'PROCUREMENT', 'VIEWER'];
// Label for addresses any signed-in person may use.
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
// canSeeCosts: true if this role may see cost prices and margins.
export const canSeeCosts = (r: Role) => HW_COSTS.includes(r);

// What we know about the signed-in person during a request.
export interface AuthUser {
  // Database id.
  id: string;
  // Sign-in email.
  email: string;
  // Display name.
  name: string;
  // Role, which decides what they may do.
  role: Role;
  // Whether two-factor sign-in is switched on.
  totpEnabled: boolean;
}

// @CurrentUser(): hands a handler the signed-in user.
export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  // Read it from the request.
  return ctx.switchToHttp().getRequest().user;
});

// @Ip(): hands a handler the caller's network address.
export const Ip = createParamDecorator((_: unknown, ctx: ExecutionContext): string | undefined => {
  // Get the request.
  const req = ctx.switchToHttp().getRequest();
  // Behind a proxy the first forwarded address is the caller; otherwise use the socket's.
  return (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() || req.ip;
});
