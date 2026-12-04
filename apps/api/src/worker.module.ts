import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { LoggerModule } from 'nestjs-pino';
import { CryptoModule } from './common/crypto/crypto.module';
import { RedisModule } from './common/redis/redis.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { NotificationsWorker } from './modules/notifications/notifications.worker';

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
  ],
  providers: [NotificationsWorker],
  exports: [NotificationsWorker],
})
export class WorkerModule {}
