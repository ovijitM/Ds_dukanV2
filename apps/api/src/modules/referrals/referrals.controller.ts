import { Permission } from '@dsdukan/shared';
import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { JwtCookieAuthGuard } from '../../common/auth/jwt-cookie-auth.guard';
import { PermissionsGuard } from '../../common/auth/permissions.guard';
import { RequirePermissions } from '../../common/auth/require-permissions.decorator';
import {
  AdminReferralsPageResult,
  AdminReferralTreeResult,
  ReferralsService,
} from './referrals.service';

@Controller('referrals')
@UseGuards(JwtCookieAuthGuard, PermissionsGuard)
@RequirePermissions(Permission.USERS_VIEW)
export class ReferralsController {
  constructor(private readonly referralsService: ReferralsService) {}

  @Get()
  listReferrals(
    @Query('search') search?: string,
    @Query('tier') tier?: string,
    @Query('hasReferralsOnly') hasReferralsOnly?: string,
    @Query('sortBy') sortBy?: 'earned' | 'qualified' | 'total' | 'recent',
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
  getReferralTree(
    @Param('userId') userId: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ): Promise<AdminReferralTreeResult> {
    const parsedPage = page ? Number.parseInt(page, 10) : undefined;
    const parsedLimit = limit ? Number.parseInt(limit, 10) : undefined;
    return this.referralsService.getAdminReferralTree(userId, parsedPage, parsedLimit);
  }
}
