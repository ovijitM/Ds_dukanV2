import {
  bulkToggleFulfillmentGroupsSchema,
  BulkToggleFulfillmentGroupsDto,
  createFulfillmentGroupSchema,
  CreateFulfillmentGroupDto,
  Permission,
  toggleManualFulfillmentSchema,
  ToggleManualFulfillmentDto,
  updateFulfillmentGroupSchema,
  UpdateFulfillmentGroupDto,
} from '@dsdukan/shared';
import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { AuthenticatedStaff, CurrentStaff } from '../../../common/auth/current-staff.decorator';
import { JwtCookieAuthGuard } from '../../../common/auth/jwt-cookie-auth.guard';
import { PermissionsGuard } from '../../../common/auth/permissions.guard';
import { RequireAnyPermission, RequirePermissions } from '../../../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import {
  BulkToggleFulfillmentGroupsResult,
  FulfillmentGroupsService,
  FulfillmentGroupView,
  ManualFulfillmentStatusView,
} from './fulfillment-groups.service';

@Controller('fulfillment-groups')
@UseGuards(JwtCookieAuthGuard, PermissionsGuard)
export class FulfillmentGroupsController {
  constructor(private readonly groups: FulfillmentGroupsService) {}

  @Get()
  @RequireAnyPermission(Permission.FULFILLMENT_GROUPS_MANAGE, Permission.CATALOG_MANAGE, Permission.ORDER_BOTS_MANAGE)
  async list(): Promise<
    { items: FulfillmentGroupView[] } & ManualFulfillmentStatusView
  > {
    const [items, manualStatus] = await Promise.all([
      this.groups.listGroups(),
      this.groups.getManualFulfillmentStatus(),
    ]);
    return { items, ...manualStatus };
  }

  @Patch('manual-status')
  @RequirePermissions(Permission.FULFILLMENT_GROUPS_MANAGE)
  toggleManualStatus(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Body(new ZodValidationPipe(toggleManualFulfillmentSchema)) dto: ToggleManualFulfillmentDto,
  ): Promise<ManualFulfillmentStatusView> {
    return this.groups.setManualFulfillmentStatus(dto, this.toActor(staff));
  }

  @Patch('bulk-active')
  @RequirePermissions(Permission.FULFILLMENT_GROUPS_MANAGE)
  bulkToggleActive(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Body(new ZodValidationPipe(bulkToggleFulfillmentGroupsSchema))
    dto: BulkToggleFulfillmentGroupsDto,
  ): Promise<BulkToggleFulfillmentGroupsResult> {
    return this.groups.bulkSetActive(dto, this.toActor(staff));
  }

  @Post()
  @RequirePermissions(Permission.FULFILLMENT_GROUPS_MANAGE)
  create(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Body(new ZodValidationPipe(createFulfillmentGroupSchema)) dto: CreateFulfillmentGroupDto,
  ): Promise<FulfillmentGroupView> {
    return this.groups.createGroup(dto, this.toActor(staff));
  }

  @Post('seed-defaults')
  @RequirePermissions(Permission.FULFILLMENT_GROUPS_MANAGE)
  seedDefaults(@CurrentStaff() staff: AuthenticatedStaff): Promise<{
    created: number;
    existing: number;
    total: number;
  }> {
    return this.groups.seedDefaultGroups(this.toActor(staff));
  }

  @Patch(':id')
  @RequirePermissions(Permission.FULFILLMENT_GROUPS_MANAGE)
  update(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateFulfillmentGroupSchema)) dto: UpdateFulfillmentGroupDto,
  ): Promise<FulfillmentGroupView> {
    return this.groups.updateGroup(id, dto, this.toActor(staff));
  }

  @Post(':id/test-post')
  @RequirePermissions(Permission.FULFILLMENT_GROUPS_MANAGE)
  testPost(@CurrentStaff() staff: AuthenticatedStaff, @Param('id') id: string): Promise<{ sent: true }> {
    return this.groups.testGroupPost(id, this.toActor(staff));
  }

  @Get(':id/sla')
  @RequirePermissions(Permission.FULFILLMENT_GROUPS_MANAGE)
  sla(@Param('id') id: string) {
    return this.groups.getSlaStats(id);
  }

  private toActor(staff: AuthenticatedStaff) {
    return {
      staffId: staff.staffId,
      staffEmail: staff.email,
      ipAddress: staff.ipAddress,
      userAgent: staff.userAgent,
    };
  }
}
