import {
  AdminWalletAdjustmentDto,
  adminWalletAdjustmentSchema,
  Permission,
  WalletTxType,
} from '@dsdukan/shared';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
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
import { WalletService, WalletTxPageResult, WalletTxView } from './wallet.service';

@Controller('wallet')
@UseGuards(JwtCookieAuthGuard, PermissionsGuard)
export class WalletController {
  constructor(private readonly walletService: WalletService) {}

  @Post('adjustments')
  @RequirePermissions(Permission.WALLET_ADJUST_BALANCE)
  async adjustBalance(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Body(new ZodValidationPipe(adminWalletAdjustmentSchema)) dto: AdminWalletAdjustmentDto,
  ): Promise<{ userBalance: string; transaction: WalletTxView }> {
    return this.walletService.adminAdjust(dto, {
      staffId: staff.staffId,
      staffEmail: staff.email,
      ipAddress: staff.ipAddress,
      userAgent: staff.userAgent,
    });
  }

  @Get('users/:userId/transactions')
  @RequireAnyPermission(Permission.USERS_VIEW, Permission.WALLET_ADJUST_BALANCE)
  async listUserTransactions(
    @Param('userId') userId: string,
    @Query('type') typeStr?: string,
    @Query('page') pageStr?: string,
    @Query('limit') limitStr?: string,
  ): Promise<WalletTxPageResult> {
    let type: WalletTxType | undefined;
    if (typeStr !== undefined && typeStr !== '') {
      if (!Object.values(WalletTxType).includes(typeStr as WalletTxType)) {
        throw new BadRequestException('Invalid transaction type filter');
      }
      type = typeStr as WalletTxType;
    }

    const page = pageStr !== undefined && pageStr !== '' ? Number(pageStr) : undefined;
    if (page !== undefined && (!Number.isInteger(page) || page < 1)) {
      throw new BadRequestException('Invalid page filter');
    }

    const limit = limitStr !== undefined && limitStr !== '' ? Number(limitStr) : undefined;
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
      throw new BadRequestException('Invalid limit filter');
    }

    return this.walletService.listUserTransactions(userId, { type, page, limit });
  }
}
