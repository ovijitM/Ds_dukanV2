import { Module } from '@nestjs/common';
import { OrderBotsModule } from '../bots/order-bots/order-bots.module';
import { HealthController } from './health.controller';

@Module({
  imports: [OrderBotsModule],
  controllers: [HealthController],
})
export class HealthModule {}
