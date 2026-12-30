import {
  CreateStaffDto,
  createStaffSchema,
  OrderStatus,
  Permission,
  UpdateStaffDto,
  updateStaffSchema,
} from '@dsdukan/shared';
import {
  BadRequestException,
  Body,
  Controller,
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
import { PublicStaff, StaffDetailView, StaffService } from './staff.service';

@Controller('staff')
@UseGuards(JwtCookieAuthGuard, PermissionsGuard)
@RequirePermissions(Permission.STAFF_MANAGE)
export class StaffController {
  constructor(private readonly staffService: StaffService) {}

  @Get()
  async findAll(): Promise<{ items: PublicStaff[] }> {
    const items = await this.staffService.findAll();
    return { items };
  }

  @Get(':id/details')
  async getDetails(
    @Param('id') id: string,
    @Query('status') statusStr?: string,
    @Query('search') search?: string,
    @Query('page') pageStr?: string,
    @Query('limit') limitStr?: string,
  ): Promise<StaffDetailView> {
    let status: OrderStatus | undefined;
    if (statusStr !== undefined && statusStr !== '') {
      if (!Object.values(OrderStatus).includes(statusStr as OrderStatus)) {
        throw new BadRequestException('Invalid status filter');
      }
      status = statusStr as OrderStatus;
    }

    const page = pageStr !== undefined && pageStr !== '' ? Number(pageStr) : undefined;
    if (page !== undefined && (!Number.isInteger(page) || page < 1)) {
      throw new BadRequestException('Invalid page filter');
    }

    const limit = limitStr !== undefined && limitStr !== '' ? Number(limitStr) : undefined;
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
      throw new BadRequestException('Invalid limit filter');
    }

    return this.staffService.getStaffDetails(id, {
      status,
      search,
      page,
      limit,
    });
  }

  @Post()
  async create(
    @CurrentStaff() actor: AuthenticatedStaff,
    @Body(new ZodValidationPipe(createStaffSchema)) dto: CreateStaffDto,
  ): Promise<PublicStaff> {
    return this.staffService.create(dto, {
      staffId: actor.staffId,
      staffEmail: actor.email,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
    });
  }

  @Patch(':id')
  async update(
    @CurrentStaff() actor: AuthenticatedStaff,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateStaffSchema)) dto: UpdateStaffDto,
  ): Promise<PublicStaff> {
    return this.staffService.update(id, dto, {
      staffId: actor.staffId,
      staffEmail: actor.email,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
    });
  }

  @Post(':id/reset-totp')
  @HttpCode(HttpStatus.OK)
  async resetTotp(
    @CurrentStaff() actor: AuthenticatedStaff,
    @Param('id') id: string,
  ): Promise<PublicStaff> {
    return this.staffService.resetTotp(id, {
      staffId: actor.staffId,
      staffEmail: actor.email,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
    });
  }
}
