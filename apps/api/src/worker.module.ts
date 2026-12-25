import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { LoggerModule } from 'nestjs-pino';
import { CryptoModule } from './common/crypto/crypto.module';
import { RedisModule } from './common/redis/redis.module';
import { AnnouncementsModule } from './modules/announcements/announcements.module';
import { AnnouncementsWorker } from './modules/announcements/announcements.worker';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { OrderBotsModule } from './modules/bots/order-bots/order-bots.module';
import { OrderBotRegistryService } from './modules/bots/order-bots/order-bot-registry.service';
import { FulfillmentModule } from './modules/fulfillment/fulfillment.module';
import { FulfillmentWorker } from './modules/fulfillment/fulfillment.worker';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { NotificationsWorker } from './modules/notifications/notifications.worker';
import { ObservabilityModule } from './modules/observability/observability.module';
import { WorkerHeartbeatService } from './modules/observability/worker-heartbeat.service';
import { OrdersModule } from './modules/orders/orders.module';
import { OrdersService } from './modules/orders/orders.service';
import { PaymentsModule } from './modules/payments/payments.module';
import { PaymentsWorker } from './modules/payments/payments.worker';
import { ReferralsModule } from './modules/referrals/referrals.module';
import { ReferralsWorker } from './modules/referrals/referrals.worker';
import { SettingsModule } from './modules/settings/settings.module';
import { StaffModule } from './modules/staff/staff.module';
import { UsersModule } from './modules/users/users.module';
import { WalletModule } from './modules/wallet/wallet.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: process.env.NODE_ENV === 'test',
      envFilePath: ['.env', '../../.env'],
    }),
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env.NODE_ENV === 'test' ? 'silent' : (process.env.LOG_LEVEL ?? 'info'),
      },
    }),
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const uri = config.getOrThrow<string>('MONGODB_URI');
        if (process.env.NODE_ENV === 'test') {
          return { uri };
        }
        return {
          uri,
          serverSelectionTimeoutMS: 8000,
          retryAttempts: 2,
          retryDelay: 2000,
        };
      },
    }),
    CryptoModule,
    RedisModule,
    NotificationsModule,
    ObservabilityModule,
    AuditModule,
    StaffModule,
    AuthModule,
    SettingsModule,
    UsersModule,
    WalletModule,
    PaymentsModule,
    OrderBotsModule,
    OrdersModule,
    FulfillmentModule,
    AnnouncementsModule,
    ReferralsModule,
  ],
  providers: [
    NotificationsWorker,
    PaymentsWorker,
    FulfillmentWorker,
    AnnouncementsWorker,
    ReferralsWorker,
    {
      provide: 'ORDER_BOTS_NOTIFICATIONS_BINDING',
      inject: [OrderBotRegistryService, NotificationsWorker, OrdersService],
      useFactory: (
        registry: OrderBotRegistryService,
        worker: NotificationsWorker,
        ordersService: OrdersService,
      ): true => {
        registry.attachNotificationsWorker(worker);
        worker.registerOrderMessageTracker({
          getCustomerMessageId: (orderId) => ordersService.getCustomerMessageId(orderId),
          setCustomerMessageId: (orderId, messageId) =>
            ordersService.setCustomerMessageId(orderId, messageId),
        });
        return true;
      },
    },
    {
      provide: 'WORKER_HEARTBEAT_BOOT',
      inject: [WorkerHeartbeatService],
      useFactory: (heartbeat: WorkerHeartbeatService): true => {
        if (process.env.NODE_ENV !== 'test') {
          heartbeat.startPublishing();
        }
        return true;
      },
    },
  ],
  exports: [NotificationsWorker, PaymentsWorker],
})
export class WorkerModule {}
