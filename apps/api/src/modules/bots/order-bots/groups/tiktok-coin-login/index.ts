import type { GroupRoutingRule } from '../group-profile.types';

export const tiktokCoinLoginGroup: GroupRoutingRule = {
  folderKey: 'tiktok-coin-login',
  displayName: 'TikTok Coin Login',
  targetKind: 'category',
  targetSlug: 'login-tiktok-coins',
  flow: 'LOGIN_OTP',
  cardHeader: 'TIKTOK COIN LOGIN TOP-UP',
  gameFooter: 'TIKTOK COINS',
  aliases: [
    'tiktok coin login',
    'tiktok coins login',
    'tiktok coins',
    'tiktok coin',
    'tiktok login',
  ],
};
