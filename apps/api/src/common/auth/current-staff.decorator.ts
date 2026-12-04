import { Permission, StaffRole } from '@dsdukan/shared';
import { createParamDecorator, ExecutionContext } from '@nestjs/common';

export interface AuthenticatedStaff {
  staffId: string;
  email: string;
  name: string;
  role: StaffRole;
  permissions: Permission[];
  ipAddress?: string;
  userAgent?: string;
}

export const CurrentStaff = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedStaff => {
    const req = ctx.switchToHttp().getRequest<{ staff?: AuthenticatedStaff }>();
    if (!req.staff) {
      throw new Error('AuthenticatedStaff missing on request; ensure JwtCookieAuthGuard is applied');
    }
    return req.staff;
  },
);
