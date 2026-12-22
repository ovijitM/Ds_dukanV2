import type { GroupRoutingRule } from '../group-profile.types';

export const freeFireTopUpGroup: GroupRoutingRule = {
  folderKey: 'free-fire-top-up',
  displayName: 'Free Fire Top-Up',
  targetKind: 'category',
  targetSlug: 'free-fire-top-up',
  flow: 'STANDARD',
  cardHeader: 'FREE FIRE TOP-UP',
  gameFooter: 'FREE FIRE',
  aliases: ['free fire top up', 'free fire topup', 'free fire'],
};
