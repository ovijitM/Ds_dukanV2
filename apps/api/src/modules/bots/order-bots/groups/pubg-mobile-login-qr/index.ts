import type { GroupRoutingRule } from '../group-profile.types';

export const pubgMobileLoginQrGroup: GroupRoutingRule = {
  folderKey: 'pubg-mobile-login-qr',
  displayName: 'PUBG Mobile Login QR',
  targetKind: 'category',
  targetSlug: 'login-pubg-mobile',
  flow: 'QR_LOGIN',
  cardHeader: 'PUBG MOBILE LOGIN QR',
  gameFooter: 'PUBG MOBILE',
  aliases: ['pubg mobile login qr', 'pubg mobile login', 'pubg login qr', 'pubg login'],
};
