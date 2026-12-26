import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { authenticator } from 'otplib';
import { AuditService } from '../core/audit.service';
import { PrismaService } from '../core/prisma.service';
import { SettingsService } from '../core/settings.service';
import { AuthUser } from '../common/decorators';

// Compared against when the email is unknown, so both failures take the same time.
const DUMMY_HASH = bcrypt.hashSync('nexcove-dummy-password', 12);

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private jwt: JwtService,
    private audit: AuditService,
    private settings: SettingsService,
  ) {}

  async login(email: string, password: string, totp: string | undefined, ip?: string) {
    const user = await this.prisma.user.findUnique({ where: { email: email.toLowerCase().trim() } });
    const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !ok || !user.active) {
      await this.audit.log({
        userId: user?.id,
        action: 'auth.failed',
        entity: 'User',
        entityId: user?.id,
        summary: `Failed sign-in for ${email}.`,
        ip,
      });
      throw new UnauthorizedException('The email or password is incorrect.');
    }
    if (user.totpEnabled) {
      if (!totp)
        throw new UnauthorizedException({
          message: 'Enter the 6-digit code from your authenticator app.',
          requiresTotp: true,
        });
      if (!user.totpSecret || !authenticator.verify({ token: totp, secret: user.totpSecret })) {
        await this.audit.log({
          userId: user.id,
          action: 'auth.failed',
          entity: 'User',
          entityId: user.id,
          summary: `Wrong authenticator code for ${user.email}.`,
          ip,
        });
        throw new UnauthorizedException({
          message: 'That authenticator code is not valid. Try the current code.',
          requiresTotp: true,
        });
      }
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await this.audit.log({
      userId: user.id,
      action: 'auth.login',
      entity: 'User',
      entityId: user.id,
      summary: `${user.name} signed in.`,
      ip,
    });
    const token = await this.jwt.signAsync({ sub: user.id, role: user.role });
    const policy = await this.settings.get('policy');
    const mustEnrolTotp = policy.requireTotpForManagement && user.role !== 'STAFF' && !user.totpEnabled;
    return { token, user: this.publicUser(user), mustEnrolTotp };
  }

  publicUser(u: {
    id: string;
    email: string;
    name: string;
    role: string;
    totpEnabled: boolean;
    lastLoginAt?: Date | null;
  }) {
    return {
      id: u.id,
      email: u.email,
      name: u.name,
      role: u.role,
      totpEnabled: u.totpEnabled,
      lastLoginAt: u.lastLoginAt ?? null,
    };
  }

  async me(user: AuthUser) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    const policy = await this.settings.get('policy');
    return {
      user: this.publicUser(u),
      mustEnrolTotp: policy.requireTotpForManagement && u.role !== 'STAFF' && !u.totpEnabled,
    };
  }

  async totpSetup(user: AuthUser) {
    const secret = authenticator.generateSecret();
    await this.prisma.user.update({
      where: { id: user.id },
      data: { totpSecret: secret, totpEnabled: false },
    });
    return { secret, otpauthUrl: authenticator.keyuri(user.email, 'NexCove Ledger', secret) };
  }

  async totpEnable(user: AuthUser, code: string) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (!u.totpSecret) throw new BadRequestException('Start the authenticator set-up first.');
    if (!authenticator.verify({ token: code, secret: u.totpSecret }))
      throw new BadRequestException(
        'That code is not valid. Check the time on your phone and try the current code.',
      );
    await this.prisma.user.update({ where: { id: u.id }, data: { totpEnabled: true } });
    await this.audit.log({
      userId: u.id,
      action: 'auth.totp',
      entity: 'User',
      entityId: u.id,
      summary: `${u.name} turned on two-factor sign-in.`,
    });
    return { totpEnabled: true };
  }

  async changePassword(user: AuthUser, current: string, next: string) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (!(await bcrypt.compare(current, u.passwordHash)))
      throw new BadRequestException('The current password is incorrect.');
    await this.prisma.user.update({
      where: { id: u.id },
      data: { passwordHash: await bcrypt.hash(next, 12) },
    });
    await this.audit.log({
      userId: u.id,
      action: 'auth.password',
      entity: 'User',
      entityId: u.id,
      summary: `${u.name} changed their password.`,
    });
    return { ok: true };
  }
}
