import {
  BulkUploadStockDto,
  bulkUploadStockSchema,
  Permission,
  StockItemStatus,
  UpdateStockStatusDto,
  updateStockStatusSchema,
} from '@dsdukan/shared';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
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
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AuditActorMeta } from '../audit/audit.service';
import {
  BulkPreviewResult,
  BulkUploadResult,
  StockItemPageResult,
  StockItemView,
  StockService,
} from './stock.service';

@Controller('stock')
@UseGuards(JwtCookieAuthGuard, PermissionsGuard)
export class StockController {
  constructor(private readonly stockService: StockService) {}

  private toActor(staff: AuthenticatedStaff): AuditActorMeta {
    return {
      staffId: staff.staffId,
      staffEmail: staff.email,
      ipAddress: staff.ipAddress,
      userAgent: staff.userAgent,
    };
  }

  @Get()
  @RequirePermissions(Permission.STOCK_UPLOAD)
  async listItems(
    @Query('productId') productId?: string,
    @Query('packageId') packageId?: string,
    @Query('status') statusStr?: string,
    @Query('orderId') orderId?: string,
    @Query('page') pageStr?: string,
    @Query('limit') limitStr?: string,
  ): Promise<StockItemPageResult> {
    let status: StockItemStatus | undefined;
    if (statusStr !== undefined && statusStr !== '') {
      if (!Object.values(StockItemStatus).includes(statusStr as StockItemStatus)) {
        throw new BadRequestException('Invalid status filter');
      }
      status = statusStr as StockItemStatus;
    }

    const page = pageStr !== undefined && pageStr !== '' ? Number(pageStr) : undefined;
    if (page !== undefined && (!Number.isInteger(page) || page < 1)) {
      throw new BadRequestException('Invalid page filter');
    }

    const limit = limitStr !== undefined && limitStr !== '' ? Number(limitStr) : undefined;
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
      throw new BadRequestException('Invalid limit filter');
    }

    return this.stockService.listItems({
      productId,
      packageId,
      status,
      orderId,
      page,
      limit,
    });
  }

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.STOCK_UPLOAD)
  async previewBulkUpload(
    @Body(new ZodValidationPipe(bulkUploadStockSchema)) dto: BulkUploadStockDto,
  ): Promise<BulkPreviewResult> {
    return this.stockService.previewBulkUpload(dto);
  }

  @Post('upload')
  @RequirePermissions(Permission.STOCK_UPLOAD)
  async bulkUpload(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Body(new ZodValidationPipe(bulkUploadStockSchema)) dto: BulkUploadStockDto,
  ): Promise<BulkUploadResult> {
    return this.stockService.bulkUpload(dto, this.toActor(staff));
  }

  @Get(':id/reveal')
  @RequirePermissions(Permission.STOCK_VIEW_SECRET)
  async revealSecret(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Param('id') id: string,
  ): Promise<{ id: string; plaintext: string }> {
    return this.stockService.revealSecret(id, this.toActor(staff));
  }

  @Patch(':id/status')
  @RequirePermissions(Permission.STOCK_UPLOAD)
  async updateStatus(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateStockStatusSchema)) dto: UpdateStockStatusDto,
  ): Promise<StockItemView> {
    return this.stockService.updateStatus(id, dto, this.toActor(staff));
  }

  @Delete(':id')
  @RequirePermissions(Permission.STOCK_UPLOAD)
  async deleteItem(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Param('id') id: string,
  ): Promise<{ deleted: true; id: string; stockCountCached: number }> {
    return this.stockService.deleteItem(id, this.toActor(staff));
  }
}
