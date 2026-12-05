import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FulfillmentQueueService, fulfillmentQueueTransportFactory } from './fulfillment-queue.service';
import { FULFILLMENT_QUEUE_TRANSPORT } from './fulfillment.types';

@Module({
  providers: [
    {
      provide: FULFILLMENT_QUEUE_TRANSPORT,
      inject: [ConfigService],
      useFactory: fulfillmentQueueTransportFactory,
    },
    FulfillmentQueueService,
  ],
  exports: [FulfillmentQueueService, FULFILLMENT_QUEUE_TRANSPORT],
})
export class FulfillmentQueueModule {}
