import type { GroupRoutingRule } from '../group-profile.types';

export const pubgSubscriptionGroup: GroupRoutingRule = {
  folderKey: 'pubg-subscription',
  displayName: 'PUBG Subscription',
  targetKind: 'product',
  targetSlug: 'pubg-subscription',
  flow: 'STANDARD',
  cardHeader: 'PUBG MOBILE SUBSCRIPTION',
  gameFooter: 'PUBG MOBILE',
  aliases: ['pubg subscription', 'pubg sub'],
};
