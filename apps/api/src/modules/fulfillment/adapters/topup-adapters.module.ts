import { Module } from '@nestjs/common';
import { FreefireBdMockAdapter } from './freefire-bd-mock.adapter';
import { PubgMockAdapter } from './pubg-mock.adapter';
import { SparkApiClient } from './spark/spark-api.client';
import { SparkPubgAdapter } from './spark/spark-pubg.adapter';
import { TOPUP_PROVIDER_ADAPTERS } from './topup-adapter.interface';
import { TopupProviderRegistryService } from './topup-provider-registry.service';

@Module({
  providers: [
    SparkApiClient,
    SparkPubgAdapter,
    PubgMockAdapter,
    FreefireBdMockAdapter,
    {
      provide: TOPUP_PROVIDER_ADAPTERS,
      useFactory: (
        sparkPubg: SparkPubgAdapter,
        pubgMock: PubgMockAdapter,
        freeFire: FreefireBdMockAdapter,
      ) => [sparkPubg, pubgMock, freeFire],
      inject: [SparkPubgAdapter, PubgMockAdapter, FreefireBdMockAdapter],
    },
    TopupProviderRegistryService,
  ],
  exports: [TopupProviderRegistryService, TOPUP_PROVIDER_ADAPTERS, SparkApiClient],
})
export class TopupAdaptersModule {}
