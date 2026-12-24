import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import {
  ITopupProviderAdapter,
  NicknameCheckResult,
  TOPUP_PROVIDER_ADAPTERS,
  TopupParams,
  TopupPollContext,
} from './topup-adapter.interface';

@Injectable()
export class TopupProviderRegistryService {
  private readonly adaptersByKey: Map<string, ITopupProviderAdapter>;

  constructor(@Inject(TOPUP_PROVIDER_ADAPTERS) adapters: ITopupProviderAdapter[]) {
    this.adaptersByKey = new Map(adapters.map((adapter) => [adapter.providerKey, adapter]));
  }

  hasProvider(providerKey: string | undefined): boolean {
    return Boolean(providerKey && this.adaptersByKey.has(providerKey));
  }

  listProviderKeys(): string[] {
    return Array.from(this.adaptersByKey.keys());
  }

  checkNickname(providerKey: string, params: TopupParams): Promise<NicknameCheckResult> {
    return this.requireAdapter(providerKey).checkNickname(params);
  }

  submitTopup(providerKey: string, params: TopupParams) {
    return this.requireAdapter(providerKey).submitTopup(params);
  }

  pollStatus(providerKey: string, orderCode: string, context?: TopupPollContext) {
    return this.requireAdapter(providerKey).pollStatus(orderCode, context);
  }

  private requireAdapter(providerKey: string): ITopupProviderAdapter {
    const adapter = this.adaptersByKey.get(providerKey);
    if (!adapter) throw new BadRequestException(`Unknown AUTO_API provider: ${providerKey}`);
    return adapter;
  }
}
