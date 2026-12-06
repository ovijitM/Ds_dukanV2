import { FulfillmentMode, InputFieldType, InputSchemaFieldDto, ProductType } from '@dsdukan/shared';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { toDecimal128 } from '../../common/db/decimal128.util';
import { AuditActorMeta, AuditService } from '../audit/audit.service';
import { Category, CategoryDocument } from './schemas/category.schema';
import { Package, PackageDocument } from './schemas/package.schema';
import { ApiProviderConfigDoc, Product, ProductDocument } from './schemas/product.schema';

interface SeedCategoryDef {
  slug: string;
  parentSlug?: string;
  name: string;
  fallbackEmoji: string;
  sortOrder: number;
}

interface SeedPackageDef {
  name: string;
  price: string;
  costPrice: string;
  regionLabel?: string;
  apiPackageCode?: string;
  maxQuantity?: number;
}

interface SeedProductDef {
  categorySlug: string;
  slug: string;
  name: string;
  fallbackEmoji: string;
  productType: ProductType;
  fulfillmentMode: FulfillmentMode;
  apiProviderConfig?: ApiProviderConfigDoc;
  inputSchema?: InputSchemaFieldDto[];
  packages: SeedPackageDef[];
}

const LEGACY_CATEGORY_SLUGS = [
  'core-top-ups',
  'game-direct-logins',
  'game-keys-stock',
  'telegram-stars',
  'telegram-subscription-username',
] as const;

/** Old default seeded product names that should auto-rename to the current variant labels on re-seed. */
const LEGACY_PRODUCT_NAMES: Readonly<Record<string, readonly string[]>> = {
  'pubg-auto-top-up': ['PUBG Auto Top-up'],
  'pubg-cn-web': ['PUBG CN Web'],
  'pubg-card': ['PUBG Card'],
  'free-fire-bd': ['Free Fire BD', 'Free Fire BD (Auto UID)'],
  'mobile-legends-myanmar': ['Mobile Legends Myanmar'],
  'mobile-legends-global': ['Mobile Legends Global'],
  'delta-force-uid': ['Delta Force Coins (UID)'],
  'arena-breakout-uid': ['Arena Breakout Bonds (UID)'],
  'arena-breakout-infinite-uid': ['Arena Breakout Infinite Bonds (UID)'],
  'honor-of-kings-uid': ['Honor of Kings Tokens (UID)'],
  'telegram-stars-username': ['Telegram Stars (Username)'],
  'telegram-premium-username': ['Telegram Premium (Username)'],
  '8-ball-pool-uid': ['8 Ball Pool Cash & Coins (UID)'],
  'genshin-impact-uid': ['Genshin Impact Crystals (UID)'],
  'magic-chess-go-go-uid': ['Magic Chess: Go Go Diamonds (UID)'],
  'pubg-game-keys': ['PUBG'],
  'free-fire-mena': ['Free Fire MENA'],
  'free-fire-uc-bd': ['Free Fire UC BD'],
  'yalla-ludo-diamonds': ['Yalla Ludo Diamonds'],
  'yalla-ludo-gold': ['Yalla Ludo Gold'],
};

const FF_UID_SCHEMA: InputSchemaFieldDto[] = [
  {
    key: 'player_uid',
    label: 'Free Fire UID',
    type: InputFieldType.NUMBER,
    required: true,
    validationRegex: '^[0-9]{8,12}$',
    placeholder: 'e.g. 1928374650',
    isSensitive: false,
    stepOrder: 1,
  },
];

const MLBB_SCHEMA: InputSchemaFieldDto[] = [
  {
    key: 'user_id',
    label: 'User ID',
    type: InputFieldType.NUMBER,
    required: true,
    validationRegex: '^[0-9]{5,12}$',
    isSensitive: false,
    stepOrder: 1,
  },
  {
    key: 'zone_id',
    label: 'Zone ID',
    type: InputFieldType.NUMBER,
    required: true,
    validationRegex: '^[0-9]{4,6}$',
    isSensitive: false,
    stepOrder: 2,
  },
];

const MAGIC_CHESS_SCHEMA: InputSchemaFieldDto[] = [
  {
    key: 'user_id',
    label: 'User ID',
    type: InputFieldType.NUMBER,
    required: true,
    isSensitive: false,
    stepOrder: 1,
  },
  {
    key: 'zone_id',
    label: 'Zone ID',
    type: InputFieldType.NUMBER,
    required: true,
    isSensitive: false,
    stepOrder: 2,
  },
];

const GENSHIN_SCHEMA: InputSchemaFieldDto[] = [
  {
    key: 'uid',
    label: 'Genshin UID',
    type: InputFieldType.NUMBER,
    required: true,
    isSensitive: false,
    stepOrder: 1,
  },
  {
    key: 'server',
    label: 'Server (Asia/EU/NA)',
    type: InputFieldType.TEXT,
    required: true,
    placeholder: 'Asia',
    isSensitive: false,
    stepOrder: 2,
  },
];

const CATEGORIES: SeedCategoryDef[] = [
  // Step 1: Discover Products (Root Categories)
  { slug: 'game-top-up', name: 'Game Top-Up', fallbackEmoji: '🎮', sortOrder: 1 },
  { slug: 'voucher-products', name: 'Voucher Products', fallbackEmoji: '🎟', sortOrder: 2 },
  { slug: 'gift-cards', name: 'Gift Cards', fallbackEmoji: '🎁', sortOrder: 3 },
  { slug: 'loaded-accounts', name: 'Loaded Accounts', fallbackEmoji: '👤', sortOrder: 4 },
  { slug: 'supercell-login-top-up', name: 'Supercell Login Top-Up', fallbackEmoji: '👑', sortOrder: 5 },
  { slug: 'login-game-top-up', name: 'Login Game Top-Up', fallbackEmoji: '🔐', sortOrder: 6 },

  // Step 2: Game Top-Up Sub-Categories (each holds Variants -> Packages)
  { slug: 'pubg-mobile-top-up', parentSlug: 'game-top-up', name: 'PUBG Mobile Top-Up', fallbackEmoji: '🔫', sortOrder: 1 },
  { slug: 'free-fire-top-up', parentSlug: 'game-top-up', name: 'Free Fire Top-Up', fallbackEmoji: '🔥', sortOrder: 2 },
  { slug: 'mobile-legends', parentSlug: 'game-top-up', name: 'Mobile Legends', fallbackEmoji: '⚔️', sortOrder: 3 },
  { slug: 'delta-force', parentSlug: 'game-top-up', name: 'Delta Force', fallbackEmoji: '🔺', sortOrder: 4 },
  { slug: 'arena-breakout', parentSlug: 'game-top-up', name: 'Arena Breakout', fallbackEmoji: '🎯', sortOrder: 5 },
  { slug: 'arena-breakout-infinite', parentSlug: 'game-top-up', name: 'Arena Breakout Infinite', fallbackEmoji: '♾️', sortOrder: 6 },
  { slug: 'honor-of-kings', parentSlug: 'game-top-up', name: 'Honor of Kings', fallbackEmoji: '🏆', sortOrder: 7 },
  { slug: 'telegram-items', parentSlug: 'game-top-up', name: 'Telegram Items', fallbackEmoji: '✈️', sortOrder: 8 },
  { slug: '8-ball-pool', parentSlug: 'game-top-up', name: '8 Ball Pool', fallbackEmoji: '🎱', sortOrder: 9 },
  { slug: 'genshin-impact', parentSlug: 'game-top-up', name: 'Genshin Impact', fallbackEmoji: '✨', sortOrder: 10 },
  { slug: 'magic-chess-go-go', parentSlug: 'game-top-up', name: 'Magic Chess: Go Go', fallbackEmoji: '♟️', sortOrder: 11 },
  { slug: 'whiteout-survival', parentSlug: 'game-top-up', name: 'Whiteout Survival', fallbackEmoji: '❄️', sortOrder: 12 },
];

const PRODUCTS: SeedProductDef[] = [
  // PUBG Mobile Top-Up Variants
  {
    categorySlug: 'pubg-mobile-top-up',
    slug: 'pubg-auto-top-up',
    name: 'PUBG UC (Auto)',
    fallbackEmoji: '⚡',
    productType: ProductType.API_TOPUP,
    fulfillmentMode: FulfillmentMode.AUTO_API,
    apiProviderConfig: {
      providerKey: 'pubg_mock',
      externalProductId: 'pubg_global_uc',
      region: 'Global',
      supportsNicknameCheck: true,
    },
    inputSchema: [
      {
        key: 'player_id',
        label: 'Player ID',
        type: InputFieldType.NUMBER,
        required: true,
        validationRegex: '^[0-9]{7,12}$',
        placeholder: 'e.g. 5123456789',
        isSensitive: false,
        stepOrder: 1,
      },
    ],
    packages: [
      { name: '60 UC', price: '0.9500', costPrice: '0.8800', apiPackageCode: 'PUBG_60' },
      { name: '325 UC', price: '4.7500', costPrice: '4.4500', apiPackageCode: 'PUBG_325' },
    ],
  },
  {
    categorySlug: 'pubg-mobile-top-up',
    slug: 'pubg-cn-web',
    name: 'PUBG CN Web / Razer',
    fallbackEmoji: '🐉',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      {
        key: 'player_id',
        label: 'Player ID / QQ / WeChat',
        type: InputFieldType.TEXT,
        required: true,
        isSensitive: false,
        stepOrder: 1,
      },
    ],
    packages: [{ name: '60 UC (CN Web / Razer)', price: '1.1000', costPrice: '0.9500' }],
  },
  {
    categorySlug: 'pubg-mobile-top-up',
    slug: 'pubg-card',
    name: 'PUBG Via Card',
    fallbackEmoji: '💳',
    productType: ProductType.DIGITAL_STOCK,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '60 UC Redeem Code', price: '0.9900', costPrice: '0.9000', maxQuantity: 10 }],
  },
  {
    categorySlug: 'pubg-mobile-top-up',
    slug: 'pubg-subscription',
    name: 'PUBG Subscription',
    fallbackEmoji: '👑',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      {
        key: 'player_id',
        label: 'Player ID',
        type: InputFieldType.NUMBER,
        required: true,
        validationRegex: '^[0-9]{7,12}$',
        isSensitive: false,
        stepOrder: 1,
      },
      {
        key: 'login_credentials',
        label: 'Login Email / Password',
        type: InputFieldType.PASSWORD,
        required: true,
        isSensitive: true,
        stepOrder: 2,
      },
    ],
    packages: [{ name: 'Prime Plus (1 Month)', price: '9.9000', costPrice: '8.9000' }],
  },
  {
    categorySlug: 'pubg-mobile-top-up',
    slug: 'pubg-wow-token',
    name: 'PUBG WOW Token',
    fallbackEmoji: '🎁',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      {
        key: 'player_id',
        label: 'Player ID',
        type: InputFieldType.NUMBER,
        required: true,
        validationRegex: '^[0-9]{7,12}$',
        placeholder: 'e.g. 5123456789',
        isSensitive: false,
        stepOrder: 1,
      },
    ],
    packages: [
      { name: 'WOW Token 1x', price: '1.2000', costPrice: '1.0500' },
      { name: 'WOW Token 5x', price: '5.6000', costPrice: '5.0000' },
    ],
  },

  // Free Fire Top-Up Variants
  {
    categorySlug: 'free-fire-top-up',
    slug: 'free-fire-bd',
    name: 'Free Fire BD (Auto)',
    fallbackEmoji: '🇧🇩',
    productType: ProductType.API_TOPUP,
    fulfillmentMode: FulfillmentMode.AUTO_API,
    apiProviderConfig: {
      providerKey: 'freefire_bd_mock',
      externalProductId: 'ff_bd_diamonds',
      region: 'BD',
      supportsNicknameCheck: true,
    },
    inputSchema: FF_UID_SCHEMA,
    packages: [
      { name: '115 Diamonds (BD)', price: '0.8500', costPrice: '0.7800', regionLabel: 'BD', apiPackageCode: 'FF_BD_115' },
      { name: '610 Diamonds (BD)', price: '4.3000', costPrice: '3.9500', regionLabel: 'BD', apiPackageCode: 'FF_BD_610' },
    ],
  },
  {
    categorySlug: 'free-fire-top-up',
    slug: 'free-fire-europe',
    name: 'Free Fire Europe',
    fallbackEmoji: '🇪🇺',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: FF_UID_SCHEMA,
    packages: [
      { name: '100+10 Diamonds (EU)', price: '1.0500', costPrice: '0.9500', regionLabel: 'EU' },
      { name: '530+53 Diamonds (EU)', price: '4.9500', costPrice: '4.5500', regionLabel: 'EU' },
    ],
  },
  {
    categorySlug: 'free-fire-top-up',
    slug: 'free-fire-brazil',
    name: 'Free Fire Brazil',
    fallbackEmoji: '🇧🇷',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: FF_UID_SCHEMA,
    packages: [
      { name: '100+10 Diamonds (BR)', price: '1.0000', costPrice: '0.9000', regionLabel: 'BR' },
      { name: '520+52 Diamonds (BR)', price: '4.8000', costPrice: '4.4000', regionLabel: 'BR' },
    ],
  },
  {
    categorySlug: 'free-fire-top-up',
    slug: 'free-fire-indonesia',
    name: 'Free Fire Indonesia',
    fallbackEmoji: '🇮🇩',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: FF_UID_SCHEMA,
    packages: [
      { name: '140 Diamonds (ID)', price: '1.1500', costPrice: '1.0500', regionLabel: 'ID' },
      { name: '720 Diamonds (ID)', price: '5.7500', costPrice: '5.3000', regionLabel: 'ID' },
    ],
  },
  {
    categorySlug: 'free-fire-top-up',
    slug: 'free-fire-sg',
    name: 'Free Fire SG',
    fallbackEmoji: '🇸🇬',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: FF_UID_SCHEMA,
    packages: [
      { name: '100+10 Diamonds (SG)', price: '1.0500', costPrice: '0.9500', regionLabel: 'SG' },
      { name: '530+53 Diamonds (SG)', price: '4.9500', costPrice: '4.5500', regionLabel: 'SG' },
    ],
  },

  // Mobile Legends Variants
  {
    categorySlug: 'mobile-legends',
    slug: 'mobile-legends-myanmar',
    name: 'Mobile Legends (Myanmar)',
    fallbackEmoji: '🇲🇲',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: MLBB_SCHEMA,
    packages: [{ name: '86 Diamonds (MM)', price: '1.3500', costPrice: '1.2200', regionLabel: 'MM' }],
  },
  {
    categorySlug: 'mobile-legends',
    slug: 'mobile-legends-singapore',
    name: 'Mobile Legends (Singapore)',
    fallbackEmoji: '🇸🇬',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: MLBB_SCHEMA,
    packages: [{ name: '86 Diamonds (SG)', price: '1.5000', costPrice: '1.3600', regionLabel: 'SG' }],
  },
  {
    categorySlug: 'mobile-legends',
    slug: 'mobile-legends-global',
    name: 'Mobile Legends (Global)',
    fallbackEmoji: '🌐',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: MLBB_SCHEMA,
    packages: [{ name: '172 Diamonds (Global)', price: '2.9500', costPrice: '2.7000', regionLabel: 'Global' }],
  },
  {
    categorySlug: 'mobile-legends',
    slug: 'mobile-legends-united-states',
    name: 'Mobile Legends (United States)',
    fallbackEmoji: '🇺🇸',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: MLBB_SCHEMA,
    packages: [{ name: '86 Diamonds (US)', price: '1.6000', costPrice: '1.4500', regionLabel: 'US' }],
  },
  {
    categorySlug: 'mobile-legends',
    slug: 'mobile-legends-russia',
    name: 'Mobile Legends (Russia)',
    fallbackEmoji: '🇷🇺',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: MLBB_SCHEMA,
    packages: [{ name: '86 Diamonds (RU)', price: '1.4500', costPrice: '1.3200', regionLabel: 'RU' }],
  },
  {
    categorySlug: 'mobile-legends',
    slug: 'mobile-legends-philippines',
    name: 'Mobile Legends (Philippines)',
    fallbackEmoji: '🇵🇭',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: MLBB_SCHEMA,
    packages: [{ name: '86 Diamonds (PH)', price: '1.4000', costPrice: '1.2800', regionLabel: 'PH' }],
  },
  {
    categorySlug: 'mobile-legends',
    slug: 'mobile-legends-malaysia',
    name: 'Mobile Legends (Malaysia)',
    fallbackEmoji: '🇲🇾',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: MLBB_SCHEMA,
    packages: [{ name: '86 Diamonds (MY)', price: '1.4200', costPrice: '1.3000', regionLabel: 'MY' }],
  },
  {
    categorySlug: 'mobile-legends',
    slug: 'mobile-legends-indonesia',
    name: 'Mobile Legends (Indonesia)',
    fallbackEmoji: '🇮🇩',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: MLBB_SCHEMA,
    packages: [{ name: '86 Diamonds (ID)', price: '1.3800', costPrice: '1.2500', regionLabel: 'ID' }],
  },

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

  // Magic Chess: Go Go Variants
  {
    categorySlug: 'magic-chess-go-go',
    slug: 'magic-chess-go-go-uid',
    name: 'Magic Chess: Go Go',
    fallbackEmoji: '♟️',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: MAGIC_CHESS_SCHEMA,
    packages: [
      { name: '86 Diamonds', price: '1.4000', costPrice: '1.2500' },
      { name: '172 Diamonds', price: '2.7500', costPrice: '2.5000' },
    ],
  },
  {
    categorySlug: 'magic-chess-go-go',
    slug: 'magic-chess-go-go-malaysia',
    name: 'Magic Chess: Go Go (Malaysia)',
    fallbackEmoji: '🇲🇾',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: MAGIC_CHESS_SCHEMA,
    packages: [{ name: '86 Diamonds (MY)', price: '1.4200', costPrice: '1.2800', regionLabel: 'MY' }],
  },
  {
    categorySlug: 'magic-chess-go-go',
    slug: 'magic-chess-go-go-russia',
    name: 'Magic Chess: Go Go (Russia)',
    fallbackEmoji: '🇷🇺',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: MAGIC_CHESS_SCHEMA,
    packages: [{ name: '86 Diamonds (RU)', price: '1.4500', costPrice: '1.3000', regionLabel: 'RU' }],
  },
  {
    categorySlug: 'magic-chess-go-go',
    slug: 'magic-chess-go-go-indonesia',
    name: 'Magic Chess: Go Go (Indonesia)',
    fallbackEmoji: '🇮🇩',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: MAGIC_CHESS_SCHEMA,
    packages: [{ name: '86 Diamonds (ID)', price: '1.3800', costPrice: '1.2400', regionLabel: 'ID' }],
  },
  {
    categorySlug: 'magic-chess-go-go',
    slug: 'magic-chess-go-go-philippines',
    name: 'Magic Chess: Go Go (Philippines)',
    fallbackEmoji: '🇵🇭',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: MAGIC_CHESS_SCHEMA,
    packages: [{ name: '86 Diamonds (PH)', price: '1.4000', costPrice: '1.2600', regionLabel: 'PH' }],
  },
  {
    categorySlug: 'magic-chess-go-go',
    slug: 'magic-chess-go-go-myanmar',
    name: 'Magic Chess: Go Go (Myanmar)',
    fallbackEmoji: '🇲🇲',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: MAGIC_CHESS_SCHEMA,
    packages: [{ name: '86 Diamonds (MM)', price: '1.3500', costPrice: '1.2200', regionLabel: 'MM' }],
  },
  {
    categorySlug: 'magic-chess-go-go',
    slug: 'magic-chess-go-go-cambodia',
    name: 'Magic Chess: Go Go (Cambodia)',
    fallbackEmoji: '🇰🇭',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: MAGIC_CHESS_SCHEMA,
    packages: [{ name: '86 Diamonds (KH)', price: '1.4200', costPrice: '1.2800', regionLabel: 'KH' }],
  },
  {
    categorySlug: 'magic-chess-go-go',
    slug: 'magic-chess-go-go-singapore',
    name: 'Magic Chess: Go Go (Singapore)',
    fallbackEmoji: '🇸🇬',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: MAGIC_CHESS_SCHEMA,
    packages: [{ name: '86 Diamonds (SG)', price: '1.5000', costPrice: '1.3600', regionLabel: 'SG' }],
  },

  // Whiteout Survival Variants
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

  // Supercell Login Top-Up
  {
    categorySlug: 'supercell-login-top-up',
    slug: 'clash-of-clans',
    name: 'Clash of Clans',
    fallbackEmoji: '🛡️',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'supercell_email', label: 'Supercell ID Email', type: InputFieldType.EMAIL, required: true, isSensitive: true, stepOrder: 1 },
    ],
    packages: [{ name: 'Gold Pass', price: '6.8000', costPrice: '6.1000' }],
  },
  {
    categorySlug: 'supercell-login-top-up',
    slug: 'clash-royale',
    name: 'Clash Royale',
    fallbackEmoji: '🏰',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'supercell_email', label: 'Supercell ID Email', type: InputFieldType.EMAIL, required: true, isSensitive: true, stepOrder: 1 },
    ],
    packages: [{ name: 'Pass Royale Diamond', price: '11.8000', costPrice: '10.9000' }],
  },
  {
    categorySlug: 'supercell-login-top-up',
    slug: 'brawl-stars',
    name: 'Brawl Stars',
    fallbackEmoji: '⭐',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'supercell_email', label: 'Supercell ID Email', type: InputFieldType.EMAIL, required: true, isSensitive: true, stepOrder: 1 },
    ],
    packages: [{ name: 'Brawl Pass Plus', price: '9.8000', costPrice: '8.9000' }],
  },

  // Login Game Top-Up
  {
    categorySlug: 'login-game-top-up',
    slug: 'call-of-duty-mobile',
    name: 'Call of Duty Mobile',
    fallbackEmoji: '🎖️',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'activision_email', label: 'Activision Email', type: InputFieldType.EMAIL, required: true, isSensitive: true, stepOrder: 1 },
      { key: 'activision_password', label: 'Activision Password', type: InputFieldType.PASSWORD, required: true, isSensitive: true, stepOrder: 2 },
    ],
    packages: [{ name: '880 CP', price: '9.5000', costPrice: '8.7000' }],
  },
  {
    categorySlug: 'login-game-top-up',
    slug: 'yalla-ludo-mail-login',
    name: 'Yalla Ludo Mail Login',
    fallbackEmoji: '🎲',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'email', label: 'Yalla Email', type: InputFieldType.EMAIL, required: true, isSensitive: true, stepOrder: 1 },
      { key: 'password', label: 'Yalla Password', type: InputFieldType.PASSWORD, required: true, isSensitive: true, stepOrder: 2 },
    ],
    packages: [{ name: '5,150 Diamonds (Login)', price: '9.8000', costPrice: '9.1000' }],
  },
  {
    categorySlug: 'login-game-top-up',
    slug: 'yalla-ludo-yalla-chat',
    name: 'Yalla Ludo Yalla Chat',
    fallbackEmoji: '💬',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'yalla_id', label: 'Yalla ID', type: InputFieldType.NUMBER, required: true, validationRegex: '^[0-9]{5,12}$', isSensitive: false, stepOrder: 1 },
    ],
    packages: [{ name: '2,230 Diamonds (ID)', price: '4.9500', costPrice: '4.6000' }],
  },

  // Voucher Products
  {
    categorySlug: 'voucher-products',
    slug: 'pubg-game-keys',
    name: 'PUBG Voucher Keys',
    fallbackEmoji: '🗝️',
    productType: ProductType.DIGITAL_STOCK,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: 'PUBG 660 UC Code', price: '9.7500', costPrice: '9.0000', maxQuantity: 10 }],
  },
  {
    categorySlug: 'voucher-products',
    slug: 'free-fire-mena',
    name: 'Free Fire MENA Voucher',
    fallbackEmoji: '🌍',
    productType: ProductType.DIGITAL_STOCK,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '100+10 Diamonds (MENA)', price: '1.0500', costPrice: '0.9600', regionLabel: 'MENA', maxQuantity: 10 }],
  },
  {
    categorySlug: 'voucher-products',
    slug: 'free-fire-uc-bd',
    name: 'Free Fire UC BD Voucher',
    fallbackEmoji: '🇧🇩',
    productType: ProductType.DIGITAL_STOCK,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: 'UniPin Voucher BD (100 UC)', price: '0.9200', costPrice: '0.8400', regionLabel: 'BD', maxQuantity: 10 }],
  },
  {
    categorySlug: 'voucher-products',
    slug: 'yalla-ludo-diamonds',
    name: 'Yalla Ludo Diamonds Voucher',
    fallbackEmoji: '💠',
    productType: ProductType.DIGITAL_STOCK,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '830 Diamonds Code', price: '1.9800', costPrice: '1.8500', maxQuantity: 10 }],
  },
  {
    categorySlug: 'voucher-products',
    slug: 'yalla-ludo-gold',
    name: 'Yalla Ludo Gold Voucher',
    fallbackEmoji: '🪙',
    productType: ProductType.DIGITAL_STOCK,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '68,500 Gold Code', price: '1.9500', costPrice: '1.8000', maxQuantity: 10 }],
  },

  // Gift Cards
  {
    categorySlug: 'gift-cards',
    slug: 'apple-gift-card',
    name: 'Apple Gift Card',
    fallbackEmoji: '🍎',
    productType: ProductType.GIFT_CARD,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '$10 Apple US', price: '10.1000', costPrice: '9.6500', regionLabel: 'US', maxQuantity: 10 }],
  },
  {
    categorySlug: 'gift-cards',
    slug: 'xbox-gift-card',
    name: 'Xbox Gift Card',
    fallbackEmoji: '🟩',
    productType: ProductType.GIFT_CARD,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '$10 Xbox US', price: '9.8500', costPrice: '9.3500', regionLabel: 'US', maxQuantity: 10 }],
  },
  {
    categorySlug: 'gift-cards',
    slug: 'psn-gift-card',
    name: 'PSN Gift Card',
    fallbackEmoji: '🎮',
    productType: ProductType.GIFT_CARD,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '$10 PSN US', price: '9.9000', costPrice: '9.4000', regionLabel: 'US', maxQuantity: 10 }],
  },
  {
    categorySlug: 'gift-cards',
    slug: 'roblox-gift-card',
    name: 'Roblox Gift Card',
    fallbackEmoji: '🧱',
    productType: ProductType.GIFT_CARD,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '$10 Roblox US', price: '9.8000', costPrice: '9.3000', regionLabel: 'US', maxQuantity: 10 }],
  },
  {
    categorySlug: 'gift-cards',
    slug: 'xbox-live-gift-card',
    name: 'Xbox Live Gift Card',
    fallbackEmoji: '🟢',
    productType: ProductType.GIFT_CARD,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: 'Xbox Live Gold 1 Month', price: '9.5000', costPrice: '8.9000', regionLabel: 'US', maxQuantity: 10 }],
  },
  {
    categorySlug: 'gift-cards',
    slug: 'steam-gift-card',
    name: 'Steam Gift Card',
    fallbackEmoji: '🚂',
    productType: ProductType.GIFT_CARD,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '$10 Steam US', price: '10.2000', costPrice: '9.7000', regionLabel: 'US', maxQuantity: 10 }],
  },
  {
    categorySlug: 'gift-cards',
    slug: 'razer-gold-gift-card',
    name: 'Razer Gold Gift Card',
    fallbackEmoji: '🐍',
    productType: ProductType.GIFT_CARD,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '$10 Razer Gold Global', price: '10.1500', costPrice: '9.7500', regionLabel: 'Global', maxQuantity: 10 }],
  },

  // Loaded Accounts
  {
    categorySlug: 'loaded-accounts',
    slug: 'itunes-loaded-account',
    name: 'iTunes Loaded Account',
    fallbackEmoji: '🎵',
    productType: ProductType.LOADED_ACCOUNT,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [
      { name: 'iTunes Loaded (US)', price: '10.5000', costPrice: '9.8000', regionLabel: 'US', maxQuantity: 5 },
      { name: 'iTunes Loaded (AUD)', price: '7.5000', costPrice: '6.9000', regionLabel: 'AUD', maxQuantity: 5 },
      { name: 'iTunes Loaded (SAR)', price: '11.2000', costPrice: '10.4000', regionLabel: 'SAR', maxQuantity: 5 },
    ],
  },
  {
    categorySlug: 'loaded-accounts',
    slug: 'xbox-loaded-account',
    name: 'Xbox Loaded Account',
    fallbackEmoji: '🟩',
    productType: ProductType.LOADED_ACCOUNT,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [
      { name: 'Xbox Loaded (USA)', price: '10.4000', costPrice: '9.7000', regionLabel: 'USA', maxQuantity: 5 },
      { name: 'Xbox Loaded (EUR)', price: '11.1000', costPrice: '10.3000', regionLabel: 'EUR', maxQuantity: 5 },
      { name: 'Xbox Loaded (CAD)', price: '8.2000', costPrice: '7.6000', regionLabel: 'CAD', maxQuantity: 5 },
    ],
  },
  {
    categorySlug: 'loaded-accounts',
    slug: 'psn-loaded-account',
    name: 'PSN Loaded Account',
    fallbackEmoji: '🎮',
    productType: ProductType.LOADED_ACCOUNT,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [
      { name: 'PSN Loaded (USA)', price: '10.5000', costPrice: '9.8000', regionLabel: 'USA', maxQuantity: 5 },
      { name: 'PSN Loaded (Italy)', price: '11.4000', costPrice: '10.6000', regionLabel: 'Italy', maxQuantity: 5 },
      { name: 'PSN Loaded (UK)', price: '13.2000', costPrice: '12.3000', regionLabel: 'UK', maxQuantity: 5 },
    ],
  },
  {
    categorySlug: 'loaded-accounts',
    slug: 'roblox-loaded-account',
    name: 'Roblox Loaded Account',
    fallbackEmoji: '🧱',
    productType: ProductType.LOADED_ACCOUNT,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: 'Roblox Loaded (US)', price: '10.3000', costPrice: '9.6000', regionLabel: 'US', maxQuantity: 5 }],
  },
  {
    categorySlug: 'loaded-accounts',
    slug: 'razer-loaded-account',
    name: 'Razer Loaded Account',
    fallbackEmoji: '🐍',
    productType: ProductType.LOADED_ACCOUNT,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [
      { name: 'Razer Loaded (US)', price: '10.4000', costPrice: '9.7500', regionLabel: 'US', maxQuantity: 5 },
      { name: 'Razer Loaded (Global)', price: '10.5000', costPrice: '9.8500', regionLabel: 'Global', maxQuantity: 5 },
      { name: 'Razer Loaded (CN)', price: '10.8000', costPrice: '10.1000', regionLabel: 'CN', maxQuantity: 5 },
    ],
  },
];

@Injectable()
export class CatalogSeedService {
  constructor(
    @InjectModel(Category.name) private readonly categoryModel: Model<CategoryDocument>,
    @InjectModel(Product.name) private readonly productModel: Model<ProductDocument>,
    @InjectModel(Package.name) private readonly packageModel: Model<PackageDocument>,
    private readonly auditService: AuditService,
  ) {}

  /** Idempotently seeds the 4-step gaming taxonomy (Discover -> Game -> Variant -> Packages) and migrates legacy categories cleanly. */
  async seedDefaultTaxonomy(actor?: AuditActorMeta): Promise<{
    categories: number;
    products: number;
    packages: number;
  }> {
    const legacyCategories = await this.categoryModel
      .find({ slug: { $in: [...LEGACY_CATEGORY_SLUGS] } })
      .select({ _id: 1, slug: 1 })
      .lean()
      .exec();
    const legacyCategoryIds = new Set(legacyCategories.map((c) => c._id.toString()));

    const categoryIdBySlug = new Map<string, Types.ObjectId>();

    for (const cat of CATEGORIES) {
      const parentId = cat.parentSlug ? (categoryIdBySlug.get(cat.parentSlug) ?? null) : null;
      const doc = await this.categoryModel
        .findOneAndUpdate(
          { slug: cat.slug },
          {
            $setOnInsert: {
              parentId,
              name: cat.name,
              slug: cat.slug,
              customEmojiId: null,
              fallbackEmoji: cat.fallbackEmoji,
              sortOrder: cat.sortOrder,
              isActive: true,
            },
          },
          { upsert: true, new: true },
        )
        .exec();

      const patch: Record<string, unknown> = {};
      if (doc.customEmojiId) {
        patch.customEmojiId = null;
      }
      if (parentId && !doc.parentId) {
        patch.parentId = parentId;
      }
      if (Object.keys(patch).length > 0) {
        await this.categoryModel.updateOne({ _id: doc._id }, { $set: patch }).exec();
      }
      categoryIdBySlug.set(cat.slug, doc._id);
    }

    let pkgTotal = 0;
    for (let i = 0; i < PRODUCTS.length; i += 1) {
      const prod = PRODUCTS[i];
      const categoryId = categoryIdBySlug.get(prod.categorySlug)!;
      const prodDoc = await this.productModel
        .findOneAndUpdate(
          { slug: prod.slug },
          {
            $setOnInsert: {
              categoryId,
              name: prod.name,
              slug: prod.slug,
              customEmojiId: null,
              fallbackEmoji: prod.fallbackEmoji,
              description: '',
              productType: prod.productType,
              fulfillmentMode: prod.fulfillmentMode,
              apiProviderConfig: prod.apiProviderConfig ?? null,
              inputSchema: prod.inputSchema ?? [],
              referralCommissionEnabled: true,
              autoRefundOnApiReject: true,
              isActive: true,
              sortOrder: i + 1,
            },
          },
          { upsert: true, new: true },
        )
        .exec();

      const prodPatch: Record<string, unknown> = {};
      if (prodDoc.customEmojiId) {
        prodPatch.customEmojiId = null;
      }
      // Migrate existing seeded products off retired categories into their updated 4-step sub-category
      if (prodDoc.categoryId && legacyCategoryIds.has(prodDoc.categoryId.toString())) {
        prodPatch.categoryId = categoryId;
      }
      // Upgrade untouched legacy default names to the updated variant names
      const legacyNames = LEGACY_PRODUCT_NAMES[prod.slug];
      if (legacyNames && legacyNames.includes(prodDoc.name)) {
        prodPatch.name = prod.name;
      }
      if (Object.keys(prodPatch).length > 0) {
        await this.productModel.updateOne({ _id: prodDoc._id }, { $set: prodPatch }).exec();
      }

      for (let j = 0; j < prod.packages.length; j += 1) {
        const pkg = prod.packages[j];
        const pkgDoc = await this.packageModel
          .findOneAndUpdate(
            { productId: prodDoc._id, name: pkg.name },
            {
              $setOnInsert: {
                productId: prodDoc._id,
                name: pkg.name,
                customEmojiId: null,
                fallbackEmoji: prod.fallbackEmoji,
                price: toDecimal128(pkg.price),
                costPrice: toDecimal128(pkg.costPrice),
                apiPackageCode: pkg.apiPackageCode ?? null,
                regionLabel: pkg.regionLabel ?? null,
                stockCountCached: 0,
                minQuantity: 1,
                maxQuantity:
                  prod.fulfillmentMode === FulfillmentMode.AUTO_STOCK
                    ? (pkg.maxQuantity ?? 10)
                    : 1,
                isActive: true,
                sortOrder: j + 1,
              },
            },
            { upsert: true, new: true },
          )
          .exec();

        if (pkgDoc.customEmojiId) {
          await this.packageModel
            .updateOne({ _id: pkgDoc._id }, { $set: { customEmojiId: null } })
            .exec();
        }
        pkgTotal += 1;
      }
    }

    // Safely hide retired Free Fire placeholder variant if untouched
    await this.productModel
      .updateOne(
        { slug: 'free-fire-global-uid', name: 'Free Fire Global UID' },
        { $set: { isActive: false } },
      )
      .exec();

    // Remove retired categories only if no products or subcategories remain under them
    for (const legacyCat of legacyCategories) {
      const [prodCount, childCount] = await Promise.all([
        this.productModel.countDocuments({ categoryId: legacyCat._id }).exec(),
        this.categoryModel.countDocuments({ parentId: legacyCat._id }).exec(),
      ]);
      if (prodCount === 0 && childCount === 0) {
        await this.categoryModel.deleteOne({ _id: legacyCat._id }).exec();
      }
    }

    const summary = {
      categories: CATEGORIES.length,
      products: PRODUCTS.length,
      packages: pkgTotal,
    };

    if (actor) {
      await this.auditService.record({
        ...actor,
        action: 'CATALOG_SEEDED',
        module: 'catalog',
        targetId: 'default-taxonomy',
        afterSnapshot: summary,
      });
    }

    return summary;
  }
}
