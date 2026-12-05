import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { UsersModule } from '../users/users.module';
import { WalletModule } from '../wallet/wallet.module';
import { BinancePayClient } from './clients/binance-pay.client';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { BINANCE_PAY_CLIENT } from './payments.types';
import { Deposit, DepositSchema } from './schemas/deposit.schema';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: Deposit.name, schema: DepositSchema }]),
    UsersModule,
    WalletModule,
  ],
  controllers: [PaymentsController],
  providers: [
    BinancePayClient,
    {
      provide: BINANCE_PAY_CLIENT,
      useExisting: BinancePayClient,
    },
    PaymentsService,
  ],
  exports: [MongooseModule, PaymentsService, BINANCE_PAY_CLIENT, BinancePayClient],
})
export class PaymentsModule {}
