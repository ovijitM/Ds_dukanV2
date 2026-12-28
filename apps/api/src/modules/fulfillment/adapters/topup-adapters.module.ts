import { Module } from '@nestjs/common';
import { FreefireBdMockAdapter } from './freefire-bd-mock.adapter';
import { GleShopApiClient } from './gle-shop/gle-shop-api.client';
import { GleShopAdapter } from './gle-shop/gle-shop.adapter';
import { PubgMockAdapter } from './pubg-mock.adapter';
import { SparkApiClient } from './spark/spark-api.client';
import { SparkPubgAdapter } from './spark/spark-pubg.adapter';
import { TOPUP_PROVIDER_ADAPTERS } from './topup-adapter.interface';
import { TopupProviderRegistryService } from './topup-provider-registry.service';

@Module({
  providers: [
    SparkApiClient,
    SparkPubgAdapter,
    GleShopApiClient,
    GleShopAdapter,
    PubgMockAdapter,
    FreefireBdMockAdapter,
    {
      provide: TOPUP_PROVIDER_ADAPTERS,
      useFactory: (
        sparkPubg: SparkPubgAdapter,
        gleShop: GleShopAdapter,
        pubgMock: PubgMockAdapter,
        freeFire: FreefireBdMockAdapter,
      ) => [sparkPubg, gleShop, pubgMock, freeFire],
      inject: [SparkPubgAdapter, GleShopAdapter, PubgMockAdapter, FreefireBdMockAdapter],
    },
    TopupProviderRegistryService,
  ],
  exports: [
    TopupProviderRegistryService,
    TOPUP_PROVIDER_ADAPTERS,
    SparkApiClient,
    GleShopApiClient,
  ],
})
export class TopupAdaptersModule {}
