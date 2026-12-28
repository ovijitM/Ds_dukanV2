import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CatalogModule } from '../catalog/catalog.module';
import { OrdersModule } from '../orders/orders.module';
import { OrderBotsModule } from '../bots/order-bots/order-bots.module';
import { FulfillmentQueueModule } from './fulfillment-queue.module';
import { GleShopWebhookController } from './adapters/gle-shop/gle-shop-webhook.controller';
import { TopupAdaptersModule } from './adapters/topup-adapters.module';
import { FulfillmentService } from './fulfillment.service';
import { Order, OrderSchema } from '../orders/schemas/order.schema';
import { Product, ProductSchema } from '../catalog/schemas/product.schema';
import { Package, PackageSchema } from '../catalog/schemas/package.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { ManualFulfillmentService } from './manual-fulfillment.service';
import { FulfillmentGroupsService } from '../bots/order-bots/fulfillment-groups.service';
import { OrderBotRegistryService } from '../bots/order-bots/order-bot-registry.service';
import { createOrderBotUpdateHandler } from '../bots/order-bots/order-bot.handlers';
import { OrdersService } from '../orders/orders.service';

@Module({
  imports: [
    OrdersModule,
    OrderBotsModule,
    CatalogModule,
    FulfillmentQueueModule,
    TopupAdaptersModule,
    MongooseModule.forFeature([
      { name: Order.name, schema: OrderSchema },
      { name: Product.name, schema: ProductSchema },
      { name: Package.name, schema: PackageSchema },
      { name: User.name, schema: UserSchema },
    ]),
  ],
  controllers: [GleShopWebhookController],
  providers: [
    FulfillmentService,
    ManualFulfillmentService,
    {
      provide: 'ORDER_BOT_UPDATE_HANDLER_REGISTRATION',
      inject: [OrderBotRegistryService, ManualFulfillmentService, FulfillmentGroupsService, OrdersService],
      useFactory: (
        registry: OrderBotRegistryService,
        manual: ManualFulfillmentService,
        fulfillmentGroups: FulfillmentGroupsService,
        ordersService: OrdersService,
      ): true => {
        registry.registerUpdateHandler(createOrderBotUpdateHandler(manual, fulfillmentGroups));
        ordersService.registerGroupCardSyncHandler((orderId, note) =>
          manual.syncGroupCardByOrderId(orderId, note),
        );
        return true;
      },
    },
  ],
  exports: [FulfillmentService, ManualFulfillmentService, FulfillmentQueueModule, TopupAdaptersModule],
})
export class FulfillmentModule {}
