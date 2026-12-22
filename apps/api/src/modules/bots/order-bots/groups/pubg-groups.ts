import type { GroupRoutingRule } from './group-profile.types';

/** PUBG Mobile per-variant manual fulfillment groups (1 dedicated Order Bot per group). */
export const PUBG_GROUP_RULES: readonly GroupRoutingRule[] = [
  {
    displayName: 'PUBG CN Web / Razer',
    targetKind: 'product',
    targetSlug: 'pubg-cn-web',
    flow: 'STANDARD',
    aliases: ['pubg cn web razer', 'pubg cn web', 'pubg cn', 'pubg razer'],
  },
  {
    displayName: 'PUBG Via Card',
    targetKind: 'product',
    targetSlug: 'pubg-card',
    flow: 'STANDARD',
    aliases: ['pubg via card', 'pubg card'],
  },
  {
    displayName: 'PUBG Subscription',
    targetKind: 'product',
    targetSlug: 'pubg-subscription',
    flow: 'STANDARD',
    aliases: ['pubg subscription', 'pubg sub'],
  },
  {
    displayName: 'PUBG WOW Token',
    targetKind: 'product',
    targetSlug: 'pubg-wow-token',
    flow: 'STANDARD',
    aliases: ['pubg wow token', 'pubg wow'],
  },
];
