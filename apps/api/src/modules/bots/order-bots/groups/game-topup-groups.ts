import type { GroupRoutingRule } from './group-profile.types';

/** Game Top-Up category manual fulfillment groups (1 dedicated Order Bot per game group). */
export const GAME_TOPUP_GROUP_RULES: readonly GroupRoutingRule[] = [
  {
    displayName: 'Free Fire Top-Up',
    targetKind: 'category',
    targetSlug: 'free-fire-top-up',
    flow: 'STANDARD',
    aliases: ['free fire top up', 'free fire topup', 'free fire'],
  },
  {
    displayName: 'Mobile Legends',
    targetKind: 'category',
    targetSlug: 'mobile-legends',
    flow: 'STANDARD',
    aliases: ['mobile legends', 'mobile legends top up', 'mobile legends topup', 'mlbb'],
  },
  {
    displayName: 'Delta Force',
    targetKind: 'category',
    targetSlug: 'delta-force',
    flow: 'STANDARD',
    aliases: ['delta force', 'deltra force', 'delta force top up', 'delta force topup'],
  },
  {
    displayName: 'Arena Breakout',
    targetKind: 'category',
    targetSlug: 'arena-breakout',
    flow: 'STANDARD',
    aliases: ['arena breakout', 'arena breakout top up', 'arena breakout topup'],
  },
  {
    displayName: 'Arena Breakout Infinite',
    targetKind: 'category',
    targetSlug: 'arena-breakout-infinite',
    flow: 'STANDARD',
    aliases: [
      'arena breakout infinite',
      'arena breakout infinite top up',
      'arena breakout infinite topup',
    ],
  },
  {
    displayName: 'Honor of Kings',
    targetKind: 'category',
    targetSlug: 'honor-of-kings',
    flow: 'STANDARD',
    aliases: ['honor of kings', 'honer of kings', 'honor of king', 'honer of king', 'hok'],
  },
  {
    displayName: 'Telegram Items',
    targetKind: 'category',
    targetSlug: 'telegram-items',
    flow: 'STANDARD',
    aliases: ['telegram items', 'telegram iteams', 'teligram iteams', 'teligram items'],
  },
  {
    displayName: '8 Ball Pool',
    targetKind: 'category',
    targetSlug: '8-ball-pool',
    flow: 'STANDARD',
    aliases: ['8 ball pool', '8ball pool'],
  },
  {
    displayName: 'Genshin Impact',
    targetKind: 'category',
    targetSlug: 'genshin-impact',
    flow: 'STANDARD',
    aliases: ['genshin impact', 'genshin'],
  },
  {
    displayName: 'Magic Chess: Go Go',
    targetKind: 'category',
    targetSlug: 'magic-chess-go-go',
    flow: 'STANDARD',
    aliases: [
      'magic chess go go',
      'magin chess go go',
      'magic chess gogo',
      'magin chess gogo',
      'magic chess',
    ],
  },
  {
    displayName: 'Whiteout Survival',
    targetKind: 'category',
    targetSlug: 'whiteout-survival',
    flow: 'STANDARD',
    aliases: ['whiteout survival', 'whiteout'],
  },
];
