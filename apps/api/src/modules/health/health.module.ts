import { Module } from '@nestjs/common';
import { CustomerBotModule } from '../bots/customer-bot/customer-bot.module';
import { OrderBotsModule } from '../bots/order-bots/order-bots.module';
import { HealthController } from './health.controller';

@Module({
  imports: [CustomerBotModule, OrderBotsModule],
  controllers: [HealthController],
})
export class HealthModule {}
