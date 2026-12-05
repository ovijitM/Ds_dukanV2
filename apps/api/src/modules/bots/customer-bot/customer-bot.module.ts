import { Module } from '@nestjs/common';
import { CatalogModule } from '../../catalog/catalog.module';
import { OrdersModule } from '../../orders/orders.module';
import { PaymentsModule } from '../../payments/payments.module';
import { UsersModule } from '../../users/users.module';
import { WalletModule } from '../../wallet/wallet.module';
import { CustomerBotService } from './customer-bot.service';
import { CustomerBotWebhookController } from './customer-bot.webhook.controller';

@Module({
  imports: [UsersModule, WalletModule, CatalogModule, OrdersModule, PaymentsModule],
  controllers: [CustomerBotWebhookController],
  providers: [CustomerBotService],
  exports: [CustomerBotService],
})
export class CustomerBotModule {}
