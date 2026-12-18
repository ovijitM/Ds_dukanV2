import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CryptoModule } from '../../../common/crypto/crypto.module';
import { RedisModule } from '../../../common/redis/redis.module';
import { AuditModule } from '../../audit/audit.module';
import { Category, CategorySchema } from '../../catalog/schemas/category.schema';
import { Product, ProductSchema } from '../../catalog/schemas/product.schema';
import { Order, OrderSchema } from '../../orders/schemas/order.schema';
import { StaffUser, StaffUserSchema } from '../../staff/schemas/staff-user.schema';
import { FulfillmentGroupsController } from './fulfillment-groups.controller';
import { FulfillmentGroupsService } from './fulfillment-groups.service';
import { OrderBotRegistryService } from './order-bot-registry.service';
import { OrderBotTelegramClient } from './order-bot-telegram.client';
import { ORDER_BOT_TELEGRAM_CLIENT } from './order-bot.types';
import { OrderBotsController } from './order-bots.controller';
import { OrderBotsWebhookController } from './order-bots.webhook.controller';
import { FulfillmentGroup, FulfillmentGroupSchema } from './schemas/fulfillment-group.schema';
import { OrderBot, OrderBotSchema } from './schemas/order-bot.schema';

@Module({
  imports: [
    CryptoModule,
    RedisModule,
    AuditModule,
    MongooseModule.forFeature([
      { name: OrderBot.name, schema: OrderBotSchema },
      { name: FulfillmentGroup.name, schema: FulfillmentGroupSchema },
      { name: Category.name, schema: CategorySchema },
      { name: Product.name, schema: ProductSchema },
      { name: Order.name, schema: OrderSchema },
      { name: StaffUser.name, schema: StaffUserSchema },
    ]),
  ],
  controllers: [OrderBotsController, FulfillmentGroupsController, OrderBotsWebhookController],
  providers: [
    OrderBotRegistryService,
    FulfillmentGroupsService,
    OrderBotTelegramClient,
    { provide: ORDER_BOT_TELEGRAM_CLIENT, useExisting: OrderBotTelegramClient },
  ],
  exports: [OrderBotRegistryService, FulfillmentGroupsService, MongooseModule],
})
export class OrderBotsModule {}
