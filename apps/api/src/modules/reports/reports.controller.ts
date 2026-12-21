import {
  overviewMetricsQuerySchema,
  OverviewMetricsQueryDto,
  Permission,
  reportQuerySchema,
  ReportQueryDto,
  ReportType,
  reportTypeSchema,
} from '@dsdukan/shared';
import {
  Controller,
  ForbiddenException,
  Get,
  Param,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { FastifyReply } from 'fastify';
import { AuthenticatedStaff, CurrentStaff } from '../../common/auth/current-staff.decorator';
import { JwtCookieAuthGuard } from '../../common/auth/jwt-cookie-auth.guard';
import { PermissionsGuard } from '../../common/auth/permissions.guard';
import { RequirePermissions } from '../../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { ReportsService } from './reports.service';
import { OverviewAnalyticsView, ReportPageResult } from './reports.types';

@Controller('reports')
@UseGuards(JwtCookieAuthGuard, PermissionsGuard)
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get('overview')
  @RequirePermissions(Permission.DASHBOARD_VIEW)
  async getOverview(
    @Query(new ZodValidationPipe(overviewMetricsQuerySchema)) query: OverviewMetricsQueryDto,
    @CurrentStaff() staff: AuthenticatedStaff,
  ): Promise<OverviewAnalyticsView> {
    return this.reportsService.getOverviewAnalytics({
      days: query.days as 7 | 14 | 30 | undefined,
      range: query.range,
      lowStockThreshold: query.lowStockThreshold,
      staffRole: staff.role,
    });
  }

  @Get(':type/export.csv')
  @RequirePermissions(Permission.REPORTS_VIEW_EXPORT)
  async exportCsv(
    @Param('type', new ZodValidationPipe(reportTypeSchema)) type: ReportType,
    @Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQueryDto,
    @CurrentStaff() staff: AuthenticatedStaff,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    this.assertAuditPermissionIfNeeded(type, staff);
    const { filename, csv } = await this.reportsService.exportReportCsv(type, query, {
      staffId: staff.staffId,
      staffEmail: staff.email,
      ipAddress: staff.ipAddress,
      userAgent: staff.userAgent,
    });

    reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="${filename}"`)
      .send(csv);
  }

  @Get(':type')
  @RequirePermissions(Permission.REPORTS_VIEW_EXPORT)
  async getReport(
    @Param('type', new ZodValidationPipe(reportTypeSchema)) type: ReportType,
    @Query(new ZodValidationPipe(reportQuerySchema)) query: ReportQueryDto,
    @CurrentStaff() staff: AuthenticatedStaff,
  ): Promise<ReportPageResult> {
    this.assertAuditPermissionIfNeeded(type, staff);
    return this.reportsService.getReport(type, query);
  }

  private assertAuditPermissionIfNeeded(type: ReportType, staff: AuthenticatedStaff): void {
    if (type === 'audit_logs' && !staff.permissions.includes(Permission.AUDIT_VIEW)) {
      throw new ForbiddenException('Missing AUDIT_VIEW permission for audit_logs report');
    }
  }
}
