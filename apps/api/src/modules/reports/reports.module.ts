import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditModule } from '../audit/audit.module';
import { AdminAuditLog, AdminAuditLogSchema } from '../audit/schemas/admin-audit-log.schema';
import { FulfillmentGroup, FulfillmentGroupSchema } from '../bots/order-bots/schemas/fulfillment-group.schema';
import { OrderBot, OrderBotSchema } from '../bots/order-bots/schemas/order-bot.schema';
import { Package, PackageSchema } from '../catalog/schemas/package.schema';
import { Product, ProductSchema } from '../catalog/schemas/product.schema';
import { Order, OrderSchema } from '../orders/schemas/order.schema';
import { Deposit, DepositSchema } from '../payments/schemas/deposit.schema';
import { SupportTicket, SupportTicketSchema } from '../support/schemas/support-ticket.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { WalletTransaction, WalletTransactionSchema } from '../wallet/schemas/wallet-transaction.schema';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

@Module({
  imports: [
    AuditModule,
    MongooseModule.forFeature([
      { name: Order.name, schema: OrderSchema },
      { name: Deposit.name, schema: DepositSchema },
      { name: WalletTransaction.name, schema: WalletTransactionSchema },
      { name: User.name, schema: UserSchema },
      { name: Product.name, schema: ProductSchema },
      { name: Package.name, schema: PackageSchema },
      { name: FulfillmentGroup.name, schema: FulfillmentGroupSchema },
      { name: OrderBot.name, schema: OrderBotSchema },
      { name: AdminAuditLog.name, schema: AdminAuditLogSchema },
      { name: SupportTicket.name, schema: SupportTicketSchema },
    ]),
  ],
  controllers: [ReportsController],
  providers: [ReportsService],
  exports: [ReportsService],
})
export class ReportsModule {}
