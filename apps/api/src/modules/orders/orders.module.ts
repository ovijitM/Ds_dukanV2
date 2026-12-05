import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CatalogModule } from '../catalog/catalog.module';
import { ReferralsModule } from '../referrals/referrals.module';
import { StockModule } from '../stock/stock.module';
import { UsersModule } from '../users/users.module';
import { WalletModule } from '../wallet/wallet.module';
import { OrderBotsModule } from '../bots/order-bots/order-bots.module';
import { TopupAdaptersModule } from '../fulfillment/adapters/topup-adapters.module';
import { FulfillmentQueueModule } from '../fulfillment/fulfillment-queue.module';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { Order, OrderSchema } from './schemas/order.schema';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: Order.name, schema: OrderSchema }]),
    UsersModule,
    WalletModule,
    ReferralsModule,
    StockModule,
    CatalogModule,
    OrderBotsModule,
    TopupAdaptersModule,
    FulfillmentQueueModule,
  ],
  controllers: [OrdersController],
  providers: [OrdersService],
  exports: [MongooseModule, OrdersService],
})
export class OrdersModule {}
