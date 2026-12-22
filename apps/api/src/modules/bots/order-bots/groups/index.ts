import { GAME_TOPUP_GROUP_RULES } from './game-topup-groups';
import { GroupFulfillmentFlow, GroupRoutingRule, normalizeGroupTitle } from './group-profile.types';
import { LOGIN_TOPUP_GROUP_RULES } from './login-topup-groups';
import { PUBG_GROUP_RULES } from './pubg-groups';

export type { GroupFulfillmentFlow, GroupRoutingRule };
export { GAME_TOPUP_GROUP_RULES, LOGIN_TOPUP_GROUP_RULES, PUBG_GROUP_RULES, normalizeGroupTitle };

/**
 * Combined registry of all 21 default manual fulfillment groups organized by product family:
 * - `pubg-groups.ts` (4 PUBG Mobile per-variant groups)
 * - `game-topup-groups.ts` (11 UID/Server Game Top-Up groups)
 * - `login-topup-groups.ts` (6 Login / QR / Supercell groups)
 */
export const DEFAULT_GROUP_ROUTING_RULES: readonly GroupRoutingRule[] = [
  ...PUBG_GROUP_RULES,
  ...GAME_TOPUP_GROUP_RULES,
  ...LOGIN_TOPUP_GROUP_RULES,
];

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
