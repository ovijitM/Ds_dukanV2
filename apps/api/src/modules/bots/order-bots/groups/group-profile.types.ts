export type GroupFulfillmentFlow = 'STANDARD' | 'QR_LOGIN' | 'LOGIN_OTP';

export interface GroupRoutingRule {
  displayName: string;
  targetKind: 'product' | 'category';
  targetSlug: string;
  flow?: GroupFulfillmentFlow;
  aliases: readonly string[];
}

export function normalizeGroupTitle(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
