export type GroupFulfillmentFlow = 'STANDARD' | 'QR_LOGIN' | 'LOGIN_OTP';

export interface GroupRoutingRule {
  /** Folder & canonical identifier for this manual group bot. */
  folderKey: string;
  /** Default group display name shown in Admin and Telegram binding confirmations. */
  displayName: string;
  /** Whether this group routes a specific product variant or an entire category. */
  targetKind: 'product' | 'category';
  /** Seeded product or category slug in MongoDB catalog. */
  targetSlug: string;
  /** Fulfillment workflow for this group bot (`STANDARD`, `QR_LOGIN`, or `LOGIN_OTP`). */
  flow: GroupFulfillmentFlow;
  /** Optional custom card header override displayed at the top of the Telegram order card. */
  cardHeader?: string;
  /** Optional custom game footer override displayed at the bottom of the Telegram order card. */
  gameFooter?: string;
  /** Normalized Telegram group titles that auto-bind to this group bot. */
  aliases: readonly string[];
}

export function normalizeGroupTitle(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
