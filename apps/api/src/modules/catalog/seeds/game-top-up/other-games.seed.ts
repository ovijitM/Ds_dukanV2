import { CATALOG_EMOJI_IDS } from '../../../notifications/custom-emojis';
import { FulfillmentMode, InputFieldType, ProductType } from '@dsdukan/shared';
import { GENSHIN_SCHEMA, SeedProductDef } from '../seed-types';

export const OTHER_GAME_TOP_UP_PRODUCTS: SeedProductDef[] = [
  // Delta Force Variants
  {
    categorySlug: 'delta-force',
    slug: 'delta-force-uid',
    name: 'Delta Force (UID)',
    fallbackEmoji: '🔺',
    customEmojiId: CATALOG_EMOJI_IDS.deltaForce,
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'player_id', label: 'Delta Force Player ID', type: InputFieldType.TEXT, required: true, isSensitive: false, stepOrder: 1 },
    ],
    syncPackages: true,
    packages: [
      { name: '18 Delta Coins', price: '0.2500', costPrice: '0.2300' },
      { name: '30 Delta Coins', price: '0.4000', costPrice: '0.3800' },
      { name: '420+20 Delta Coins', price: '5.7000', costPrice: '5.4900' },
      { name: '680+70 Delta Coins', price: '7.8000', costPrice: '7.5400' },
      { name: '1280+200 Delta Coins', price: '15.2000', costPrice: '14.9800' },
      { name: '1680+300 Delta Coins', price: '18.6000', costPrice: '18.1000' },
      { name: '3280+670 Delta Coins', price: '39.0000', costPrice: '38.4100' },
      { name: '6480+1620 Delta Coins', price: '77.5000', costPrice: '76.8200' },
    ],
  },
  {
    categorySlug: 'delta-force',
    slug: 'delta-force-subscription',
    name: 'Delta Force Subscription',
    fallbackEmoji: '👑',
    customEmojiId: CATALOG_EMOJI_IDS.crown,
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'player_id', label: 'Delta Force Player ID', type: InputFieldType.TEXT, required: true, isSensitive: false, stepOrder: 1 },
    ],
    syncPackages: true,
    packages: [
      { name: 'Weekly Card', price: '0.8500', costPrice: '0.7800' },
      { name: 'Monthly Card', price: '8.7000', costPrice: '8.5000' },
    ],
  },

  // Arena Breakout Variants
  {
    categorySlug: 'arena-breakout',
    slug: 'arena-breakout-uid',
    name: 'Arena Breakout (UID)',
    fallbackEmoji: '🎯',
    customEmojiId: CATALOG_EMOJI_IDS.arenaBreakout,
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'player_id', label: 'Player ID', type: InputFieldType.NUMBER, required: true, isSensitive: false, stepOrder: 1 },
    ],
    syncPackages: true,
    packages: [
      { name: '66 Bonds', price: '0.8500', costPrice: '0.8000' },
      { name: '335 Bonds', price: '4.4000', costPrice: '4.0700' },
      { name: '675 Bonds', price: '8.5000', costPrice: '8.1600' },
      { name: '1690 Bonds', price: '20.5000', costPrice: '19.8300' },
      { name: '3400 Bonds', price: '42.5000', costPrice: '40.8300' },
      { name: '6820 Bonds', price: '82.5000', costPrice: '79.4900' },
    ],
  },
  {
    categorySlug: 'arena-breakout',
    slug: 'arena-breakout-subscription',
    name: 'Arena Breakout Subscription',
    fallbackEmoji: '👑',
    customEmojiId: CATALOG_EMOJI_IDS.crown,
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'player_id', label: 'Player ID', type: InputFieldType.NUMBER, required: true, isSensitive: false, stepOrder: 1 },
    ],
    syncPackages: true,
    packages: [
      { name: 'Beginner Select', price: '0.7800', costPrice: '0.7400' },
      { name: 'Monthly Advanced Battle Pass', price: '0.9500', costPrice: '0.8700' },
      { name: 'Battle Pass Premium', price: '3.8000', costPrice: '3.4800' },
      { name: 'Quarterly Premium Battle Pass Bundle', price: '11.0000', costPrice: '10.4600' },
      { name: 'Bulletproof Case (30d)', price: '2.4000', costPrice: '2.1900' },
      { name: 'Composition Case (30d)', price: '6.8000', costPrice: '6.5800' },
    ],
  },

  // Arena Breakout Infinite Variants
  {
    categorySlug: 'arena-breakout-infinite',
    slug: 'arena-breakout-infinite-uid',
    name: 'Arena Breakout Infinite (UID)',
    fallbackEmoji: '♾️',
    customEmojiId: CATALOG_EMOJI_IDS.arenaBreakoutInfinite,
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'player_id', label: 'Player ID', type: InputFieldType.TEXT, required: true, isSensitive: false, stepOrder: 1 },
    ],
    syncPackages: true,
    packages: [
      { name: '100 Bonds', price: '0.9500', costPrice: '0.8800' },
      { name: '500 Bonds', price: '4.8000', costPrice: '4.4200' },
      { name: '1000 Bonds', price: '9.5000', costPrice: '8.8300' },
      { name: '2500 Bonds', price: '23.5000', costPrice: '23.0000' },
      { name: '5000 Bonds', price: '47.0000', costPrice: '46.5000' },
      { name: '10000 Bonds', price: '95.0000', costPrice: '90.6000' },
    ],
  },
  {
    categorySlug: 'arena-breakout-infinite',
    slug: 'arena-breakout-infinite-subscription',
    name: 'Arena Breakout Infinite Subscription',
    fallbackEmoji: '👑',
    customEmojiId: CATALOG_EMOJI_IDS.crown,
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'player_id', label: 'Player ID', type: InputFieldType.TEXT, required: true, isSensitive: false, stepOrder: 1 },
    ],
    syncPackages: true,
    packages: [
      { name: 'Premium Battle Pass Activation Card', price: '14.6000', costPrice: '13.4300', isActive: false },
      { name: 'Advanced Battle Pass Activation Card', price: '4.9000', costPrice: '4.5100', isActive: false },
    ],
  },

  // Honor of Kings Variants
  {
    categorySlug: 'honor-of-kings',
    slug: 'honor-of-kings-uid',
    name: 'Honor of Kings (UID Token)',
    fallbackEmoji: '🏆',
    customEmojiId: CATALOG_EMOJI_IDS.honorOfKings,
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'player_id', label: 'Honor of Kings UID', type: InputFieldType.NUMBER, required: true, isSensitive: false, stepOrder: 1 },
    ],
    syncPackages: true,
    packages: [
      { name: '16 Tokens', price: '0.1800', costPrice: '0.1700' },
      { name: '240 Tokens', price: '2.5000', costPrice: '2.3300' },
      { name: '560 Tokens', price: '5.7000', costPrice: '5.3900' },
      { name: '800+30 Tokens', price: '8.2000', costPrice: '7.9100' },
      { name: '1200+45 Tokens', price: '12.0000', costPrice: '11.6100' },
      { name: '2400+108 Tokens', price: '24.2000', costPrice: '23.7200' },
      { name: '4000+180 Tokens', price: '40.0000', costPrice: '39.5200' },
      { name: '8000+360 Tokens', price: '83.5000', costPrice: '82.9100' },
    ],
  },
  {
    categorySlug: 'honor-of-kings',
    slug: 'honor-of-kings-subscription',
    name: 'Honor of Kings Subscription',
    fallbackEmoji: '👑',
    customEmojiId: CATALOG_EMOJI_IDS.crown,
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'player_id', label: 'Honor of Kings UID', type: InputFieldType.NUMBER, required: true, isSensitive: false, stepOrder: 1 },
    ],
    syncPackages: true,
    packages: [
      { name: 'Weekly Card', price: '0.9000', costPrice: '0.9800' },
      { name: 'Weekly Card Plus', price: '2.8000', costPrice: '2.9000' },
      { name: 'Double Token Lucky Bag', price: '0.3400', costPrice: '0.3300' },
      { name: 'Honor Point Value Pack', price: '0.3400', costPrice: '0.3300' },
      { name: 'Premium Purchase Rebate Pack', price: '1.2000', costPrice: '1.1500' },
      { name: 'Standard Purchase Rebate Pack', price: '0.3400', costPrice: '0.3300' },
    ],
  },

  // Telegram Items Variants
  {
    categorySlug: 'telegram-items',
    slug: 'telegram-stars-username',
    name: 'Telegram Stars',
    fallbackEmoji: '⭐',
    customEmojiId: CATALOG_EMOJI_IDS.telegramStar,
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'telegram_username', label: 'Telegram @Username', type: InputFieldType.TEXT, required: true, placeholder: '@username', isSensitive: false, stepOrder: 1 },
    ],
    syncPackages: true,
    packages: [
      { name: '100 Stars', price: '1.9000', costPrice: '1.8000' },
      { name: '250 Stars', price: '4.4000', costPrice: '4.3000' },
      { name: '500 Stars', price: '8.2000', costPrice: '8.0000' },
      { name: '750 Stars', price: '12.7000', costPrice: '12.5000' },
      { name: '1000 Stars', price: '16.2500', costPrice: '16.0000' },
      { name: '1500 Stars', price: '24.5000', costPrice: '24.0000' },
      { name: '2500 Stars', price: '41.0000', costPrice: '40.0000' },
      { name: '5000 Stars', price: '78.5000', costPrice: '78.0000' },
      { name: '10000 Stars', price: '155.0000', costPrice: '154.0000' },
      { name: '50000 Stars', price: '765.0000', costPrice: '760.0000' },
    ],
  },
  {
    categorySlug: 'telegram-items',
    slug: 'telegram-premium-username',
    name: 'Telegram Subscription',
    fallbackEmoji: '✈️',
    customEmojiId: CATALOG_EMOJI_IDS.telegramPremium,
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'telegram_username', label: 'Telegram @Username', type: InputFieldType.TEXT, required: true, placeholder: '@username', isSensitive: false, stepOrder: 1 },
    ],
    syncPackages: true,
    packages: [
      { name: 'Telegram Premium (3 Months)', price: '13.0000', costPrice: '12.5000' },
      { name: 'Telegram Premium (6 Months)', price: '17.0000', costPrice: '16.5000' },
      { name: 'Telegram Premium (12 Months)', price: '30.0000', costPrice: '29.5000' },
    ],
  },
  {
    categorySlug: 'telegram-items',
    slug: 'telegram-gifts',
    name: 'Telegram Gifts',
    fallbackEmoji: '🎁',
    customEmojiId: CATALOG_EMOJI_IDS.telegramGift,
    description: 'Coming Soon',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'telegram_username', label: 'Recipient Telegram @Username', type: InputFieldType.TEXT, required: true, placeholder: '@username', isSensitive: false, stepOrder: 1 },
    ],
    syncPackages: true,
    packages: [],
  },

  // 8 Ball Pool Variants
  {
    categorySlug: '8-ball-pool',
    slug: '8-ball-pool-uid',
    name: '8 Ball Pool Cash (UID)',
    fallbackEmoji: '💵',
    customEmojiId: CATALOG_EMOJI_IDS.cash,
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'unique_id', label: '8 Ball Pool Unique ID', type: InputFieldType.TEXT, required: true, isSensitive: false, stepOrder: 1 },
    ],
    syncPackages: true,
    packages: [
      { name: '20 Cash', price: '1.5000', costPrice: '1.3800' },
      { name: '50 Cash', price: '3.9000', costPrice: '1.9500' },
      { name: '110 Cash', price: '7.7000', costPrice: '7.0800' },
      { name: '250 Cash', price: '15.5000', costPrice: '14.2600' },
    ],
  },
  {
    categorySlug: '8-ball-pool',
    slug: '8-ball-pool-coins',
    name: '8 Ball Pool Coins',
    fallbackEmoji: '🪙',
    customEmojiId: CATALOG_EMOJI_IDS.coins,
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'unique_id', label: '8 Ball Pool Unique ID', type: InputFieldType.TEXT, required: true, isSensitive: false, stepOrder: 1 },
    ],
    syncPackages: true,
    packages: [
      { name: '20,000 Coins', price: '1.6000', costPrice: '1.4700' },
      { name: '52,000 Coins', price: '3.9000', costPrice: '3.5900' },
      { name: '112,000 Coins', price: '7.6000', costPrice: '6.9900' },
      { name: '256,000 Coins', price: '15.5000', costPrice: '14.2600' },
    ],
  },

  // Genshin Impact Variants (Coming Soon)
  {
    categorySlug: 'genshin-impact',
    slug: 'genshin-impact-uid',
    name: 'Genesis Crystals ( Global )',
    fallbackEmoji: '✨',
    customEmojiId: CATALOG_EMOJI_IDS.genshinPrimogem,
    description: 'Coming Soon',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: GENSHIN_SCHEMA,
    syncPackages: true,
    packages: [
      { name: '60 Genesis Crystals', price: '1.0000', costPrice: '0.9900' },
      { name: '300+30 Genesis Crystals', price: '4.9700', costPrice: '4.9500' },
      { name: '980+110 Genesis Crystals', price: '14.9500', costPrice: '14.9100' },
      { name: '1980+260 Genesis Crystals', price: '29.7500', costPrice: '29.6300' },
      { name: '3280+600 Genesis Crystals', price: '49.5000', costPrice: '49.2300' },
      { name: '6480+1600 Genesis Crystals', price: '99.0000', costPrice: '98.1500' },
      { name: 'Blessing of the Welkin Moon', price: '4.9700', costPrice: '4.9500' },
    ],
  },
];

export const WHITEOUT_SURVIVAL_PRODUCTS: SeedProductDef[] = [
  {
    categorySlug: 'whiteout-survival',
    slug: 'whiteout-survival-frost-stars',
    name: 'Whiteout Survival Frost Stars',
    fallbackEmoji: '❄️',
    customEmojiId: CATALOG_EMOJI_IDS.snow,
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'player_id', label: 'Whiteout Survival Player ID', type: InputFieldType.NUMBER, required: true, isSensitive: false, stepOrder: 1 },
    ],
    syncPackages: true,
    packages: [
      { name: '99 Frost Stars', price: '1.1000', costPrice: '1.0900' },
      { name: '299 Frost Stars', price: '3.1400', costPrice: '3.1300' },
      { name: '499 Frost Stars', price: '5.2000', costPrice: '5.1900' },
      { name: '999 Frost Stars', price: '10.3500', costPrice: '10.3300' },
      { name: '1999 Frost Stars', price: '20.7500', costPrice: '20.6200' },
      { name: '4999 Frost Stars', price: '51.6500', costPrice: '51.4300' },
      { name: '7499 Frost Stars', price: '77.5000', costPrice: '77.1700' },
      { name: '9999 Frost Stars', price: '103.5000', costPrice: '102.8800' },
    ],
  },
];
