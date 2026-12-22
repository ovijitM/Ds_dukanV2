import type { GroupRoutingRule } from './group-profile.types';

/** Login Top-Up, QR Login, and Supercell manual fulfillment groups. */
export const LOGIN_TOPUP_GROUP_RULES: readonly GroupRoutingRule[] = [
  {
    displayName: 'Supercell Login Top-Up',
    targetKind: 'category',
    targetSlug: 'supercell-login-top-up',
    flow: 'LOGIN_OTP',
    aliases: ['supercell login top up', 'supercell login topup', 'supercell login', 'supercell'],
  },
  {
    displayName: 'PUBG Mobile Login QR',
    targetKind: 'category',
    targetSlug: 'login-pubg-mobile',
    flow: 'QR_LOGIN',
    aliases: ['pubg mobile login qr', 'pubg mobile login', 'pubg login qr', 'pubg login'],
  },
  {
    displayName: 'eFootball Top-Up',
    targetKind: 'category',
    targetSlug: 'login-efootball',
    flow: 'LOGIN_OTP',
    aliases: ['efootball top up', 'efootball topup', 'efootball login', 'efootball'],
  },
  {
    displayName: 'Yalla Ludo Login',
    targetKind: 'category',
    targetSlug: 'login-yalla-ludo',
    flow: 'LOGIN_OTP',
    aliases: ['yalla ludo login', 'yalla ludu login', 'yalla ludo', 'yalla ludu'],
  },
  {
    displayName: 'Call of Duty Login',
    targetKind: 'category',
    targetSlug: 'login-call-of-duty',
    flow: 'LOGIN_OTP',
    aliases: ['call of duty login', 'call of duty', 'codm login', 'cod login'],
  },
  {
    displayName: 'TikTok Coin Login',
    targetKind: 'category',
    targetSlug: 'login-tiktok-coins',
    flow: 'LOGIN_OTP',
    aliases: [
      'tiktok coin login',
      'tiktok coins login',
      'tiktok coins',
      'tiktok coin',
      'tiktok login',
    ],
  },
];
