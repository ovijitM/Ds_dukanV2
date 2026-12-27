import { CATALOG_EMOJI_IDS } from '../../../notifications/custom-emojis';
import { SeedCategoryDef, SeedProductDef } from '../seed-types';
import { FREE_FIRE_PRODUCTS } from './free-fire.seed';
import { MAGIC_CHESS_PRODUCTS } from './magic-chess.seed';
import { MOBILE_LEGENDS_PRODUCTS } from './mobile-legends.seed';
import { OTHER_GAME_TOP_UP_PRODUCTS, WHITEOUT_SURVIVAL_PRODUCTS } from './other-games.seed';
import { PUBG_MOBILE_PRODUCTS } from './pubg-mobile.seed';

export const GAME_TOP_UP_SUB_CATEGORIES: SeedCategoryDef[] = [
  { slug: 'pubg-mobile-top-up', parentSlug: 'game-top-up', name: 'PUBG Mobile Top-Up', fallbackEmoji: '🔫', customEmojiId: CATALOG_EMOJI_IDS.pubg, sortOrder: 1 },
  { slug: 'free-fire-top-up', parentSlug: 'game-top-up', name: 'Free Fire Top-Up', fallbackEmoji: '🔥', customEmojiId: CATALOG_EMOJI_IDS.freeFire, sortOrder: 2 },
  { slug: 'mobile-legends', parentSlug: 'game-top-up', name: 'Mobile Legends', fallbackEmoji: '⚔️', customEmojiId: CATALOG_EMOJI_IDS.mobileLegends, sortOrder: 3 },
  { slug: 'delta-force', parentSlug: 'game-top-up', name: 'Delta Force', fallbackEmoji: '🔺', customEmojiId: CATALOG_EMOJI_IDS.deltaForce, sortOrder: 4 },
  { slug: 'arena-breakout', parentSlug: 'game-top-up', name: 'Arena Breakout', fallbackEmoji: '🎯', customEmojiId: CATALOG_EMOJI_IDS.arenaBreakout, sortOrder: 5 },
  { slug: 'arena-breakout-infinite', parentSlug: 'game-top-up', name: 'Arena Breakout Infinite', fallbackEmoji: '♾️', customEmojiId: CATALOG_EMOJI_IDS.arenaBreakoutInfinite, sortOrder: 6 },
  { slug: 'honor-of-kings', parentSlug: 'game-top-up', name: 'Honor of Kings', fallbackEmoji: '🏆', customEmojiId: CATALOG_EMOJI_IDS.honorOfKings, sortOrder: 7 },
  { slug: 'telegram-items', parentSlug: 'game-top-up', name: 'Telegram Items', fallbackEmoji: '✈️', customEmojiId: CATALOG_EMOJI_IDS.telegram, sortOrder: 8 },
  { slug: '8-ball-pool', parentSlug: 'game-top-up', name: '8 Ball Pool', fallbackEmoji: '🎱', sortOrder: 9 },
  { slug: 'genshin-impact', parentSlug: 'game-top-up', name: 'Genshin Impact', fallbackEmoji: '✨', customEmojiId: CATALOG_EMOJI_IDS.genshin, sortOrder: 10 },
  { slug: 'magic-chess-go-go', parentSlug: 'game-top-up', name: 'Magic Chess: Go Go', fallbackEmoji: '♟️', customEmojiId: CATALOG_EMOJI_IDS.chessKnight, sortOrder: 11 },
  { slug: 'whiteout-survival', parentSlug: 'game-top-up', name: 'Whiteout Survival', fallbackEmoji: '❄️', customEmojiId: CATALOG_EMOJI_IDS.snow, sortOrder: 12 },
];

export const GAME_TOP_UP_PRODUCTS: SeedProductDef[] = [
  ...PUBG_MOBILE_PRODUCTS,
  ...FREE_FIRE_PRODUCTS,
  ...MOBILE_LEGENDS_PRODUCTS,
  ...OTHER_GAME_TOP_UP_PRODUCTS,
  ...MAGIC_CHESS_PRODUCTS,
  ...WHITEOUT_SURVIVAL_PRODUCTS,
];
