import { Global, Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { SettingsModule } from '../settings/settings.module';
import { OpsAlertsService } from './ops-alerts.service';
import { SentryService } from './sentry.service';
import { WorkerHeartbeatService } from './worker-heartbeat.service';

@Global()
@Module({
  imports: [SettingsModule, NotificationsModule],
  providers: [SentryService, OpsAlertsService, WorkerHeartbeatService],
  exports: [SentryService, OpsAlertsService, WorkerHeartbeatService],
})
export class ObservabilityModule {}
