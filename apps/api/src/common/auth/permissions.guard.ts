import { Permission } from '@dsdukan/shared';
import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthenticatedStaff } from './current-staff.decorator';
import { ANY_PERMISSIONS_KEY, PERMISSIONS_KEY } from './require-permissions.decorator';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredAll = this.reflector.getAllAndOverride<Permission[] | undefined>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );
    const requiredAny = this.reflector.getAllAndOverride<Permission[] | undefined>(
      ANY_PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );

    const hasAllConstraint = Boolean(requiredAll && requiredAll.length > 0);
    const hasAnyConstraint = Boolean(requiredAny && requiredAny.length > 0);

    if (!hasAllConstraint && !hasAnyConstraint) {
      return true;
    }

    const req = context.switchToHttp().getRequest<{ staff?: AuthenticatedStaff }>();
    const staffPerms = new Set(req.staff?.permissions ?? []);

    if (hasAllConstraint && !requiredAll!.every((perm) => staffPerms.has(perm))) {
      throw new ForbiddenException('Insufficient permissions');
    }
    if (hasAnyConstraint && !requiredAny!.some((perm) => staffPerms.has(perm))) {
      throw new ForbiddenException('Insufficient permissions');
    }
    return true;
  }
}
