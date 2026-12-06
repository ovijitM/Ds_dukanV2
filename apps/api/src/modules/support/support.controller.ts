import {
  Permission,
  replySupportTicketSchema,
  ReplySupportTicketDto,
  updateSupportTicketSchema,
  UpdateSupportTicketDto,
} from '@dsdukan/shared';
import { Body, Controller, Get, Param, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { AuthenticatedStaff, CurrentStaff } from '../../common/auth/current-staff.decorator';
import { JwtCookieAuthGuard } from '../../common/auth/jwt-cookie-auth.guard';
import { PermissionsGuard } from '../../common/auth/permissions.guard';
import { RequirePermissions } from '../../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { SupportService } from './support.service';

@Controller('support/tickets')
@UseGuards(JwtCookieAuthGuard, PermissionsGuard)
@RequirePermissions(Permission.SUPPORT_MANAGE)
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Get()
  list(
    @Query('status') status?: string,
    @Query('topic') topic?: string,
    @Query('assignedStaffId') assignedStaffId?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.support.listAdminTickets({
      status,
      topic,
      assignedStaffId,
      search,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get('assignable-staff')
  assignableStaff() {
    return this.support.listAssignableStaff();
  }

  @Get(':id')
  get(@Param('id') id: string) { return this.support.getAdminTicketById(id); }

  @Post(':id/reply')
  reply(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(replySupportTicketSchema)) dto: ReplySupportTicketDto,
  ) { return this.support.replyAsStaff(id, dto, this.toActor(staff)); }

  @Patch(':id')
  update(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateSupportTicketSchema)) dto: UpdateSupportTicketDto,
  ) { return this.support.updateTicket(id, dto, this.toActor(staff)); }

  @Get(':id/attachments/:fileId')
  async attachment(@Param('id') id: string, @Param('fileId') fileId: string, @Res() reply: FastifyReply): Promise<void> {
    const file = await this.support.streamAttachmentForAdmin(id, fileId);
    const fileName = file.fileName.replace(/[\r\n"\\/]/g, '_').replace(/\.\./g, '_').slice(0, 180) || 'attachment';
    const contentType = /^(image\/(png|jpeg|gif|webp)|application\/pdf|text\/plain)$/i.test(file.contentType)
      ? file.contentType
      : 'application/octet-stream';
    reply
      .header('Content-Type', contentType)
      .header('Content-Disposition', `inline; filename="${fileName}"`)
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cache-Control', 'private, no-store')
      .send(file.bytes);
  }

  private toActor(staff: AuthenticatedStaff) {
    return { staffId: staff.staffId, staffEmail: staff.email, ipAddress: staff.ipAddress, userAgent: staff.userAgent };
  }
}
