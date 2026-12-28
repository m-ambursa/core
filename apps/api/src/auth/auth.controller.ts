import { Body, Controller, Get, HttpCode, Post, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { config } from '../config';
import { AuthUser, CurrentUser, Ip, Public, AnyRole } from '../common/decorators';
import { COOKIE } from '../common/guards';
import { ChangePasswordDto, LoginDto, TotpCodeDto } from './auth.dto';
import { AuthService } from './auth.service';

/** Sign-in, sign-out, password change and two-step sign-in set-up. */
@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService) {}

  @Public()
  @Throttle({ default: { limit: 8, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  // POST sign in; at most 8 tries a minute.
  async login(@Body() dto: LoginDto, @Ip() ip: string, @Res({ passthrough: true }) res: Response) {
    // Check the details.
    const { token, user, mustEnrolTotp } = await this.auth.login(dto.email, dto.password, dto.totp, ip);
    // Store the sign-in in a secure cookie.
    res.cookie(COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.cookieSecure,
      path: '/',
      maxAge: config.jwtTtlHours * 3600_000,
    });
    return { user, mustEnrolTotp };
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  // POST sign out: clear the cookie.
  logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  }

  @Get('me')
  @AnyRole()
  // GET the signed-in user.
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user);
  }

  @Post('totp/setup')
  @AnyRole()
  // POST start two-step set-up.
  totpSetup(@CurrentUser() user: AuthUser) {
    return this.auth.totpSetup(user);
  }

  @Post('totp/enable')
  @AnyRole()
  @HttpCode(200)
  // POST turn two-step on.
  totpEnable(@CurrentUser() user: AuthUser, @Body() dto: TotpCodeDto) {
    return this.auth.totpEnable(user, dto.code);
  }

  @Post('password')
  @AnyRole()
  @HttpCode(200)
  // POST change password.
  password(@CurrentUser() user: AuthUser, @Body() dto: ChangePasswordDto) {
    return this.auth.changePassword(user, dto.currentPassword, dto.newPassword);
  }
}
