import {
  createAnnouncementSchema,
  estimateAudienceSchema,
  listAnnouncementsQuerySchema,
  Permission,
  testAnnouncementSchema,
} from '@dsdukan/shared';
import {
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
import { AnnouncementsService } from './announcements.service';

@Controller('announcements')
@UseGuards(JwtCookieAuthGuard, PermissionsGuard)
@RequirePermissions(Permission.ANNOUNCEMENTS_MANAGE)
export class AnnouncementsController {
  constructor(private readonly announcementsService: AnnouncementsService) {}

  private toActor(staff: AuthenticatedStaff): AuditActorMeta {
    return {
      staffId: staff.staffId,
      staffEmail: staff.email,
      ipAddress: staff.ipAddress,
      userAgent: staff.userAgent,
    };
  }

  @Get()
  list(@Query(new ZodValidationPipe(listAnnouncementsQuerySchema)) query: unknown) {
    return this.announcementsService.list(query as Parameters<AnnouncementsService['list']>[0]);
  }

  @Post('estimate')
  @HttpCode(HttpStatus.OK)
  estimate(@Body(new ZodValidationPipe(estimateAudienceSchema)) body: unknown) {
    return this.announcementsService.estimateAudience(
      body as Parameters<AnnouncementsService['estimateAudience']>[0],
    );
  }

  @Post('test')
  @HttpCode(HttpStatus.OK)
  sendTest(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Body(new ZodValidationPipe(testAnnouncementSchema)) body: unknown,
  ) {
    return this.announcementsService.sendTest(
      body as Parameters<AnnouncementsService['sendTest']>[0],
      this.toActor(staff),
    );
  }

  @Post()
  create(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Body(new ZodValidationPipe(createAnnouncementSchema)) body: unknown,
  ) {
    return this.announcementsService.createAndEnqueue(
      body as Parameters<AnnouncementsService['createAndEnqueue']>[0],
      this.toActor(staff),
    );
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(@CurrentStaff() staff: AuthenticatedStaff, @Param('id') id: string) {
    return this.announcementsService.cancel(id, this.toActor(staff));
  }
}
