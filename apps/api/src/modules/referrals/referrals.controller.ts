import { Permission } from '@dsdukan/shared';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthenticatedStaff, CurrentStaff } from '../../common/auth/current-staff.decorator';
import { JwtCookieAuthGuard } from '../../common/auth/jwt-cookie-auth.guard';
import { PermissionsGuard } from '../../common/auth/permissions.guard';
import { RequirePermissions } from '../../common/auth/require-permissions.decorator';
import {
  AdminReferralsPageResult,
  AdminReferrerRowView,
  AdminReferralTreeResult,
  ReferralsService,
  WeeklyReferralDistributionResult,
} from './referrals.service';

@Controller('referrals')
@UseGuards(JwtCookieAuthGuard, PermissionsGuard)
export class ReferralsController {
  constructor(private readonly referralsService: ReferralsService) {}

  @Get()
  @RequirePermissions(Permission.USERS_VIEW)
  listReferrals(
    @Query('search') search?: string,
    @Query('tier') tier?: string,
    @Query('hasReferralsOnly') hasReferralsOnly?: string,
    @Query('sortBy') sortBy?: 'earned' | 'pending' | 'qualified' | 'total' | 'recent',
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ): Promise<AdminReferralsPageResult> {
    const parsedTier = tier ? Number.parseInt(tier, 10) : undefined;
    const parsedPage = page ? Number.parseInt(page, 10) : undefined;
    const parsedLimit = limit ? Number.parseInt(limit, 10) : undefined;
    return this.referralsService.listAdminReferrals({
      search,
      tier: Number.isInteger(parsedTier) ? parsedTier : undefined,
      hasReferralsOnly: hasReferralsOnly === 'false' ? false : true,
      sortBy,
      page: parsedPage,
      limit: parsedLimit,
    });
  }

  @Get(':userId/tree')
  @RequirePermissions(Permission.USERS_VIEW)
  getReferralTree(
    @Param('userId') userId: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ): Promise<AdminReferralTreeResult> {
    const parsedPage = page ? Number.parseInt(page, 10) : undefined;
    const parsedLimit = limit ? Number.parseInt(limit, 10) : undefined;
    return this.referralsService.getAdminReferralTree(userId, parsedPage, parsedLimit);
  }

  @Patch(':userId/commission-restriction')
  @RequirePermissions(Permission.USERS_RESTRICT)
  setCommissionRestriction(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Param('userId') userId: string,
    @Body() body: { restricted?: unknown; reason?: unknown },
  ): Promise<AdminReferrerRowView> {
    if (typeof body?.restricted !== 'boolean') {
      throw new BadRequestException('restricted boolean field is required');
    }
    const reason = typeof body.reason === 'string' ? body.reason : null;
    return this.referralsService.setReferralCommissionRestriction(
      userId,
      { restricted: body.restricted, reason },
      {
        staffId: staff.staffId,
        staffEmail: staff.email,
        ipAddress: staff.ipAddress,
        userAgent: staff.userAgent,
      },
    );
  }

  @Post('distribute-weekly')
  @RequirePermissions(Permission.WALLET_ADJUST_BALANCE)
  distributeWeeklyPayout(
    @CurrentStaff() staff: AuthenticatedStaff,
  ): Promise<WeeklyReferralDistributionResult> {
    return this.referralsService.distributePendingWeeklyCommissions({
      staffId: staff.staffId,
      staffEmail: staff.email,
      ipAddress: staff.ipAddress,
      userAgent: staff.userAgent,
    });
  }
}
