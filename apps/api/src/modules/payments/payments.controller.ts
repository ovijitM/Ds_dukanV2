import {
  DepositExceptionCode,
  DepositMethod,
  DepositStatus,
  Permission,
  ReconcileDepositDto,
  reconcileDepositSchema,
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
  UseGuards,
} from '@nestjs/common';
import { AuthenticatedStaff, CurrentStaff } from '../../common/auth/current-staff.decorator';
import { JwtCookieAuthGuard } from '../../common/auth/jwt-cookie-auth.guard';
import { PermissionsGuard } from '../../common/auth/permissions.guard';
import { RequirePermissions } from '../../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AuditActorMeta } from '../audit/audit.service';
import { PaymentsService } from './payments.service';
import { DepositDetailView, DepositsPageResult } from './payments.types';

@Controller('payments')
@UseGuards(JwtCookieAuthGuard, PermissionsGuard)
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  private toActor(staff: AuthenticatedStaff): AuditActorMeta {
    return {
      staffId: staff.staffId,
      staffEmail: staff.email,
      ipAddress: staff.ipAddress,
      userAgent: staff.userAgent,
    };
  }

  @Get('deposits')
  @RequirePermissions(Permission.PAYMENTS_VIEW)
  async listDeposits(
    @Query('search') search?: string,
    @Query('status') statusStr?: string,
    @Query('method') methodStr?: string,
    @Query('exceptionCode') exceptionCodeStr?: string,
    @Query('userId') userId?: string,
    @Query('page') pageStr?: string,
    @Query('limit') limitStr?: string,
  ): Promise<DepositsPageResult> {
    let status: DepositStatus | undefined;
    if (statusStr !== undefined && statusStr !== '') {
      if (!Object.values(DepositStatus).includes(statusStr as DepositStatus)) {
        throw new BadRequestException('Invalid status filter');
      }
      status = statusStr as DepositStatus;
    }

    let method: DepositMethod | undefined;
    if (methodStr !== undefined && methodStr !== '') {
      if (!Object.values(DepositMethod).includes(methodStr as DepositMethod)) {
        throw new BadRequestException('Invalid method filter');
      }
      method = methodStr as DepositMethod;
    }

    let exceptionCode: DepositExceptionCode | undefined;
    if (exceptionCodeStr !== undefined && exceptionCodeStr !== '') {
      if (
        !Object.values(DepositExceptionCode).includes(exceptionCodeStr as DepositExceptionCode)
      ) {
        throw new BadRequestException('Invalid exceptionCode filter');
      }
      exceptionCode = exceptionCodeStr as DepositExceptionCode;
    }

    const page = pageStr !== undefined && pageStr !== '' ? Number(pageStr) : undefined;
    if (page !== undefined && (!Number.isInteger(page) || page < 1)) {
      throw new BadRequestException('Invalid page filter');
    }

    const limit = limitStr !== undefined && limitStr !== '' ? Number(limitStr) : undefined;
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
      throw new BadRequestException('Invalid limit filter');
    }

    return this.paymentsService.listDeposits({
      search,
      status,
      method,
      exceptionCode,
      userId,
      page,
      limit,
    });
  }

  @Get('deposits/:id')
  @RequirePermissions(Permission.PAYMENTS_VIEW)
  async findById(@Param('id') id: string): Promise<DepositDetailView> {
    return this.paymentsService.findById(id);
  }

  @Post('deposits/:id/reconcile')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.PAYMENTS_RECONCILE)
  async reconcileDeposit(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reconcileDepositSchema)) dto: ReconcileDepositDto,
  ): Promise<DepositDetailView> {
    return this.paymentsService.reconcileDeposit(id, dto, this.toActor(staff));
  }

  @Post('deposits/:id/recheck')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.PAYMENTS_RECONCILE)
  async recheckDeposit(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Param('id') id: string,
  ): Promise<DepositDetailView> {
    return this.paymentsService.recheckDeposit(id, this.toActor(staff));
  }
}
