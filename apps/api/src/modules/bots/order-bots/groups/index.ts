import { eightBallPoolGroup } from './8-ball-pool';
import { arenaBreakoutGroup } from './arena-breakout';
import { arenaBreakoutInfiniteGroup } from './arena-breakout-infinite';
import { callOfDutyLoginGroup } from './call-of-duty-login';
import { deltaForceGroup } from './delta-force';
import { efootballTopUpGroup } from './efootball-top-up';
import { freeFireTopUpGroup } from './free-fire-top-up';
import { genshinImpactGroup } from './genshin-impact';
import {
  GroupActiveKeyboardOptions,
  GroupCardRenderContext,
  GroupCustomerClaimNoticeParams,
  GroupFailureAction,
  GroupFulfillmentFlow,
  GroupRoutingRule,
  normalizeGroupTitle,
} from './group-profile.types';
import { honorOfKingsGroup } from './honor-of-kings';
import { magicChessGoGoGroup } from './magic-chess-go-go';
import { pubgCnWebGroup } from './pubg-cn-web';
import { pubgMobileLoginQrGroup } from './pubg-mobile-login-qr';
import { pubgSubscriptionGroup } from './pubg-subscription';
import { pubgViaCardGroup } from './pubg-via-card';
import { pubgWowTokenGroup } from './pubg-wow-token';
import { supercellLoginTopUpGroup } from './supercell-login-top-up';
import { telegramItemsGroup } from './telegram-items';
import { tiktokCoinLoginGroup } from './tiktok-coin-login';
import { whiteoutSurvivalGroup } from './whiteout-survival';
import { yallaLudoLoginGroup } from './yalla-ludo-login';

export type {
  GroupActiveKeyboardOptions,
  GroupCardRenderContext,
  GroupCustomerClaimNoticeParams,
  GroupFailureAction,
  GroupFulfillmentFlow,
  GroupRoutingRule,
};
export {
  arenaBreakoutGroup,
  arenaBreakoutInfiniteGroup,
  callOfDutyLoginGroup,
  deltaForceGroup,
  efootballTopUpGroup,
  eightBallPoolGroup,
  freeFireTopUpGroup,
  genshinImpactGroup,
  honorOfKingsGroup,
  magicChessGoGoGroup,
  normalizeGroupTitle,
  pubgCnWebGroup,
  pubgMobileLoginQrGroup,
  pubgSubscriptionGroup,
  pubgViaCardGroup,
  pubgWowTokenGroup,
  supercellLoginTopUpGroup,
  telegramItemsGroup,
  tiktokCoinLoginGroup,
  whiteoutSurvivalGroup,
  yallaLudoLoginGroup,
};

/**
 * Registry of all 20 individual manual group bot folders.
 * Each group bot has its own dedicated folder under `order-bots/groups/<group-slug>/`.
 */
export const DEFAULT_GROUP_ROUTING_RULES: readonly GroupRoutingRule[] = [
  // PUBG Mobile per-variant groups
  pubgCnWebGroup,
  pubgViaCardGroup,
  pubgSubscriptionGroup,
  pubgWowTokenGroup,

  // Game Top-Up groups
  freeFireTopUpGroup,
  deltaForceGroup,
  arenaBreakoutGroup,
  arenaBreakoutInfiniteGroup,
  honorOfKingsGroup,
  telegramItemsGroup,
  eightBallPoolGroup,
  genshinImpactGroup,
  magicChessGoGoGroup,
  whiteoutSurvivalGroup,

  // Supercell & Login Top-Up groups
  supercellLoginTopUpGroup,
  pubgMobileLoginQrGroup,
  efootballTopUpGroup,
  yallaLudoLoginGroup,
  callOfDutyLoginGroup,
  tiktokCoinLoginGroup,
];

/**
 * Category slugs whose preset group was removed because every product is now AUTO_API.
 * Loading the default groups archives any group still saved for them.
 */
export const RETIRED_GROUP_CATEGORY_SLUGS: readonly string[] = ['mobile-legends'];

const RULE_BY_ALIAS = new Map<string, GroupRoutingRule>();
const RULE_BY_SLUG = new Map<string, GroupRoutingRule>();

for (const rule of DEFAULT_GROUP_ROUTING_RULES) {
  RULE_BY_SLUG.set(rule.targetSlug, rule);
  for (const alias of rule.aliases) {
    RULE_BY_ALIAS.set(normalizeGroupTitle(alias), rule);
  }
}

export function matchGroupRoutingRule(chatTitle: string): GroupRoutingRule | null {
  const normalized = normalizeGroupTitle(chatTitle);
  if (!normalized) return null;
  return RULE_BY_ALIAS.get(normalized) ?? null;
}

export function getGroupRoutingRuleBySlug(targetSlug: string): GroupRoutingRule | null {
  return RULE_BY_SLUG.get(targetSlug.trim().toLowerCase()) ?? null;
}
