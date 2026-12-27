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

export const COOKIE = 'nc_token';

/** Checks who is signed in. Every address needs a sign-in unless it is marked @Public(). */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private jwt: JwtService,
    private prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()]);
    if (isPublic) return true;
    const req = ctx.switchToHttp().getRequest();
    const header = req.headers.authorization as string | undefined;
    const token: string | undefined =
      req.cookies?.[COOKIE] ?? (header?.startsWith('Bearer ') ? header.slice(7) : undefined);
    if (!token) throw new UnauthorizedException('Sign in to continue.');
    let payload: { sub: string };
    try {
      payload = await this.jwt.verifyAsync(token);
    } catch {
      throw new UnauthorizedException('Your session has expired. Sign in again.');
    }
    // Re-read the user on every request so deactivation and role changes apply at once.
    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user || !user.active) throw new UnauthorizedException('This account is not active.');
    req.user = {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      totpEnabled: user.totpEnabled,
    };
    return true;
  }
}

/** Checks the role listed in @Roles(). The Founder can always go through. */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<Role[]>(ROLES, [ctx.getHandler(), ctx.getClass()]);
    const user = ctx.switchToHttp().getRequest().user;
    if (!user) return true; // public route
    if (!roles || roles.length === 0) {
      // Hardware-only roles never inherit access to routes written before they existed.
      if (
        HARDWARE_ONLY.includes(user.role) &&
        !this.reflector.getAllAndOverride<boolean>(ANY_ROLE, [ctx.getHandler(), ctx.getClass()])
      ) {
        throw new ForbiddenException('Your role does not have access to this action.');
      }
      return true;
    }
    if (user.role === 'FOUNDER' || roles.includes(user.role)) return true;
    throw new ForbiddenException('Your role does not have access to this action.');
  }
}
