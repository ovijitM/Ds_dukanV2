import { Module, RequestMethod } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { LoggerModule } from 'nestjs-pino';
import { CryptoModule } from './common/crypto/crypto.module';
import { ReplicaSetCheckService } from './common/db/replica-set-check.service';
import { RedisModule } from './common/redis/redis.module';
import { AnnouncementsModule } from './modules/announcements/announcements.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { CustomerBotModule } from './modules/bots/customer-bot/customer-bot.module';
import { OrderBotsModule } from './modules/bots/order-bots/order-bots.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { HealthModule } from './modules/health/health.module';
import { FulfillmentModule } from './modules/fulfillment/fulfillment.module';
import { SupportModule } from './modules/support/support.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { ObservabilityModule } from './modules/observability/observability.module';
import { OrdersModule } from './modules/orders/orders.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { ReferralsModule } from './modules/referrals/referrals.module';
import { ReportsModule } from './modules/reports/reports.module';
import { SettingsModule } from './modules/settings/settings.module';
import { StaffModule } from './modules/staff/staff.module';
import { StockModule } from './modules/stock/stock.module';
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
      forRoutes: [{ path: '*path', method: RequestMethod.ALL }],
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
    CatalogModule,
    StockModule,
    UsersModule,
    WalletModule,
    ReferralsModule,
    OrdersModule,
    PaymentsModule,
    CustomerBotModule,
    OrderBotsModule,
    FulfillmentModule,
    SupportModule,
    ReportsModule,
    AnnouncementsModule,
    HealthModule,
  ],
  providers: [ReplicaSetCheckService],
})
export class AppModule {}
