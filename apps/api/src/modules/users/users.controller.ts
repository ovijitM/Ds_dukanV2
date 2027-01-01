import {
  Permission,
  UpdateUserStatusDto,
  updateUserStatusSchema,
  UserStatus,
} from '@dsdukan/shared';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthenticatedStaff, CurrentStaff } from '../../common/auth/current-staff.decorator';
import { JwtCookieAuthGuard } from '../../common/auth/jwt-cookie-auth.guard';
import { PermissionsGuard } from '../../common/auth/permissions.guard';
import {
  RequireAnyPermission,
  RequirePermissions,
} from '../../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import {
  USERS_SORT_OPTIONS,
  MonthlyLeaderboardResult,
  UserDetailView,
  UsersPageResult,
  UsersService,
  UserView,
  UsersSort,
} from './users.service';

@Controller('users')
@UseGuards(JwtCookieAuthGuard, PermissionsGuard)
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  @RequireAnyPermission(Permission.USERS_VIEW, Permission.WALLET_ADJUST_BALANCE)
  async findAll(
    @Query('search') search?: string,
    @Query('status') statusStr?: string,
    @Query('negativeBalanceOnly') negativeBalanceOnlyStr?: string,
    @Query('page') pageStr?: string,
    @Query('limit') limitStr?: string,
    @Query('sort') sortStr?: string,
  ): Promise<UsersPageResult> {
    let status: UserStatus | undefined;
    if (statusStr !== undefined && statusStr !== '') {
      if (!Object.values(UserStatus).includes(statusStr as UserStatus)) {
        throw new BadRequestException('Invalid status filter');
      }
      status = statusStr as UserStatus;
    }

    let negativeBalanceOnly = false;
    if (negativeBalanceOnlyStr !== undefined && negativeBalanceOnlyStr !== '') {
      if (negativeBalanceOnlyStr === 'true' || negativeBalanceOnlyStr === '1') {
        negativeBalanceOnly = true;
      } else if (negativeBalanceOnlyStr === 'false' || negativeBalanceOnlyStr === '0') {
        negativeBalanceOnly = false;
      } else {
        throw new BadRequestException('Invalid negativeBalanceOnly filter');
      }
    }

    const page = pageStr !== undefined && pageStr !== '' ? Number(pageStr) : undefined;
    if (page !== undefined && (!Number.isInteger(page) || page < 1)) {
      throw new BadRequestException('Invalid page filter');
    }

    const limit = limitStr !== undefined && limitStr !== '' ? Number(limitStr) : undefined;
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
      throw new BadRequestException('Invalid limit filter');
    }

    let sort: UsersSort | undefined;
    if (sortStr !== undefined && sortStr !== '') {
      if (!USERS_SORT_OPTIONS.includes(sortStr as UsersSort)) {
        throw new BadRequestException('Invalid sort option');
      }
      sort = sortStr as UsersSort;
    }

    return this.usersService.findAll({
      search,
      status,
      negativeBalanceOnly,
      sort,
      page,
      limit,
    });
  }

  @Get('leaderboard')
  @RequireAnyPermission(Permission.USERS_VIEW, Permission.WALLET_ADJUST_BALANCE)
  async getMonthlyLeaderboard(@Query('month') month?: string): Promise<MonthlyLeaderboardResult> {
    return this.usersService.getMonthlyLeaderboard(month);
  }

  @Get(':id')
  @RequireAnyPermission(Permission.USERS_VIEW, Permission.WALLET_ADJUST_BALANCE)
  async findById(@Param('id') id: string): Promise<UserDetailView> {
    return this.usersService.findById(id);
  }

  @Patch(':id/vip')
  @RequireAnyPermission(Permission.USERS_RESTRICT, Permission.WALLET_ADJUST_BALANCE)
  async updateVipStatus(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Param('id') id: string,
    @Body() body: { isVip?: unknown },
  ): Promise<UserView> {
    if (typeof body?.isVip !== 'boolean') {
      throw new BadRequestException('isVip must be a boolean');
    }
    return this.usersService.updateVipStatus(id, body.isVip, {
      staffId: staff.staffId,
      staffEmail: staff.email,
      ipAddress: staff.ipAddress,
      userAgent: staff.userAgent,
    });
  }

  @Patch(':id/status')
  @RequirePermissions(Permission.USERS_RESTRICT)
  async updateStatus(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateUserStatusSchema)) dto: UpdateUserStatusDto,
  ): Promise<UserView> {
    return this.usersService.updateStatus(id, dto, {
      staffId: staff.staffId,
      staffEmail: staff.email,
      ipAddress: staff.ipAddress,
      userAgent: staff.userAgent,
    });
  }
}
