import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Order, OrderSchema } from '../orders/schemas/order.schema';
import { Deposit, DepositSchema } from '../payments/schemas/deposit.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { SupportController } from './support.controller';
import { SupportService } from './support.service';
import { SUPPORT_MEDIA_FETCHER } from './support.types';
import { SupportTicket, SupportTicketSchema } from './schemas/support-ticket.schema';

@Module({
  imports: [MongooseModule.forFeature([
    { name: SupportTicket.name, schema: SupportTicketSchema },
    { name: User.name, schema: UserSchema },
    { name: Order.name, schema: OrderSchema },
    { name: Deposit.name, schema: DepositSchema },
  ])],
  controllers: [SupportController],
  providers: [
    SupportService,
    {
      provide: SUPPORT_MEDIA_FETCHER,
      useFactory: (): typeof fetch => globalThis.fetch.bind(globalThis),
    },
  ],
  exports: [SupportService, MongooseModule],
})
export class SupportModule {}
