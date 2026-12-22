import type { GroupRoutingRule } from '../group-profile.types';

export const pubgViaCardGroup: GroupRoutingRule = {
  folderKey: 'pubg-via-card',
  displayName: 'PUBG Via Card',
  targetKind: 'product',
  targetSlug: 'pubg-card',
  flow: 'STANDARD',
  cardHeader: 'PUBG MOBILE VIA CARD',
  gameFooter: 'PUBG MOBILE',
  aliases: ['pubg via card', 'pubg card'],
};
