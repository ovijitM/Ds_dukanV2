import type { GroupRoutingRule } from '../group-profile.types';

export const telegramItemsGroup: GroupRoutingRule = {
  folderKey: 'telegram-items',
  displayName: 'Telegram Items',
  targetKind: 'category',
  targetSlug: 'telegram-items',
  flow: 'STANDARD',
  cardHeader: 'TELEGRAM ITEMS',
  gameFooter: 'TELEGRAM ITEMS',
  aliases: ['telegram items', 'telegram iteams', 'teligram iteams', 'teligram items'],
};
