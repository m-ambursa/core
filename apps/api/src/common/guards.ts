import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Role } from '@prisma/client';
import { PrismaService } from '../core/prisma.service';
import { ANY_ROLE, HARDWARE_ONLY, IS_PUBLIC, ROLES } from './decorators';

// Name of the cookie that holds the sign-in token.
export const COOKIE = 'nc_token';

/** Checks who is signed in. Every address needs a sign-in unless it is marked @Public(). */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  // Services this guard needs, supplied by the framework.
  constructor(
    private reflector: Reflector,
    private jwt: JwtService,
    private prisma: PrismaService,
  ) {}

  // canActivate: decides whether a request may continue.
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    // Look for @Public() on the handler first, then on its controller.
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()]);
    // Public addresses need no sign-in.
    if (isPublic) return true;
    // Get the incoming request.
    const req = ctx.switchToHttp().getRequest();
    // The Authorization header, if one was sent.
    const header = req.headers.authorization as string | undefined;
    // Prefer the cookie; otherwise accept a "Bearer" token from the header.
    const token: string | undefined =
      req.cookies?.[COOKIE] ?? (header?.startsWith('Bearer ') ? header.slice(7) : undefined);
    // No token means not signed in.
    if (!token) throw new UnauthorizedException('Sign in to continue.');
    // The token's contents: the user's id.
    let payload: { sub: string };
    try {
      // Check the signature and expiry.
      payload = await this.jwt.verifyAsync(token);
    } catch {
      // A bad or expired token is rejected.
      throw new UnauthorizedException('Your session has expired. Sign in again.');
    }
    // Re-read the user on every request so deactivation and role changes apply at once.
    // Look the user up by the id in the token.
    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    // Refuse missing or deactivated accounts.
    if (!user || !user.active) throw new UnauthorizedException('This account is not active.');
    // Attach the user to the request for later steps.
    req.user = {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      totpEnabled: user.totpEnabled,
    };
    // Allow the request.
    return true;
  }
}

/** Checks the role listed in @Roles(). The Founder can always go through. */
@Injectable()
export class RolesGuard implements CanActivate {
  // Reads the labels set by the decorators.
  constructor(private reflector: Reflector) {}

  // canActivate: decides whether this role may use the address.
  canActivate(ctx: ExecutionContext): boolean {
    // Roles listed with @Roles(), if any.
    const roles = this.reflector.getAllAndOverride<Role[]>(ROLES, [ctx.getHandler(), ctx.getClass()]);
    // The signed-in user placed on the request by the first guard.
    const user = ctx.switchToHttp().getRequest().user;
    if (!user) return true; // public route
    // No roles listed on this address.
    if (!roles || roles.length === 0) {
      // Hardware-only roles never inherit access to routes written before they existed.
      // Newer hardware-only roles are refused here by default...
      if (
        HARDWARE_ONLY.includes(user.role) &&
        // ...unless the address is marked as open to any role.
        !this.reflector.getAllAndOverride<boolean>(ANY_ROLE, [ctx.getHandler(), ctx.getClass()])
      ) {
        // Refuse.
        throw new ForbiddenException('Your role does not have access to this action.');
      }
      // The original roles are allowed.
      return true;
    }
    // The Founder, or a listed role, may continue.
    if (user.role === 'FOUNDER' || roles.includes(user.role)) return true;
    // Everyone else is refused.
    throw new ForbiddenException('Your role does not have access to this action.');
  }
}
