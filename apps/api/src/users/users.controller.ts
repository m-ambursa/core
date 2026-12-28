import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { IsBoolean, IsEmail, IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { AuditService } from '../core/audit.service';
import { PrismaService } from '../core/prisma.service';
import { AuthUser, CurrentUser, MANAGEMENT, Roles } from '../common/decorators';

// A new person.
class InviteDto {
  @IsEmail() email: string;
  @IsString() @MinLength(2) @MaxLength(120) name: string;
  @IsEnum(Role) role: Role;
}
// Changes to a person.
class UpdateUserDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(120) name?: string;
  @IsOptional() @IsEnum(Role) role?: Role;
  @IsOptional() @IsBoolean() active?: boolean;
}

// oneTimePassword: a random starter password.
const oneTimePassword = () => randomBytes(9).toString('base64url');
// Fields safe to send out.
const select = {
  id: true,
  email: true,
  name: true,
  role: true,
  active: true,
  totpEnabled: true,
  lastLoginAt: true,
  createdAt: true,
};

/** People with access. Only the Founder can add, change or reset them. */
@Controller('users')
export class UsersController {
  constructor(
    // The services this one uses.
    private prisma: PrismaService,
    private audit: AuditService,
  ) {}

  @Get()
  @Roles(...MANAGEMENT)
  // GET everyone.
  list() {
    return this.prisma.user.findMany({ select, orderBy: { createdAt: 'asc' } });
  }

  @Post()
  @Roles('FOUNDER')
  // invite: add a person.
  async invite(@Body() dto: InviteDto, @CurrentUser() me: AuthUser) {
    const email = dto.email.toLowerCase().trim();
    // The email must be new.
    if (await this.prisma.user.findUnique({ where: { email } }))
      throw new BadRequestException(`${email} already has an account.`);
    // Make their starter password.
    const password = oneTimePassword();
    // Create the account.
    const user = await this.prisma.user.create({
      data: { email, name: dto.name, role: dto.role, passwordHash: await bcrypt.hash(password, 12) },
      select,
    });
    // Record it.
    await this.audit.log({
      userId: me.id,
      action: 'user.invite',
      entity: 'User',
      entityId: user.id,
      summary: `${me.name} invited ${user.name} as ${user.role}.`,
    });
    // The password is shown this once.
    return { user, oneTimePassword: password };
  }

  @Patch(':id')
  @Roles('FOUNDER')
  // update: change a person.
  async update(@Param('id') id: string, @Body() dto: UpdateUserDto, @CurrentUser() me: AuthUser) {
    // Load them.
    const target = await this.prisma.user.findUnique({ where: { id } });
    if (!target) throw new NotFoundException('User not found.');
    // The founder cannot lock themselves out.
    if (id === me.id && ((dto.role && dto.role !== 'FOUNDER') || dto.active === false)) {
      throw new BadRequestException(
        'You cannot remove your own Founder access. Ask another Founder to do it.',
      );
    }
    // Save.
    const user = await this.prisma.user.update({ where: { id }, data: dto, select });
    // Describe what changed.
    const changes = [
      dto.role && dto.role !== target.role ? `role ${target.role} → ${dto.role}` : null,
      dto.active !== undefined && dto.active !== target.active
        ? dto.active
          ? 'reactivated'
          : 'deactivated'
        : null,
      dto.name && dto.name !== target.name ? 'renamed' : null,
    ].filter(Boolean);
    // Record it.
    await this.audit.log({
      userId: me.id,
      action: 'user.update',
      entity: 'User',
      entityId: id,
      summary: `${me.name} updated ${user.name}: ${changes.join(', ') || 'no changes'}.`,
    });
    return user;
  }

  @Post(':id/reset')
  @Roles('FOUNDER')
  // reset: new password, two-step off.
  async reset(@Param('id') id: string, @CurrentUser() me: AuthUser) {
    // Make the password.
    const password = oneTimePassword();
    // Save it.
    const user = await this.prisma.user.update({
      where: { id },
      data: { passwordHash: await bcrypt.hash(password, 12), totpEnabled: false, totpSecret: null },
      select,
    });
    // Record it.
    await this.audit.log({
      userId: me.id,
      action: 'user.reset',
      entity: 'User',
      entityId: id,
      summary: `${me.name} reset the password and two-factor sign-in for ${user.name}.`,
    });
    return { user, oneTimePassword: password };
  }
}
