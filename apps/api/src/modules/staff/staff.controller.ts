import { CreateStaffDto, createStaffSchema, UpdateStaffDto, updateStaffSchema } from '@dsdukan/shared';
import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AuditActorMeta } from '../audit/audit.service';
import { PublicStaff, StaffService } from './staff.service';

const SYSTEM_ACTOR: AuditActorMeta = {
  staffId: 'system',
  staffEmail: 'system@dsdukan.local',
};

@Controller('staff')
export class StaffController {
  constructor(private readonly staffService: StaffService) {}

  @Get()
  async findAll(): Promise<{ items: PublicStaff[] }> {
    const items = await this.staffService.findAll();
    return { items };
  }

  @Post()
  async create(
    @Body(new ZodValidationPipe(createStaffSchema)) dto: CreateStaffDto,
  ): Promise<PublicStaff> {
    return this.staffService.create(dto, SYSTEM_ACTOR);
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateStaffSchema)) dto: UpdateStaffDto,
  ): Promise<PublicStaff> {
    return this.staffService.update(id, dto, SYSTEM_ACTOR);
  }

  @Post(':id/reset-totp')
  async resetTotp(@Param('id') id: string): Promise<PublicStaff> {
    return this.staffService.resetTotp(id, SYSTEM_ACTOR);
  }
}
