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
  // The services this one uses.
  constructor(
    private prisma: PrismaService,
    private jwt: JwtService,
    private audit: AuditService,
    private settings: SettingsService,
  ) {}

  // login: check the details and sign in.
  async login(email: string, password: string, totp: string | undefined, ip?: string) {
    // Find the account.
    const user = await this.prisma.user.findUnique({ where: { email: email.toLowerCase().trim() } });
    // Check the password, even for unknown emails.
    const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
    // Wrong details or account off:
    if (!user || !ok || !user.active) {
      // record it,
      await this.audit.log({
        userId: user?.id,
        action: 'auth.failed',
        entity: 'User',
        entityId: user?.id,
        summary: `Failed sign-in for ${email}.`,
        ip,
      });
      // and say no.
      throw new UnauthorizedException('The email or password is incorrect.');
    }
    // Two-step accounts need a code.
    if (user.totpEnabled) {
      // None sent: ask for it.
      if (!totp)
        throw new UnauthorizedException({
          message: 'Enter the 6-digit code from your authenticator app.',
          requiresTotp: true,
        });
      // Wrong code:
      if (!user.totpSecret || !authenticator.verify({ token: totp, secret: user.totpSecret })) {
        // record it,
        await this.audit.log({
          userId: user.id,
          action: 'auth.failed',
          entity: 'User',
          entityId: user.id,
          summary: `Wrong authenticator code for ${user.email}.`,
          ip,
        });
        // and say no.
        throw new UnauthorizedException({
          message: 'That authenticator code is not valid. Try the current code.',
          requiresTotp: true,
        });
      }
    }
    // Note the time.
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    // Record the sign-in.
    await this.audit.log({
      userId: user.id,
      action: 'auth.login',
      entity: 'User',
      entityId: user.id,
      summary: `${user.name} signed in.`,
      ip,
    });
    // The sign-in token.
    const token = await this.jwt.signAsync({ sub: user.id, role: user.role });
    // Current rules.
    const policy = await this.settings.get('policy');
    // Must this person set up two-step first?
    const mustEnrolTotp = policy.requireTotpForManagement && user.role !== 'STAFF' && !user.totpEnabled;
    return { token, user: this.publicUser(user), mustEnrolTotp };
  }

  // publicUser: the account fields safe to send out.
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

  // me: the signed-in person.
  async me(user: AuthUser) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    const policy = await this.settings.get('policy');
    return {
      user: this.publicUser(u),
      mustEnrolTotp: policy.requireTotpForManagement && u.role !== 'STAFF' && !u.totpEnabled,
    };
  }

  // totpSetup: create a new authenticator secret.
  async totpSetup(user: AuthUser) {
    const secret = authenticator.generateSecret();
    // Save it, not yet switched on.
    await this.prisma.user.update({
      where: { id: user.id },
      data: { totpSecret: secret, totpEnabled: false },
    });
    // The secret and the QR code link.
    return { secret, otpauthUrl: authenticator.keyuri(user.email, 'NexCove Ledger', secret) };
  }

  // totpEnable: switch two-step on.
  async totpEnable(user: AuthUser, code: string) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    // Set-up must have started.
    if (!u.totpSecret) throw new BadRequestException('Start the authenticator set-up first.');
    // The code must be right.
    if (!authenticator.verify({ token: code, secret: u.totpSecret }))
      throw new BadRequestException(
        'That code is not valid. Check the time on your phone and try the current code.',
      );
    // Switch it on.
    await this.prisma.user.update({ where: { id: u.id }, data: { totpEnabled: true } });
    // Record it.
    await this.audit.log({
      userId: u.id,
      action: 'auth.totp',
      entity: 'User',
      entityId: u.id,
      summary: `${u.name} turned on two-factor sign-in.`,
    });
    return { totpEnabled: true };
  }

  // changePassword: set a new password.
  async changePassword(user: AuthUser, current: string, next: string) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    // The current one must be right.
    if (!(await bcrypt.compare(current, u.passwordHash)))
      throw new BadRequestException('The current password is incorrect.');
    // Save only the scrambled form.
    await this.prisma.user.update({
      where: { id: u.id },
      data: { passwordHash: await bcrypt.hash(next, 12) },
    });
    // Record it.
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
