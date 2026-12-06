import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { BootstrapService } from './bootstrap.service';
import { IntegrationsStatusService } from './integrations-status.service';
import { SystemSettings, SystemSettingsSchema } from './schemas/system-settings.schema';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

@Global()
@Module({
  imports: [
    MongooseModule.forFeature([{ name: SystemSettings.name, schema: SystemSettingsSchema }]),
  ],
  controllers: [SettingsController],
  providers: [SettingsService, BootstrapService, IntegrationsStatusService],
  exports: [SettingsService, BootstrapService, IntegrationsStatusService],
})
export class SettingsModule {}
