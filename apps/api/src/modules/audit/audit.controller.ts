import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { AuditPageResult, AuditService } from './audit.service';

@Controller('audit-logs')
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @Get()
  async findAll(
    @Query('module') module?: string,
    @Query('staffEmail') staffEmail?: string,
    @Query('from') fromStr?: string,
    @Query('to') toStr?: string,
    @Query('page') pageStr?: string,
    @Query('limit') limitStr?: string,
  ): Promise<AuditPageResult> {
    const from = fromStr ? new Date(fromStr) : undefined;
    const to = toStr ? new Date(toStr) : undefined;

    if (from && Number.isNaN(from.getTime())) {
      throw new BadRequestException('Invalid "from" date filter');
    }
    if (to && Number.isNaN(to.getTime())) {
      throw new BadRequestException('Invalid "to" date filter');
    }

    return this.auditService.findAll({
      module,
      staffEmail,
      from,
      to,
      page: pageStr ? Number(pageStr) : undefined,
      limit: limitStr ? Number(limitStr) : undefined,
    });
  }
}
