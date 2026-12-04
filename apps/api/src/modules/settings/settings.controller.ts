import { Permission, UpdateSettingsDto, updateSettingsSchema } from '@dsdukan/shared';
import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import { AuthenticatedStaff, CurrentStaff } from '../../common/auth/current-staff.decorator';
import { JwtCookieAuthGuard } from '../../common/auth/jwt-cookie-auth.guard';
import { PermissionsGuard } from '../../common/auth/permissions.guard';
import { RequirePermissions } from '../../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { SettingsService, SystemSettingsView } from './settings.service';

@Controller('settings')
@UseGuards(JwtCookieAuthGuard, PermissionsGuard)
@RequirePermissions(Permission.SETTINGS_MANAGE)
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @Get()
  async getSettings(): Promise<SystemSettingsView> {
    return this.settingsService.getSettings();
  }

  @Patch()
  async updateSettings(
    @CurrentStaff() actor: AuthenticatedStaff,
    @Body(new ZodValidationPipe(updateSettingsSchema)) dto: UpdateSettingsDto,
  ): Promise<SystemSettingsView> {
    return this.settingsService.updateSettings(dto, {
      staffId: actor.staffId,
      staffEmail: actor.email,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
    });
  }
}
