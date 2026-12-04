import { getEffectivePermissions } from '@dsdukan/shared';
import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { StaffService } from '../../modules/staff/staff.service';
import { AuthenticatedStaff } from './current-staff.decorator';
import { JwtTokenService } from './jwt-token.service';

export const ACCESS_COOKIE_NAME = 'ds_access';
export const REFRESH_COOKIE_NAME = 'ds_refresh';

type AuthenticatedRequest = FastifyRequest & { staff?: AuthenticatedStaff };

@Injectable()
export class JwtCookieAuthGuard implements CanActivate {
  constructor(
    private readonly jwtTokenService: JwtTokenService,
    private readonly staffService: StaffService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = req.cookies?.[ACCESS_COOKIE_NAME];
    if (!token) {
      throw new UnauthorizedException('Missing access cookie');
    }

    const payload = this.jwtTokenService.verifyAccessToken(token);
    const staff = await this.staffService.findById(payload.sub);
    if (!staff || !staff.isActive) {
      throw new UnauthorizedException('Staff session inactive');
    }

    req.staff = {
      staffId: staff._id.toString(),
      email: staff.email,
      name: staff.name,
      role: staff.role,
      permissions: getEffectivePermissions(staff.role, staff.customPermissions),
      ipAddress: req.ip,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
    };
    return true;
  }
}
