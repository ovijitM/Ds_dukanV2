import { CATALOG_EMOJI_IDS } from '../../../notifications/custom-emojis';
import { SeedCategoryDef, SeedProductDef } from '../seed-types';
import { FREE_FIRE_PRODUCTS } from './free-fire.seed';
import { MAGIC_CHESS_PRODUCTS } from './magic-chess.seed';
import { MOBILE_LEGENDS_PRODUCTS } from './mobile-legends.seed';
import { OTHER_GAME_TOP_UP_PRODUCTS, WHITEOUT_SURVIVAL_PRODUCTS } from './other-games.seed';
import { PUBG_MOBILE_PRODUCTS } from './pubg-mobile.seed';

export const GAME_TOP_UP_SUB_CATEGORIES: SeedCategoryDef[] = [
  { slug: 'pubg-mobile-top-up', parentSlug: 'game-top-up', name: 'PUBG Mobile Top-Up', fallbackEmoji: '🔫', customEmojiId: '6170466582293127320', sortOrder: 1 },
  { slug: 'free-fire-top-up', parentSlug: 'game-top-up', name: 'Free Fire Top-Up', fallbackEmoji: '🔥', customEmojiId: '6170196381605570300', sortOrder: 2 },
  { slug: 'mobile-legends', parentSlug: 'game-top-up', name: 'Mobile Legends', fallbackEmoji: '⚔️', customEmojiId: '6170254312124458935', sortOrder: 3 },
  { slug: 'delta-force', parentSlug: 'game-top-up', name: 'Delta Force', fallbackEmoji: '🔺', customEmojiId: CATALOG_EMOJI_IDS.deltaForce, sortOrder: 4 },
  { slug: 'arena-breakout', parentSlug: 'game-top-up', name: 'Arena Breakout', fallbackEmoji: '🎯', customEmojiId: CATALOG_EMOJI_IDS.arenaBreakout, sortOrder: 5 },
  { slug: 'arena-breakout-infinite', parentSlug: 'game-top-up', name: 'Arena Breakout Infinite', fallbackEmoji: '♾️', customEmojiId: CATALOG_EMOJI_IDS.arenaBreakoutInfinite, sortOrder: 6 },
  { slug: 'honor-of-kings', parentSlug: 'game-top-up', name: 'Honor of Kings', fallbackEmoji: '🏆', customEmojiId: CATALOG_EMOJI_IDS.honorOfKings, sortOrder: 7 },
  { slug: 'telegram-items', parentSlug: 'game-top-up', name: 'Telegram Items', fallbackEmoji: '✈️', customEmojiId: CATALOG_EMOJI_IDS.telegram, sortOrder: 8 },
  { slug: '8-ball-pool', parentSlug: 'game-top-up', name: '8 Ball Pool', fallbackEmoji: '🎱', customEmojiId: '6167763888222774375', sortOrder: 10 },
  { slug: 'genshin-impact', parentSlug: 'game-top-up', name: 'Genshin Impact', fallbackEmoji: '✨', customEmojiId: CATALOG_EMOJI_IDS.genshin, sortOrder: 11 },
  { slug: 'magic-chess-go-go', parentSlug: 'game-top-up', name: 'Magic Chess: Go Go', fallbackEmoji: '♟️', customEmojiId: CATALOG_EMOJI_IDS.chessKnight, sortOrder: 12 },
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
