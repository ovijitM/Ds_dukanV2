import { Global, Inject, Module, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BullMqNotificationTransport,
  InMemoryNotificationTransport,
  NotificationsService,
} from './notifications.service';
import { NOTIFICATION_TRANSPORT, NotificationTransport } from './notifications.types';

@Global()
@Module({
  providers: [
    {
      provide: NOTIFICATION_TRANSPORT,
      inject: [ConfigService],
      useFactory: (config: ConfigService): NotificationTransport => {
        if (config.get<string>('NODE_ENV') === 'test') {
          return new InMemoryNotificationTransport();
        }
        return new BullMqNotificationTransport(
          config.get<string>('REDIS_URL', 'redis://127.0.0.1:6379'),
        );
      },
    },
    NotificationsService,
  ],
  exports: [NOTIFICATION_TRANSPORT, NotificationsService],
})
export class NotificationsModule implements OnModuleDestroy {
  constructor(
    @Inject(NOTIFICATION_TRANSPORT)
    private readonly transport: NotificationTransport,
  ) {}

  async onModuleDestroy(): Promise<void> {
    if (typeof this.transport.close === 'function') {
      await this.transport.close().catch(() => undefined);
    }
  }
}
