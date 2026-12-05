import { Module } from '@nestjs/common';
import { FreefireBdMockAdapter } from './freefire-bd-mock.adapter';
import { PubgMockAdapter } from './pubg-mock.adapter';
import { TOPUP_PROVIDER_ADAPTERS } from './topup-adapter.interface';
import { TopupProviderRegistryService } from './topup-provider-registry.service';

@Module({
  providers: [
    PubgMockAdapter,
    FreefireBdMockAdapter,
    {
      provide: TOPUP_PROVIDER_ADAPTERS,
      useFactory: (pubg: PubgMockAdapter, freeFire: FreefireBdMockAdapter) => [pubg, freeFire],
      inject: [PubgMockAdapter, FreefireBdMockAdapter],
    },
    TopupProviderRegistryService,
  ],
  exports: [TopupProviderRegistryService, TOPUP_PROVIDER_ADAPTERS],
})
export class TopupAdaptersModule {}
