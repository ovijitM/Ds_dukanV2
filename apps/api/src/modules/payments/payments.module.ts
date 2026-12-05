import { Inject, Module, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { UsersModule } from '../users/users.module';
import { WalletModule } from '../wallet/wallet.module';
import { BinancePayClient } from './clients/binance-pay.client';
import { BscRpcClient } from './clients/bsc-rpc.client';
import { BybitPayClient } from './clients/bybit-pay.client';
import {
  BullMqPaymentsQueueTransport,
  InMemoryPaymentsQueueTransport,
  PaymentsQueueService,
} from './payments-queue.service';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import {
  BINANCE_PAY_CLIENT,
  BSC_RPC_CLIENT,
  BYBIT_PAY_CLIENT,
  IPaymentsQueueTransport,
  PAYMENTS_QUEUE_TRANSPORT,
} from './payments.types';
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
    BybitPayClient,
    {
      provide: BYBIT_PAY_CLIENT,
      useExisting: BybitPayClient,
    },
    BscRpcClient,
    {
      provide: BSC_RPC_CLIENT,
      useExisting: BscRpcClient,
    },
    {
      provide: PAYMENTS_QUEUE_TRANSPORT,
      inject: [ConfigService],
      useFactory: (config: ConfigService): IPaymentsQueueTransport => {
        if (config.get<string>('NODE_ENV') === 'test') {
          return new InMemoryPaymentsQueueTransport();
        }
        return new BullMqPaymentsQueueTransport(
          config.get<string>('REDIS_URL', 'redis://127.0.0.1:6379'),
        );
      },
    },
    PaymentsQueueService,
    PaymentsService,
  ],
  exports: [
    MongooseModule,
    PaymentsService,
    PaymentsQueueService,
    PAYMENTS_QUEUE_TRANSPORT,
    BINANCE_PAY_CLIENT,
    BinancePayClient,
    BYBIT_PAY_CLIENT,
    BybitPayClient,
    BSC_RPC_CLIENT,
    BscRpcClient,
  ],
})
export class PaymentsModule implements OnModuleDestroy {
  constructor(
    @Inject(PAYMENTS_QUEUE_TRANSPORT)
    private readonly queueTransport: IPaymentsQueueTransport,
  ) {}

  async onModuleDestroy(): Promise<void> {
    if (typeof this.queueTransport.close === 'function') {
      await this.queueTransport.close().catch(() => undefined);
    }
  }
}
