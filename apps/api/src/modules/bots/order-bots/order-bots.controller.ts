import {
  createOrderBotSchema,
  CreateOrderBotDto,
  Permission,
  rotateOrderBotTokenSchema,
  RotateOrderBotTokenDto,
  updateOrderBotSchema,
  UpdateOrderBotDto,
} from '@dsdukan/shared';
import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { AuthenticatedStaff, CurrentStaff } from '../../../common/auth/current-staff.decorator';
import { JwtCookieAuthGuard } from '../../../common/auth/jwt-cookie-auth.guard';
import { PermissionsGuard } from '../../../common/auth/permissions.guard';
import { RequireAnyPermission, RequirePermissions } from '../../../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import { OrderBotRegistryService } from './order-bot-registry.service';
import { OrderBotSafeView } from './order-bot.types';

@Controller('order-bots')
@UseGuards(JwtCookieAuthGuard, PermissionsGuard)
export class OrderBotsController {
  constructor(private readonly registry: OrderBotRegistryService) {}

  @Get()
  @RequireAnyPermission(Permission.ORDER_BOTS_MANAGE, Permission.FULFILLMENT_GROUPS_MANAGE)
  async list(): Promise<{ items: OrderBotSafeView[] }> {
    return { items: await this.registry.listBots() };
  }

  @Post()
  @RequirePermissions(Permission.ORDER_BOTS_MANAGE)
  create(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Body(new ZodValidationPipe(createOrderBotSchema)) dto: CreateOrderBotDto,
  ): Promise<OrderBotSafeView> {
    return this.registry.createBot(dto, staff);
  }

  @Patch(':id')
  @RequirePermissions(Permission.ORDER_BOTS_MANAGE)
  update(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateOrderBotSchema)) dto: UpdateOrderBotDto,
  ): Promise<OrderBotSafeView> {
    return this.registry.updateBot(id, dto, staff);
  }

  @Delete(':id')
  @RequirePermissions(Permission.ORDER_BOTS_MANAGE)
  remove(@CurrentStaff() staff: AuthenticatedStaff, @Param('id') id: string): Promise<{ deleted: true }> {
    return this.registry.deleteBot(id, staff);
  }

  @Post(':id/rotate-token')
  @RequirePermissions(Permission.ORDER_BOTS_MANAGE)
  rotateToken(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(rotateOrderBotTokenSchema)) dto: RotateOrderBotTokenDto,
  ): Promise<OrderBotSafeView> {
    return this.registry.rotateToken(id, dto, staff);
  }

  @Post(':id/test')
  @RequirePermissions(Permission.ORDER_BOTS_MANAGE)
  test(@Param('id') id: string): Promise<OrderBotSafeView> {
    return this.registry.testBotHealth(id);
  }
}
