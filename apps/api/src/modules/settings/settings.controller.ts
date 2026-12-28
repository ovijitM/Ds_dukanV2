import { Permission, UpdateSettingsDto, updateSettingsSchema } from '@dsdukan/shared';
import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import { AuthenticatedStaff, CurrentStaff } from '../../common/auth/current-staff.decorator';
import { JwtCookieAuthGuard } from '../../common/auth/jwt-cookie-auth.guard';
import { PermissionsGuard } from '../../common/auth/permissions.guard';
import { RequirePermissions } from '../../common/auth/require-permissions.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import {
  GleShopDiagnosticsSnapshot,
  IntegrationsStatusService,
  IntegrationsStatusSnapshot,
  SparkDiagnosticsSnapshot,
} from './integrations-status.service';
import { SettingsService, SystemSettingsView } from './settings.service';

export interface SystemSettingsWithIntegrationsView extends SystemSettingsView {
  integrations: IntegrationsStatusSnapshot;
}

@Controller('settings')
@UseGuards(JwtCookieAuthGuard, PermissionsGuard)
@RequirePermissions(Permission.SETTINGS_MANAGE)
export class SettingsController {
  constructor(
    private readonly settingsService: SettingsService,
    private readonly integrationsStatus: IntegrationsStatusService,
  ) {}

  @Get()
  async getSettings(): Promise<SystemSettingsWithIntegrationsView> {
    const settings = await this.settingsService.getSettings();
    const integrations = await this.integrationsStatus.collect(settings);
    return { ...settings, integrations };
  }

  @Get('integrations')
  async getIntegrationsStatus(): Promise<IntegrationsStatusSnapshot> {
    const settings = await this.settingsService.getSettings();
    return this.integrationsStatus.collect(settings);
  }

  @Get('spark-diagnostics')
  async getSparkDiagnostics(): Promise<SparkDiagnosticsSnapshot> {
    return this.integrationsStatus.collectSparkDiagnostics();
  }

  @Get('gle-shop-diagnostics')
  async getGleShopDiagnostics(): Promise<GleShopDiagnosticsSnapshot> {
    return this.integrationsStatus.collectGleShopDiagnostics();
  }

  @Patch()
  async updateSettings(
    @CurrentStaff() actor: AuthenticatedStaff,
    @Body(new ZodValidationPipe(updateSettingsSchema)) dto: UpdateSettingsDto,
  ): Promise<SystemSettingsWithIntegrationsView> {
    const updated = await this.settingsService.updateSettings(dto, {
      staffId: actor.staffId,
      staffEmail: actor.email,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
    });
    const integrations = await this.integrationsStatus.collect(updated);
    return { ...updated, integrations };
  }
}
