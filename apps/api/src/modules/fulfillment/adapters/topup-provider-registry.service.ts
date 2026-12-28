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
    const resolved = this.resolveProviderKey(providerKey);
    return Boolean(resolved && this.adaptersByKey.has(resolved));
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

  private resolveProviderKey(providerKey: string | undefined): string | undefined {
    if (!providerKey) return undefined;
    // Never run mock activators outside automated tests — route legacy DB records to live providers.
    if (process.env.NODE_ENV !== 'test') {
      if (providerKey === 'pubg_mock' && this.adaptersByKey.has('spark_pubg')) {
        return 'spark_pubg';
      }
      if (providerKey === 'freefire_bd_mock' && this.adaptersByKey.has('gle_shop')) {
        return 'gle_shop';
      }
    }
    return providerKey;
  }

  private requireAdapter(providerKey: string): ITopupProviderAdapter {
    const resolvedKey = this.resolveProviderKey(providerKey) ?? providerKey;
    const adapter = this.adaptersByKey.get(resolvedKey);
    if (!adapter) throw new BadRequestException(`Unknown AUTO_API provider: ${providerKey}`);
    return adapter;
  }
}
