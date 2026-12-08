import { FulfillmentMode, InputFieldType, ProductType } from '@dsdukan/shared';
import { GENSHIN_SCHEMA, SeedProductDef } from '../seed-types';

export const OTHER_GAME_TOP_UP_PRODUCTS: SeedProductDef[] = [
  // Delta Force Variants
  {
    categorySlug: 'delta-force',
    slug: 'delta-force-uid',
    name: 'Delta Force (UID)',
    fallbackEmoji: '🔺',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'player_id', label: 'Delta Force Player ID', type: InputFieldType.TEXT, required: true, isSensitive: false, stepOrder: 1 },
    ],
    packages: [
      { name: '60 Delta Coins', price: '1.0500', costPrice: '0.9400' },
      { name: '300 Delta Coins', price: '4.9500', costPrice: '4.5000' },
    ],
  },
  {
    categorySlug: 'delta-force',
    slug: 'delta-force-subscription',
    name: 'Delta Force Subscription',
    fallbackEmoji: '👑',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'player_id', label: 'Delta Force Player ID', type: InputFieldType.TEXT, required: true, isSensitive: false, stepOrder: 1 },
    ],
    packages: [{ name: 'Delta Force Monthly Pass', price: '5.5000', costPrice: '4.9500' }],
  },

  // Arena Breakout Variants
  {
    categorySlug: 'arena-breakout',
    slug: 'arena-breakout-uid',
    name: 'Arena Breakout (UID)',
    fallbackEmoji: '🎯',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'player_id', label: 'Player ID', type: InputFieldType.NUMBER, required: true, isSensitive: false, stepOrder: 1 },
    ],
    packages: [
      { name: '60 Bonds', price: '1.0500', costPrice: '0.9500' },
      { name: '310 Bonds', price: '4.9500', costPrice: '4.5500' },
    ],
  },
  {
    categorySlug: 'arena-breakout',
    slug: 'arena-breakout-subscription',
    name: 'Arena Breakout Subscription',
    fallbackEmoji: '👑',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'player_id', label: 'Player ID', type: InputFieldType.NUMBER, required: true, isSensitive: false, stepOrder: 1 },
    ],
    packages: [{ name: 'Elite Trial / Battle Pass', price: '5.2000', costPrice: '4.7000' }],
  },

  // Arena Breakout Infinite Variants
  {
    categorySlug: 'arena-breakout-infinite',
    slug: 'arena-breakout-infinite-uid',
    name: 'Arena Breakout (UID)',
    fallbackEmoji: '♾️',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'player_id', label: 'Player ID', type: InputFieldType.TEXT, required: true, isSensitive: false, stepOrder: 1 },
    ],
    packages: [
      { name: '100 Bonds (PC)', price: '1.6000', costPrice: '1.4500' },
      { name: '500 Bonds (PC)', price: '7.5000', costPrice: '6.9000' },
    ],
  },
  {
    categorySlug: 'arena-breakout-infinite',
    slug: 'arena-breakout-infinite-subscription',
    name: 'Arena Breakout Subscription',
    fallbackEmoji: '👑',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'player_id', label: 'Player ID', type: InputFieldType.TEXT, required: true, isSensitive: false, stepOrder: 1 },
    ],
    packages: [{ name: 'Elite Subscription (30 Days)', price: '5.5000', costPrice: '4.9500' }],
  },

  // Honor of Kings Variants
  {
    categorySlug: 'honor-of-kings',
    slug: 'honor-of-kings-uid',
    name: 'Honor of Kings (UID Token)',
    fallbackEmoji: '🏆',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'player_id', label: 'Honor of Kings UID', type: InputFieldType.NUMBER, required: true, isSensitive: false, stepOrder: 1 },
    ],
    packages: [
      { name: '80 Tokens', price: '1.0500', costPrice: '0.9400' },
      { name: '400 Tokens', price: '4.9500', costPrice: '4.5500' },
    ],
  },
  {
    categorySlug: 'honor-of-kings',
    slug: 'honor-of-kings-subscription',
    name: 'Honor of Kings Subscription',
    fallbackEmoji: '👑',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'player_id', label: 'Honor of Kings UID', type: InputFieldType.NUMBER, required: true, isSensitive: false, stepOrder: 1 },
    ],
    packages: [
      { name: 'Weekly Card', price: '1.1000', costPrice: '0.9800' },
      { name: 'Weekly Card Plus', price: '3.2000', costPrice: '2.9000' },
    ],
  },
  {
    categorySlug: 'honor-of-kings',
    slug: 'honor-of-kings-player',
    name: 'Honor of Kings (Player)',
    fallbackEmoji: '🎮',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'player_id', label: 'Honor of Kings Player ID', type: InputFieldType.TEXT, required: true, isSensitive: false, stepOrder: 1 },
    ],
    packages: [
      { name: '80 Tokens (Player)', price: '1.1000', costPrice: '0.9800' },
      { name: '400 Tokens (Player)', price: '5.1000', costPrice: '4.6500' },
    ],
  },

  // Telegram Items Variants
  {
    categorySlug: 'telegram-items',
    slug: 'telegram-stars-username',
    name: 'Telegram Stars',
    fallbackEmoji: '⭐',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'telegram_username', label: 'Telegram @Username', type: InputFieldType.TEXT, required: true, placeholder: '@username', isSensitive: false, stepOrder: 1 },
    ],
    packages: [
      { name: '100 Stars', price: '2.1000', costPrice: '1.9000' },
      { name: '500 Stars', price: '9.9000', costPrice: '9.1000' },
    ],
  },
  {
    categorySlug: 'telegram-items',
    slug: 'telegram-premium-username',
    name: 'Telegram Subscription',
    fallbackEmoji: '✈️',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'telegram_username', label: 'Telegram @Username', type: InputFieldType.TEXT, required: true, placeholder: '@username', isSensitive: false, stepOrder: 1 },
    ],
    packages: [
      { name: 'Telegram Premium (3 Months)', price: '12.5000', costPrice: '11.4000' },
      { name: 'Telegram Premium (6 Months)', price: '18.5000', costPrice: '16.9000' },
      { name: 'Telegram Premium (12 Months)', price: '31.5000', costPrice: '28.9000' },
    ],
  },
  {
    categorySlug: 'telegram-items',
    slug: 'telegram-gifts',
    name: 'Telegram Gifts',
    fallbackEmoji: '🎁',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'telegram_username', label: 'Recipient Telegram @Username', type: InputFieldType.TEXT, required: true, placeholder: '@username', isSensitive: false, stepOrder: 1 },
    ],
    packages: [
      { name: 'Telegram Gift (50 Stars)', price: '1.2500', costPrice: '1.1000' },
      { name: 'Telegram Gift (100 Stars)', price: '2.3000', costPrice: '2.0500' },
    ],
  },

  // 8 Ball Pool Variants
  {
    categorySlug: '8-ball-pool',
    slug: '8-ball-pool-uid',
    name: '8 Ball Pool Cash (UID)',
    fallbackEmoji: '💵',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'unique_id', label: '8 Ball Pool Unique ID', type: InputFieldType.TEXT, required: true, isSensitive: false, stepOrder: 1 },
    ],
    packages: [
      { name: '50 Cash', price: '2.2000', costPrice: '1.9500' },
      { name: '160 Cash', price: '5.5000', costPrice: '4.9500' },
    ],
  },
  {
    categorySlug: '8-ball-pool',
    slug: '8-ball-pool-coins',
    name: '8 Ball Pool Coins',
    fallbackEmoji: '🪙',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'unique_id', label: '8 Ball Pool Unique ID', type: InputFieldType.TEXT, required: true, isSensitive: false, stepOrder: 1 },
    ],
    packages: [
      { name: '100K Coins', price: '1.5000', costPrice: '1.3000' },
      { name: '1M Coins', price: '6.5000', costPrice: '5.8000' },
    ],
  },

  // Genshin Impact Variants
  {
    categorySlug: 'genshin-impact',
    slug: 'genshin-impact-uid',
    name: 'Genesis Crystals',
    fallbackEmoji: '✨',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: GENSHIN_SCHEMA,
    packages: [
      { name: '60 Genesis Crystals', price: '0.9900', costPrice: '0.8800' },
      { name: '300+30 Genesis Crystals', price: '4.7000', costPrice: '4.2500' },
    ],
  },
  {
    categorySlug: 'genshin-impact',
    slug: 'genshin-impact-chronal-nexus',
    name: 'Chronal Nexus',
    fallbackEmoji: '🌀',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: GENSHIN_SCHEMA,
    packages: [{ name: 'Chronal Nexus Pack', price: '4.9000', costPrice: '4.4500' }],
  },
  {
    categorySlug: 'genshin-impact',
    slug: 'genshin-impact-subscription',
    name: 'Genshin Impact Subscription',
    fallbackEmoji: '🌙',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: GENSHIN_SCHEMA,
    packages: [{ name: 'Blessing of the Welkin Moon', price: '4.6000', costPrice: '4.1500' }],
  },
];

export const WHITEOUT_SURVIVAL_PRODUCTS: SeedProductDef[] = [
  {
    categorySlug: 'whiteout-survival',
    slug: 'whiteout-survival-frost-stars',
    name: 'Whiteout Survival Frost Stars',
    fallbackEmoji: '❄️',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'player_id', label: 'Whiteout Survival Player ID', type: InputFieldType.NUMBER, required: true, isSensitive: false, stepOrder: 1 },
    ],
    packages: [
      { name: '499 Frost Stars', price: '4.9500', costPrice: '4.5000' },
      { name: '999 Frost Stars', price: '9.8500', costPrice: '9.0000' },
    ],
  },
];
