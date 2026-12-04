import {
  EnableTotpDto,
  enableTotpSchema,
  LoginDto,
  loginSchema,
  VerifyTotpDto,
  verifyTotpSchema,
} from '@dsdukan/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AuthenticatedStaff, CurrentStaff } from '../../common/auth/current-staff.decorator';
import {
  ACCESS_COOKIE_NAME,
  JwtCookieAuthGuard,
  REFRESH_COOKIE_NAME,
} from '../../common/auth/jwt-cookie-auth.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AuthService, IssuedTokens, StaffSessionView } from './auth.service';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  private isSecureCookie(): boolean {
    return process.env.COOKIE_SECURE === 'true';
  }

  private setAuthCookies(reply: FastifyReply, tokens: IssuedTokens): void {
    const secure = this.isSecureCookie();
    reply.setCookie(ACCESS_COOKIE_NAME, tokens.accessToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure,
      path: '/',
      maxAge: 900,
    });
    reply.setCookie(REFRESH_COOKIE_NAME, tokens.refreshToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure,
      path: '/api/v1/auth',
      maxAge: 604_800,
    });
  }

  private clearAuthCookies(reply: FastifyReply): void {
    const secure = this.isSecureCookie();
    reply.clearCookie(ACCESS_COOKIE_NAME, { path: '/', httpOnly: true, sameSite: 'lax', secure });
    reply.clearCookie(REFRESH_COOKIE_NAME, {
      path: '/api/v1/auth',
      httpOnly: true,
      sameSite: 'lax',
      secure,
    });
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body(new ZodValidationPipe(loginSchema)) dto: LoginDto,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<{ requiresTotp: true; preAuthToken: string } | { requiresTotp: false; staff: StaffSessionView }> {
    const result = await this.authService.login(dto, {
      ipAddress: req.ip,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
    });

    if (result.requiresTotp) {
      return result;
    }

    this.setAuthCookies(reply, result.tokens);
    return { requiresTotp: false, staff: result.staff };
  }

  @Post('verify-totp')
  @HttpCode(HttpStatus.OK)
  async verifyTotp(
    @Body(new ZodValidationPipe(verifyTotpSchema)) dto: VerifyTotpDto,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<{ staff: StaffSessionView }> {
    const result = await this.authService.verifyTotp(dto, {
      ipAddress: req.ip,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
    });
    this.setAuthCookies(reply, result.tokens);
    return { staff: result.staff };
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<{ staff: StaffSessionView }> {
    try {
      const result = await this.authService.refresh(req.cookies?.[REFRESH_COOKIE_NAME]);
      this.setAuthCookies(reply, result.tokens);
      return { staff: result.staff };
    } catch (err) {
      this.clearAuthCookies(reply);
      throw err;
    }
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<{ ok: true }> {
    await this.authService.logout(req.cookies?.[REFRESH_COOKIE_NAME]);
    this.clearAuthCookies(reply);
    return { ok: true };
  }

  @Get('me')
  @UseGuards(JwtCookieAuthGuard)
  async me(@CurrentStaff() staff: AuthenticatedStaff): Promise<{ staff: StaffSessionView }> {
    return { staff: await this.authService.getMe(staff.staffId) };
  }

  @Post('totp/setup')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtCookieAuthGuard)
  setupTotp(@CurrentStaff() staff: AuthenticatedStaff): { secret: string; otpauthUrl: string } {
    return this.authService.setupTotp(staff.email);
  }

  @Post('totp/enable')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtCookieAuthGuard)
  async enableTotp(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Body(new ZodValidationPipe(enableTotpSchema)) dto: EnableTotpDto,
  ): Promise<{ isTotpEnabled: boolean }> {
    return this.authService.enableTotp(
      {
        staffId: staff.staffId,
        staffEmail: staff.email,
        ipAddress: staff.ipAddress,
        userAgent: staff.userAgent,
      },
      dto,
    );
  }
}
