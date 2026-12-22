import {
  FulfillmentMode,
  ForceReassignOrderDto,
  forceReassignOrderSchema,
  ManualCompleteOrderDto,
  manualCompleteOrderSchema,
  OrderStatus,
  Permission,
  RefundOrderDto,
  refundOrderSchema,
  RejectOrderNoRefundDto,
  rejectOrderNoRefundSchema,
} from '@dsdukan/shared';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { AuthenticatedStaff, CurrentStaff } from '../../common/auth/current-staff.decorator';
import { JwtCookieAuthGuard } from '../../common/auth/jwt-cookie-auth.guard';
import { PermissionsGuard } from '../../common/auth/permissions.guard';
import { RequirePermissions } from '../../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AuditActorMeta } from '../audit/audit.service';
import { OrderDetailView, OrdersPageResult, OrdersService } from './orders.service';

@Controller('orders')
@UseGuards(JwtCookieAuthGuard, PermissionsGuard)
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  private toActor(staff: AuthenticatedStaff): AuditActorMeta {
    return {
      staffId: staff.staffId,
      staffEmail: staff.email,
      ipAddress: staff.ipAddress,
      userAgent: staff.userAgent,
    };
  }

  @Get()
  @RequirePermissions(Permission.ORDERS_VIEW)
  async findAll(
    @Query('search') search?: string,
    @Query('status') statusStr?: string,
    @Query('fulfillmentMode') fulfillmentModeStr?: string,
    @Query('userId') userId?: string,
    @Query('assignedOrderBotId') assignedOrderBotId?: string,
    @Query('page') pageStr?: string,
    @Query('limit') limitStr?: string,
  ): Promise<OrdersPageResult> {
    let status: OrderStatus | undefined;
    if (statusStr !== undefined && statusStr !== '') {
      if (!Object.values(OrderStatus).includes(statusStr as OrderStatus)) {
        throw new BadRequestException('Invalid status filter');
      }
      status = statusStr as OrderStatus;
    }

    let fulfillmentMode: FulfillmentMode | undefined;
    if (fulfillmentModeStr !== undefined && fulfillmentModeStr !== '') {
      if (!Object.values(FulfillmentMode).includes(fulfillmentModeStr as FulfillmentMode)) {
        throw new BadRequestException('Invalid fulfillmentMode filter');
      }
      fulfillmentMode = fulfillmentModeStr as FulfillmentMode;
    }

    const page = pageStr !== undefined && pageStr !== '' ? Number(pageStr) : undefined;
    if (page !== undefined && (!Number.isInteger(page) || page < 1)) {
      throw new BadRequestException('Invalid page filter');
    }

    const limit = limitStr !== undefined && limitStr !== '' ? Number(limitStr) : undefined;
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
      throw new BadRequestException('Invalid limit filter');
    }

    return this.ordersService.findAll({
      search,
      status,
      fulfillmentMode,
      userId,
      assignedOrderBotId,
      page,
      limit,
    });
  }

  @Get('assignable-staff')
  @RequirePermissions(Permission.ORDERS_FORCE_REASSIGN)
  async assignableStaff(): Promise<Array<{ id: string; name: string; role: string }>> {
    return this.ordersService.listAssignableStaff();
  }

  @Get(':id/invoice.png')
  @RequirePermissions(Permission.ORDERS_VIEW)
  async getInvoicePng(@Param('id') id: string, @Res() reply: FastifyReply): Promise<void> {
    const { orderCode, buffer } = await this.ordersService.generateOrderInvoicePng(id);
    reply
      .header('Content-Type', 'image/png')
      .header('Content-Disposition', `inline; filename="invoice-${orderCode}.png"`)
      .header('Cache-Control', 'no-store')
      .send(buffer);
  }

  @Post(':id/send-invoice')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.ORDERS_VIEW)
  sendInvoice(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Param('id') id: string,
  ): Promise<{ orderCode: string; sent: boolean }> {
    return this.ordersService.sendOrderInvoiceToCustomer(id, this.toActor(staff));
  }

  @Get(':id')
  @RequirePermissions(Permission.ORDERS_VIEW)
  async findById(@Param('id') id: string): Promise<OrderDetailView> {
    return this.ordersService.findById(id);
  }

  @Post(':id/complete')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.ORDERS_FULFILL_MANUAL)
  completeManual(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(manualCompleteOrderSchema)) dto: ManualCompleteOrderDto,
  ): Promise<OrderDetailView> {
    return this.ordersService.manualCompleteOrder(id, dto.deliveredNote, dto.note, this.toActor(staff));
  }

  @Post(':id/reassign')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.ORDERS_FORCE_REASSIGN)
  reassignManual(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(forceReassignOrderSchema)) dto: ForceReassignOrderDto,
  ): Promise<OrderDetailView> {
    return this.ordersService.forceReassignOrder(id, dto.targetStaffId, dto.reason, this.toActor(staff));
  }

  @Post(':id/refund')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.ORDERS_REFUND)
  async refundOrder(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(refundOrderSchema)) dto: RefundOrderDto,
  ): Promise<OrderDetailView> {
    return this.ordersService.refundOrder(id, dto, this.toActor(staff));
  }

  @Post(':id/reject-no-refund')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.ORDERS_REFUND)
  async rejectOrderNoRefund(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(rejectOrderNoRefundSchema)) dto: RejectOrderNoRefundDto,
  ): Promise<OrderDetailView> {
    return this.ordersService.rejectOrderNoRefund(id, dto, this.toActor(staff));
  }
}
