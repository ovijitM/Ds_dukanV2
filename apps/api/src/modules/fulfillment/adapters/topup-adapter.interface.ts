export type NicknameCheckResult =
  | { status: 'FOUND'; nickname: string }
  | { status: 'NOT_FOUND'; message: string }
  | { status: 'UNAVAILABLE'; reason: string };

export interface TopupJobMeta {
  sparkJobId?: string;
  sparkPicks?: Record<string, number>;
  targetUc?: number;
  expectedCodes?: number;
}

export type TopupSubmitResult =
  | {
      status: 'SUCCESS';
      externalApiRef: string;
      deliveredNote?: string;
      midasbuyOrderNumbers?: string[];
      characName?: string;
      creditedUc?: number;
    }
  | {
      status: 'PENDING_JOB';
      externalApiRef: string;
      reason?: string;
      meta?: TopupJobMeta;
    }
  | {
      status: 'FALLBACK_MANUAL';
      reason: string;
      externalApiRef?: string;
      errorCodes?: string[];
    }
  | {
      status: 'PARTIAL_MANUAL';
      externalApiRef: string;
      targetUc: number;
      creditedUc: number;
      remainingUc: number;
      midasbuyOrderNumbers: string[];
      characName?: string;
      errorCodes?: string[];
      reason: string;
    }
  | { status: 'REJECTED'; reason: string }
  | { status: 'AMBIGUOUS'; reason: string };

export type TopupStatusResult = TopupSubmitResult;

export interface TopupParams {
  orderCode: string;
  playerId: string;
  server?: string;
  customerInputs?: Record<string, string>;
  externalProductId: string;
  packageCode: string | null;
  packageName?: string | null;
  quantity?: number;
  region?: string;
  externalApiRef?: string | null;
}

export interface TopupPollContext {
  externalApiRef?: string | null;
  targetUc?: number;
  expectedCodes?: number;
  waitSeconds?: number;
}

export interface ITopupProviderAdapter {
  readonly providerKey: string;
  checkNickname(params: TopupParams): Promise<NicknameCheckResult>;
  submitTopup(params: TopupParams): Promise<TopupSubmitResult>;
  pollStatus(orderCode: string, context?: TopupPollContext): Promise<TopupStatusResult>;
}

export const TOPUP_PROVIDER_ADAPTERS = 'TOPUP_PROVIDER_ADAPTERS';

export abstract class DeterministicMockTopupAdapter implements ITopupProviderAdapter {
  abstract readonly providerKey: string;
  private readonly orderResults = new Map<string, TopupStatusResult>();
  private readonly pollCounts = new Map<string, number>();

  async checkNickname(params: TopupParams): Promise<NicknameCheckResult> {
    if (params.playerId === '0000000') return { status: 'NOT_FOUND', message: 'Player Not Found' };
    if (params.playerId === '9999999') return { status: 'UNAVAILABLE', reason: 'Nickname service timed out' };
    return { status: 'FOUND', nickname: this.nicknameFor(params.playerId) };
  }

  async submitTopup(params: TopupParams): Promise<TopupSubmitResult> {
    const existing = this.orderResults.get(params.orderCode);
    if (existing?.status === 'SUCCESS') return existing;
    if (params.playerId === '88888801' || params.playerId.endsWith('FAIL')) {
      const rejected = { status: 'REJECTED' as const, reason: 'Provider rejected this player or product' };
      this.orderResults.set(params.orderCode, rejected);
      return rejected;
    }
    if (params.playerId === '88888802') {
      this.pollCounts.set(params.orderCode, 0);
      const ambiguous = { status: 'AMBIGUOUS' as const, reason: 'Provider response timed out' };
      this.orderResults.set(params.orderCode, ambiguous);
      return ambiguous;
    }
    if (params.playerId === '88888803' || params.playerId === '9999999') {
      const ambiguous = { status: 'AMBIGUOUS' as const, reason: 'Provider response timed out' };
      this.orderResults.set(params.orderCode, ambiguous);
      return ambiguous;
    }
    const success = { status: 'SUCCESS' as const, externalApiRef: `${this.providerKey}-${params.orderCode}` };
    this.orderResults.set(params.orderCode, success);
    return success;
  }

  async pollStatus(orderCode: string): Promise<TopupStatusResult> {
    const current = this.orderResults.get(orderCode);
    if (!current) return { status: 'AMBIGUOUS', reason: 'Unknown provider order' };
    if (current.status !== 'AMBIGUOUS') return current;
    const count = this.pollCounts.get(orderCode) ?? 0;
    if (count === 0 && orderCode && this.orderResults.get(orderCode) === current) {
      const paramsPlayer = this.pollCounts.has(orderCode);
      if (paramsPlayer) {
        this.pollCounts.set(orderCode, 1);
        // Mock timeout orders resolve on first poll except the explicit persistent-timeout test ID.
        const success = { status: 'SUCCESS' as const, externalApiRef: `${this.providerKey}-${orderCode}` };
        this.orderResults.set(orderCode, success);
        return success;
      }
    }
    return current;
  }

  private nicknameFor(playerId: string): string {
    return `${this.providerKey === 'pubg_mock' ? 'DS_PUBG' : 'DS_FF'}_${playerId}`;
  }
}
