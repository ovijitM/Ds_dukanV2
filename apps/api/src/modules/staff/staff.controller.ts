import {
  CreateStaffDto,
  createStaffSchema,
  Permission,
  UpdateStaffDto,
  updateStaffSchema,
} from '@dsdukan/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AuthenticatedStaff, CurrentStaff } from '../../common/auth/current-staff.decorator';
import { JwtCookieAuthGuard } from '../../common/auth/jwt-cookie-auth.guard';
import { PermissionsGuard } from '../../common/auth/permissions.guard';
import { RequirePermissions } from '../../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { PublicStaff, StaffService } from './staff.service';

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
