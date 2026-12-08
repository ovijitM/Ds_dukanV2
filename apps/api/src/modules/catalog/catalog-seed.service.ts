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
  description?: string;
  productType: ProductType;
  fulfillmentMode: FulfillmentMode;
  apiProviderConfig?: ApiProviderConfigDoc;
  inputSchema?: InputSchemaFieldDto[];
  syncPackages?: boolean;
  packages: SeedPackageDef[];
}

const LEGACY_CATEGORY_SLUGS = [
  'core-top-ups',
  'game-direct-logins',
  'game-keys-stock',
  'telegram-stars',
  'telegram-subscription-username',
] as const;

/** Old default seeded category names that should auto-rename on re-seed. */
const LEGACY_CATEGORY_NAMES: Readonly<Record<string, readonly string[]>> = {
  'login-game-top-up': ['Login Game Top-Up'],
};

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
  'pubg-game-keys': ['PUBG', 'PUBG Voucher Keys'],
  'free-fire-mena': ['Free Fire MENA', 'Free Fire MENA Voucher'],
  'free-fire-uc-bd': ['Free Fire UC BD', 'Free Fire UC BD Voucher'],
  'yalla-ludo-diamonds': ['Yalla Ludo Diamonds', 'Yalla Ludo Diamonds Voucher'],
  'yalla-ludo-gold': ['Yalla Ludo Gold'],
  'apple-gift-card': ['Apple Gift Card'],
  'xbox-gift-card': ['Xbox Gift Card'],
  'roblox-gift-card': ['Roblox Gift Card'],
  'psn-gift-card': ['PSN Gift Card'],
  'razer-gold-gift-card': ['Razer Gold Gift Card'],
  'itunes-loaded-account': ['iTunes Loaded Account'],
  'xbox-loaded-account': ['Xbox Loaded Account'],
  'psn-loaded-account': ['PSN Loaded Account'],
  'yalla-ludo-mail-login': ['Yalla Ludo Mail Login'],
  'call-of-duty-mobile': ['Call of Duty Mobile'],
};

/** Retired default seeded placeholders to safely hide (isActive: false) if untouched. */
const RETIRED_DEFAULT_PRODUCTS: ReadonlyArray<{ slug: string; name: string }> = [
  { slug: 'free-fire-global-uid', name: 'Free Fire Global UID' },
  { slug: 'xbox-live-gift-card', name: 'Xbox Live Gift Card' },
  { slug: 'steam-gift-card', name: 'Steam Gift Card' },
  { slug: 'roblox-loaded-account', name: 'Roblox Loaded Account' },
  { slug: 'razer-loaded-account', name: 'Razer Loaded Account' },
  { slug: 'yalla-ludo-yalla-chat', name: 'Yalla Ludo Yalla Chat' },
];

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

const SUPERCELL_LOGIN_SCHEMA: InputSchemaFieldDto[] = [
  {
    key: 'supercell_email',
    label: 'Supercell ID Email',
    type: InputFieldType.EMAIL,
    required: true,
    isSensitive: true,
    stepOrder: 1,
  },
];

const PUBG_QR_LOGIN_SCHEMA: InputSchemaFieldDto[] = [
  {
    key: 'player_id',
    label: 'PUBG Player ID',
    type: InputFieldType.NUMBER,
    required: true,
    validationRegex: '^[0-9]{7,12}$',
    placeholder: 'e.g. 5123456789',
    isSensitive: false,
    stepOrder: 1,
  },
];

const LOGIN_CREDENTIALS_SCHEMA: InputSchemaFieldDto[] = [
  {
    key: 'login_email',
    label: 'Login Email / Username',
    type: InputFieldType.TEXT,
    required: true,
    isSensitive: true,
    stepOrder: 1,
  },
  {
    key: 'login_password',
    label: 'Login Password',
    type: InputFieldType.PASSWORD,
    required: true,
    isSensitive: true,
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
  { slug: 'login-game-top-up', name: 'Login Top-Up', fallbackEmoji: '🔐', sortOrder: 6 },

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

  // Step 2: Voucher Products Sub-Categories (Game -> Voucher Variants -> Packages)
  { slug: 'voucher-pubg-mobile', parentSlug: 'voucher-products', name: 'PUBG Mobile', fallbackEmoji: '🔫', sortOrder: 1 },
  { slug: 'voucher-free-fire', parentSlug: 'voucher-products', name: 'Free Fire', fallbackEmoji: '🔥', sortOrder: 2 },
  { slug: 'voucher-yalla-ludo', parentSlug: 'voucher-products', name: 'Yalla Ludo', fallbackEmoji: '🎲', sortOrder: 3 },

  // Step 2: Gift Cards Sub-Categories (Brand -> Country Variants -> Packages)
  { slug: 'gift-card-itunes', parentSlug: 'gift-cards', name: 'iTunes / Apple Gift Card', fallbackEmoji: '🍎', sortOrder: 1 },
  { slug: 'gift-card-xbox', parentSlug: 'gift-cards', name: 'Xbox Gift Card', fallbackEmoji: '🟩', sortOrder: 2 },
  { slug: 'gift-card-roblox', parentSlug: 'gift-cards', name: 'Roblox Gift Card', fallbackEmoji: '🧱', sortOrder: 3 },
  { slug: 'gift-card-psn', parentSlug: 'gift-cards', name: 'PSN Gift Card', fallbackEmoji: '🎮', sortOrder: 4 },
  { slug: 'gift-card-razer-gold', parentSlug: 'gift-cards', name: 'Razer Gold Gift Card', fallbackEmoji: '🐍', sortOrder: 5 },
  { slug: 'gift-card-google-play', parentSlug: 'gift-cards', name: 'Google Play Gift Card', fallbackEmoji: '▶️', sortOrder: 6 },
  { slug: 'gift-card-huawei', parentSlug: 'gift-cards', name: 'Huawei Gift Card', fallbackEmoji: '📱', sortOrder: 7 },

  // Step 2: Loaded Accounts Sub-Categories (Brand -> Country Variants -> Packages)
  { slug: 'loaded-account-itunes', parentSlug: 'loaded-accounts', name: 'iTunes Loaded Account', fallbackEmoji: '🍎', sortOrder: 1 },
  { slug: 'loaded-account-xbox', parentSlug: 'loaded-accounts', name: 'Xbox Loaded Account', fallbackEmoji: '🟩', sortOrder: 2 },
  { slug: 'loaded-account-psn', parentSlug: 'loaded-accounts', name: 'PSN Loaded Account', fallbackEmoji: '🎮', sortOrder: 3 },

  // Step 2: Login Top-Up Sub-Categories (Game / App -> Platform / QR Variants -> Packages)
  { slug: 'login-pubg-mobile', parentSlug: 'login-game-top-up', name: 'PUBG Mobile Login', fallbackEmoji: '🔫', sortOrder: 1 },
  { slug: 'login-efootball', parentSlug: 'login-game-top-up', name: 'eFootball', fallbackEmoji: '⚽', sortOrder: 2 },
  { slug: 'login-yalla-ludo', parentSlug: 'login-game-top-up', name: 'Yalla Ludo Login', fallbackEmoji: '🎲', sortOrder: 3 },
  { slug: 'login-call-of-duty', parentSlug: 'login-game-top-up', name: 'Call of Duty', fallbackEmoji: '🎖️', sortOrder: 4 },
  { slug: 'login-tiktok-coins', parentSlug: 'login-game-top-up', name: 'TikTok Coins', fallbackEmoji: '🎵', sortOrder: 5 },
];

const PUBG_UID_SCHEMA: InputSchemaFieldDto[] = [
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
    inputSchema: PUBG_UID_SCHEMA,
    syncPackages: true,
    packages: [
      { name: '60 UC', price: '0.8900', costPrice: '0.8200', apiPackageCode: 'PUBG_60' },
      { name: '325 UC', price: '4.4000', costPrice: '4.0500', apiPackageCode: 'PUBG_325' },
      { name: '385 UC', price: '5.2900', costPrice: '4.8700', apiPackageCode: 'PUBG_385' },
      { name: '660 UC', price: '8.7000', costPrice: '8.0000', apiPackageCode: 'PUBG_660' },
      { name: '720 UC', price: '9.5900', costPrice: '8.8200', apiPackageCode: 'PUBG_720' },
      { name: '1045 UC', price: '13.9900', costPrice: '12.8700', apiPackageCode: 'PUBG_1045' },
      { name: '1800 UC', price: '22.0000', costPrice: '20.2400', apiPackageCode: 'PUBG_1800' },
      { name: '2125 UC', price: '26.4000', costPrice: '24.2900', apiPackageCode: 'PUBG_2125' },
      { name: '2460 UC', price: '30.7000', costPrice: '28.2400', apiPackageCode: 'PUBG_2460' },
      { name: '2785 UC', price: '35.1000', costPrice: '32.2900', apiPackageCode: 'PUBG_2785' },
      { name: '3850 UC', price: '44.0000', costPrice: '40.4800', apiPackageCode: 'PUBG_3850' },
      { name: '8100 UC', price: '89.0000', costPrice: '81.8800', apiPackageCode: 'PUBG_8100' },
    ],
  },
  {
    categorySlug: 'pubg-mobile-top-up',
    slug: 'pubg-cn-web',
    name: 'PUBG CN Web / Razer',
    fallbackEmoji: '🇨🇳',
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
    syncPackages: true,
    packages: [
      { name: '60 UC CN Web', price: '0.8800', costPrice: '0.8100', regionLabel: 'CN' },
      { name: '325 UC CN Web', price: '4.5000', costPrice: '4.1400', regionLabel: 'CN' },
      { name: '660 UC CN Web', price: '8.7000', costPrice: '8.0000', regionLabel: 'CN' },
      { name: '1800 UC CN Web', price: '21.0000', costPrice: '19.3200', regionLabel: 'CN' },
      { name: '3850 UC CN Web', price: '41.5000', costPrice: '38.1800', regionLabel: 'CN' },
      { name: '8100 UC CN Web', price: '83.0000', costPrice: '76.3600', regionLabel: 'CN' },
      { name: '16200 UC CN Web', price: '166.0000', costPrice: '152.7200', regionLabel: 'CN' },
      { name: '24300 UC CN Web', price: '248.2500', costPrice: '228.3900', regionLabel: 'CN' },
      { name: '32400 UC CN Web', price: '330.0000', costPrice: '303.6000', regionLabel: 'CN' },
      { name: '40500 UC CN Web', price: '412.5000', costPrice: '379.5000', regionLabel: 'CN' },
    ],
  },
  {
    categorySlug: 'pubg-mobile-top-up',
    slug: 'pubg-card',
    name: 'PUBG Via Card',
    fallbackEmoji: '💳',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: PUBG_UID_SCHEMA,
    syncPackages: true,
    packages: [
      { name: '325 UC', price: '4.5000', costPrice: '4.1400' },
      { name: '660 UC', price: '8.8000', costPrice: '8.1000' },
      { name: '1800 UC', price: '21.5000', costPrice: '19.7800' },
      { name: '3850 UC', price: '42.5000', costPrice: '39.1000' },
      { name: '8100 UC', price: '84.0000', costPrice: '77.2800' },
      { name: '16200 UC', price: '168.0000', costPrice: '154.5600' },
      { name: '24300 UC', price: '252.0000', costPrice: '231.8400' },
      { name: '32400 UC', price: '336.0000', costPrice: '309.1200' },
      { name: '40500 UC', price: '417.5000', costPrice: '384.1000' },
      { name: '81000 UC', price: '835.0000', costPrice: '768.2000' },
    ],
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
    syncPackages: true,
    packages: [
      { name: 'First Purchase Pack (Growth 1)', price: '0.9500', costPrice: '0.8700' },
      { name: 'Material Pack (Growth 2)', price: '2.8000', costPrice: '2.5800' },
      { name: 'Mythic Emblem Pack (Growth 3)', price: '4.4000', costPrice: '4.0500' },
      { name: 'Weekly Emblem', price: '2.8000', costPrice: '2.5800' },
      { name: 'Prime 1 Month', price: '0.9500', costPrice: '0.8700' },
      { name: 'Prime 6 Month', price: '5.5000', costPrice: '5.0600' },
      { name: 'Prime 12 Month', price: '11.0000', costPrice: '10.1200' },
      { name: 'Prime Plus 1 Month', price: '8.7000', costPrice: '8.0000' },
      { name: 'Prime Plus 6 Month', price: '54.0000', costPrice: '49.6800' },
      { name: 'Prime Plus 12 Month', price: '105.0000', costPrice: '96.6000' },
    ],
  },
  {
    categorySlug: 'pubg-mobile-top-up',
    slug: 'pubg-wow-token',
    name: 'PUBG WOW Token',
    fallbackEmoji: '🎁',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: PUBG_UID_SCHEMA,
    syncPackages: true,
    packages: [
      { name: '325 UC WOW Token', price: '4.8000', costPrice: '4.4200' },
      { name: '660 UC WOW Token', price: '9.0000', costPrice: '8.2800' },
      { name: '1800 UC WOW Token', price: '22.0000', costPrice: '20.2400' },
      { name: '3850 UC WOW Token', price: '42.5000', costPrice: '39.1000' },
      { name: '8100 UC WOW Token', price: '84.0000', costPrice: '77.2800' },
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
    syncPackages: true,
    packages: [
      { name: '25 Diamonds', price: '0.1500', costPrice: '0.1380', regionLabel: 'BD', apiPackageCode: 'FF_BD_25' },
      { name: '50 Diamonds', price: '0.2800', costPrice: '0.2580', regionLabel: 'BD', apiPackageCode: 'FF_BD_50' },
      { name: '115 Diamonds', price: '0.6000', costPrice: '0.5500', regionLabel: 'BD', apiPackageCode: 'FF_BD_115' },
      { name: '240 Diamonds', price: '1.4000', costPrice: '1.2900', regionLabel: 'BD', apiPackageCode: 'FF_BD_240' },
      { name: '610 Diamonds', price: '3.0000', costPrice: '2.7600', regionLabel: 'BD', apiPackageCode: 'FF_BD_610' },
      { name: '1240 Diamonds', price: '5.8000', costPrice: '5.3400', regionLabel: 'BD', apiPackageCode: 'FF_BD_1240' },
      { name: '2530 Diamonds', price: '12.0000', costPrice: '11.0400', regionLabel: 'BD', apiPackageCode: 'FF_BD_2530' },
      { name: 'Weekly', price: '1.4500', costPrice: '1.3300', regionLabel: 'BD', apiPackageCode: 'FF_BD_WEEKLY' },
      { name: 'Monthly', price: '5.8000', costPrice: '5.3400', regionLabel: 'BD', apiPackageCode: 'FF_BD_MONTHLY' },
      { name: 'All Level Up Pass', price: '2.8000', costPrice: '2.5800', regionLabel: 'BD', apiPackageCode: 'FF_BD_LEVELUP' },
    ],
  },
  {
    categorySlug: 'free-fire-top-up',
    slug: 'free-fire-europe',
    name: 'Free Fire Europe',
    fallbackEmoji: '🇪🇺',
    description: '🔜 Coming Soon',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: FF_UID_SCHEMA,
    syncPackages: true,
    packages: [],
  },
  {
    categorySlug: 'free-fire-top-up',
    slug: 'free-fire-brazil',
    name: 'Free Fire Brazil',
    fallbackEmoji: '🇧🇷',
    description: '🔜 Coming Soon',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: FF_UID_SCHEMA,
    syncPackages: true,
    packages: [],
  },
  {
    categorySlug: 'free-fire-top-up',
    slug: 'free-fire-indonesia',
    name: 'Free Fire Indonesia',
    fallbackEmoji: '🇮🇩',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: FF_UID_SCHEMA,
    syncPackages: true,
    packages: [
      { name: '50 Diamonds', price: '0.5000', costPrice: '0.4600', regionLabel: 'ID' },
      { name: '70 Diamonds', price: '0.6100', costPrice: '0.5600', regionLabel: 'ID' },
      { name: '140 Diamonds', price: '1.3000', costPrice: '1.2000', regionLabel: 'ID' },
      { name: '355 Diamonds', price: '3.0000', costPrice: '2.7600', regionLabel: 'ID' },
      { name: '720 Diamonds', price: '5.5000', costPrice: '5.0600', regionLabel: 'ID' },
      { name: '7290 Diamonds', price: '53.0000', costPrice: '48.7600', regionLabel: 'ID' },
      { name: 'Weekly', price: '1.7000', costPrice: '1.5600', regionLabel: 'ID' },
      { name: 'Monthly', price: '5.1000', costPrice: '4.6900', regionLabel: 'ID' },
      { name: 'IndoBp', price: '2.6500', costPrice: '2.4400', regionLabel: 'ID' },
      { name: 'IndoLevelPass30', price: '0.8500', costPrice: '0.7800', regionLabel: 'ID' },
    ],
  },
  {
    categorySlug: 'free-fire-top-up',
    slug: 'free-fire-sg',
    name: 'Free Fire SG',
    fallbackEmoji: '🇸🇬',
    description: '🔜 Coming Soon',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: FF_UID_SCHEMA,
    syncPackages: true,
    packages: [],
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
    slug: 'brawl-stars',
    name: 'Brawl Stars',
    fallbackEmoji: '⭐',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: SUPERCELL_LOGIN_SCHEMA,
    packages: [{ name: 'Brawl Pass Plus', price: '9.8000', costPrice: '8.9000' }],
  },
  {
    categorySlug: 'supercell-login-top-up',
    slug: 'clash-of-clans',
    name: 'Clash of Clans',
    fallbackEmoji: '🛡️',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: SUPERCELL_LOGIN_SCHEMA,
    packages: [{ name: 'Gold Pass', price: '6.8000', costPrice: '6.1000' }],
  },
  {
    categorySlug: 'supercell-login-top-up',
    slug: 'clash-royale',
    name: 'Clash Royale',
    fallbackEmoji: '🏰',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: SUPERCELL_LOGIN_SCHEMA,
    packages: [{ name: 'Pass Royale Diamond', price: '11.8000', costPrice: '10.9000' }],
  },
  {
    categorySlug: 'supercell-login-top-up',
    slug: 'hay-day',
    name: 'Hay Day',
    fallbackEmoji: '🌾',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: SUPERCELL_LOGIN_SCHEMA,
    packages: [
      { name: 'Farm Pass', price: '4.9500', costPrice: '4.4500' },
      { name: '130 Diamonds', price: '4.9000', costPrice: '4.4000' },
    ],
  },

  // Login Top-Up Variants
  {
    categorySlug: 'login-pubg-mobile',
    slug: 'pubg-mobile-login-qr-huawei',
    name: 'PUBG Mobile Login QR (Huawei)',
    fallbackEmoji: '🔫',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: PUBG_QR_LOGIN_SCHEMA,
    packages: [
      { name: '660 UC (Huawei QR)', price: '9.4000', costPrice: '8.6500' },
      { name: '1800 UC (Huawei QR)', price: '23.5000', costPrice: '21.8000' },
    ],
  },
  {
    categorySlug: 'login-pubg-mobile',
    slug: 'pubg-mobile-login-qr-ios',
    name: 'PUBG Mobile Login QR (iOS)',
    fallbackEmoji: '🍎',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: PUBG_QR_LOGIN_SCHEMA,
    packages: [
      { name: '660 UC (iOS QR)', price: '9.6000', costPrice: '8.8500' },
      { name: '1800 UC (iOS QR)', price: '24.0000', costPrice: '22.2000' },
    ],
  },
  {
    categorySlug: 'login-pubg-mobile',
    slug: 'pubg-mobile-wow-token-qr-huawei',
    name: 'PUBG Mobile WOW Token QR (Huawei)',
    fallbackEmoji: '🎁',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: PUBG_QR_LOGIN_SCHEMA,
    packages: [
      { name: 'WOW Token 1x (Huawei QR)', price: '1.1500', costPrice: '1.0000' },
      { name: 'WOW Token 5x (Huawei QR)', price: '5.4000', costPrice: '4.8500' },
    ],
  },
  {
    categorySlug: 'login-efootball',
    slug: 'efootball-coin-android',
    name: 'eFootball Coin (Android)',
    fallbackEmoji: '⚽',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: LOGIN_CREDENTIALS_SCHEMA,
    packages: [
      { name: '1040 Coins (Android)', price: '9.5000', costPrice: '8.7000' },
      { name: '2130 Coins (Android)', price: '18.9000', costPrice: '17.4000' },
    ],
  },
  {
    categorySlug: 'login-efootball',
    slug: 'efootball-coin-ios',
    name: 'eFootball Coin (iOS)',
    fallbackEmoji: '⚽',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: LOGIN_CREDENTIALS_SCHEMA,
    packages: [
      { name: '1040 Coins (iOS)', price: '9.7000', costPrice: '8.9000' },
      { name: '2130 Coins (iOS)', price: '19.2000', costPrice: '17.7000' },
    ],
  },
  {
    categorySlug: 'login-yalla-ludo',
    slug: 'yalla-ludo-mail-login',
    name: 'Yalla Ludo Login (Google)',
    fallbackEmoji: '🎲',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'email', label: 'Google Email', type: InputFieldType.EMAIL, required: true, isSensitive: true, stepOrder: 1 },
      { key: 'password', label: 'Google Password', type: InputFieldType.PASSWORD, required: true, isSensitive: true, stepOrder: 2 },
    ],
    packages: [{ name: '5,150 Diamonds (Google Login)', price: '9.8000', costPrice: '9.1000' }],
  },
  {
    categorySlug: 'login-yalla-ludo',
    slug: 'yalla-ludo-login-huawei',
    name: 'Yalla Ludo Login (Huawei)',
    fallbackEmoji: '🎲',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: LOGIN_CREDENTIALS_SCHEMA,
    packages: [{ name: '5,150 Diamonds (Huawei Login)', price: '9.6000', costPrice: '8.9000' }],
  },
  {
    categorySlug: 'login-call-of-duty',
    slug: 'call-of-duty-mobile',
    name: 'Call of Duty CP (Google)',
    fallbackEmoji: '🎖️',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'activision_email', label: 'Google / Activision Email', type: InputFieldType.EMAIL, required: true, isSensitive: true, stepOrder: 1 },
      { key: 'activision_password', label: 'Password', type: InputFieldType.PASSWORD, required: true, isSensitive: true, stepOrder: 2 },
    ],
    packages: [{ name: '880 CP (Google)', price: '9.5000', costPrice: '8.7000' }],
  },
  {
    categorySlug: 'login-call-of-duty',
    slug: 'call-of-duty-cp-ios',
    name: 'Call of Duty CP (iOS)',
    fallbackEmoji: '🎖️',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: LOGIN_CREDENTIALS_SCHEMA,
    packages: [{ name: '880 CP (iOS)', price: '9.7000', costPrice: '8.9000' }],
  },
  {
    categorySlug: 'login-tiktok-coins',
    slug: 'tiktok-coins-login-visa',
    name: 'TikTok Coins Login (Visa Card)',
    fallbackEmoji: '🎵',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: LOGIN_CREDENTIALS_SCHEMA,
    packages: [
      { name: '700 TikTok Coins', price: '7.8000', costPrice: '7.1000' },
      { name: '1,400 TikTok Coins', price: '15.2000', costPrice: '13.9000' },
    ],
  },

  // Voucher Products Variants
  {
    categorySlug: 'voucher-pubg-mobile',
    slug: 'pubg-game-keys',
    name: 'PUBG Mobile Voucher',
    fallbackEmoji: '🗝️',
    productType: ProductType.DIGITAL_STOCK,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: 'PUBG 660 UC Code', price: '9.7500', costPrice: '9.0000', maxQuantity: 10 }],
  },
  {
    categorySlug: 'voucher-free-fire',
    slug: 'free-fire-mena',
    name: 'Free Fire MENA Key',
    fallbackEmoji: '🌍',
    productType: ProductType.DIGITAL_STOCK,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '100+10 Diamonds (MENA)', price: '1.0500', costPrice: '0.9600', regionLabel: 'MENA', maxQuantity: 10 }],
  },
  {
    categorySlug: 'voucher-free-fire',
    slug: 'free-fire-uc-bd',
    name: 'Free Fire BD UC Voucher',
    fallbackEmoji: '🇧🇩',
    productType: ProductType.DIGITAL_STOCK,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: 'UniPin Voucher BD (100 UC)', price: '0.9200', costPrice: '0.8400', regionLabel: 'BD', maxQuantity: 10 }],
  },
  {
    categorySlug: 'voucher-yalla-ludo',
    slug: 'yalla-ludo-diamonds',
    name: 'Yalla Ludo Diamond Voucher',
    fallbackEmoji: '💠',
    productType: ProductType.DIGITAL_STOCK,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '830 Diamonds Code', price: '1.9800', costPrice: '1.8500', maxQuantity: 10 }],
  },
  {
    categorySlug: 'voucher-yalla-ludo',
    slug: 'yalla-ludo-gold',
    name: 'Yalla Ludo Gold Voucher',
    fallbackEmoji: '🪙',
    productType: ProductType.DIGITAL_STOCK,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '68,500 Gold Code', price: '1.9500', costPrice: '1.8000', maxQuantity: 10 }],
  },

  // Gift Cards Variants
  {
    categorySlug: 'gift-card-itunes',
    slug: 'apple-gift-card',
    name: 'iTunes Gift Card (USA)',
    fallbackEmoji: '🇺🇸',
    productType: ProductType.GIFT_CARD,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '$10 iTunes USA', price: '10.1000', costPrice: '9.6500', regionLabel: 'USA', maxQuantity: 10 }],
  },
  {
    categorySlug: 'gift-card-xbox',
    slug: 'xbox-gift-card',
    name: 'Xbox Gift (USA)',
    fallbackEmoji: '🟩',
    productType: ProductType.GIFT_CARD,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '$10 Xbox USA', price: '9.8500', costPrice: '9.3500', regionLabel: 'USA', maxQuantity: 10 }],
  },
  {
    categorySlug: 'gift-card-roblox',
    slug: 'roblox-gift-card',
    name: 'Roblox Gift (USA)',
    fallbackEmoji: '🧱',
    productType: ProductType.GIFT_CARD,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '$10 Roblox USA', price: '9.8000', costPrice: '9.3000', regionLabel: 'USA', maxQuantity: 10 }],
  },
  {
    categorySlug: 'gift-card-psn',
    slug: 'psn-gift-card',
    name: 'PSN Gift (USA)',
    fallbackEmoji: '🎮',
    productType: ProductType.GIFT_CARD,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '$10 PSN USA', price: '9.9000', costPrice: '9.4000', regionLabel: 'USA', maxQuantity: 10 }],
  },
  {
    categorySlug: 'gift-card-psn',
    slug: 'psn-gift-card-uae',
    name: 'PSN Gift (UAE)',
    fallbackEmoji: '🇦🇪',
    productType: ProductType.GIFT_CARD,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '$10 PSN UAE', price: '10.2000', costPrice: '9.6500', regionLabel: 'UAE', maxQuantity: 10 }],
  },
  {
    categorySlug: 'gift-card-razer-gold',
    slug: 'razer-gold-gift-card-usa',
    name: 'Razer Gold Gift (USA)',
    fallbackEmoji: '🐍',
    productType: ProductType.GIFT_CARD,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '$10 Razer Gold USA', price: '10.1000', costPrice: '9.6500', regionLabel: 'USA', maxQuantity: 10 }],
  },
  {
    categorySlug: 'gift-card-razer-gold',
    slug: 'razer-gold-gift-card',
    name: 'Razer Gold Gift (Global)',
    fallbackEmoji: '🌐',
    productType: ProductType.GIFT_CARD,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '$10 Razer Gold Global', price: '10.1500', costPrice: '9.7500', regionLabel: 'Global', maxQuantity: 10 }],
  },
  {
    categorySlug: 'gift-card-google-play',
    slug: 'google-play-gift-card-usa',
    name: 'Google Play Gift (USA)',
    fallbackEmoji: '🇺🇸',
    productType: ProductType.GIFT_CARD,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '$10 Google Play USA', price: '10.2500', costPrice: '9.7500', regionLabel: 'USA', maxQuantity: 10 }],
  },
  {
    categorySlug: 'gift-card-huawei',
    slug: 'huawei-gift-card-sar',
    name: 'Huawei Gift Card (SAR)',
    fallbackEmoji: '🇸🇦',
    productType: ProductType.GIFT_CARD,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '50 SAR Huawei Gift Card', price: '13.8000', costPrice: '13.1000', regionLabel: 'SAR', maxQuantity: 10 }],
  },
  {
    categorySlug: 'gift-card-huawei',
    slug: 'huawei-gift-card-uae',
    name: 'Huawei Gift Card (UAE)',
    fallbackEmoji: '🇦🇪',
    productType: ProductType.GIFT_CARD,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '50 AED Huawei Gift Card', price: '14.1000', costPrice: '13.4000', regionLabel: 'UAE', maxQuantity: 10 }],
  },
  {
    categorySlug: 'gift-card-huawei',
    slug: 'huawei-gift-card-iraq',
    name: 'Huawei Gift Card (Iraq)',
    fallbackEmoji: '🇮🇶',
    productType: ProductType.GIFT_CARD,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '$10 Huawei Gift Card (Iraq)', price: '10.3000', costPrice: '9.8000', regionLabel: 'IQ', maxQuantity: 10 }],
  },

  // Loaded Accounts Variants
  {
    categorySlug: 'loaded-account-itunes',
    slug: 'itunes-loaded-account',
    name: '9+ USA iTunes Account',
    fallbackEmoji: '🇺🇸',
    productType: ProductType.LOADED_ACCOUNT,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '9+ USA iTunes Loaded ($10)', price: '10.5000', costPrice: '9.8000', regionLabel: 'USA', maxQuantity: 5 }],
  },
  {
    categorySlug: 'loaded-account-itunes',
    slug: 'itunes-loaded-account-aud',
    name: '9+ AUD iTunes Account',
    fallbackEmoji: '🇦🇺',
    productType: ProductType.LOADED_ACCOUNT,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '9+ AUD iTunes Loaded (A$10)', price: '7.5000', costPrice: '6.9000', regionLabel: 'AUD', maxQuantity: 5 }],
  },
  {
    categorySlug: 'loaded-account-itunes',
    slug: 'itunes-loaded-account-sar',
    name: '9+ SAR iTunes Account',
    fallbackEmoji: '🇸🇦',
    productType: ProductType.LOADED_ACCOUNT,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '9+ SAR iTunes Loaded (50 SAR)', price: '13.8000', costPrice: '12.9000', regionLabel: 'SAR', maxQuantity: 5 }],
  },
  {
    categorySlug: 'loaded-account-xbox',
    slug: 'xbox-loaded-account',
    name: 'Xbox USA Account',
    fallbackEmoji: '🟩',
    productType: ProductType.LOADED_ACCOUNT,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: 'Xbox Loaded Account (USA)', price: '10.4000', costPrice: '9.7000', regionLabel: 'USA', maxQuantity: 5 }],
  },
  {
    categorySlug: 'loaded-account-psn',
    slug: 'psn-loaded-account',
    name: 'PSN Account (USA)',
    fallbackEmoji: '🇺🇸',
    productType: ProductType.LOADED_ACCOUNT,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: 'PSN Loaded Account (USA)', price: '10.5000', costPrice: '9.8000', regionLabel: 'USA', maxQuantity: 5 }],
  },
  {
    categorySlug: 'loaded-account-psn',
    slug: 'psn-loaded-account-uk',
    name: 'PSN Account (UK)',
    fallbackEmoji: '🇬🇧',
    productType: ProductType.LOADED_ACCOUNT,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: 'PSN Loaded Account (UK)', price: '13.2000', costPrice: '12.3000', regionLabel: 'UK', maxQuantity: 5 }],
  },
  {
    categorySlug: 'loaded-account-psn',
    slug: 'psn-loaded-account-euro',
    name: 'PSN Account (Euro)',
    fallbackEmoji: '🇪🇺',
    productType: ProductType.LOADED_ACCOUNT,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: 'PSN Loaded Account (Euro)', price: '11.4000', costPrice: '10.6000', regionLabel: 'EUR', maxQuantity: 5 }],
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
    const parentCategoryIdBySubSlug = new Map<string, Types.ObjectId>();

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
      const legacyCategoryNames = LEGACY_CATEGORY_NAMES[cat.slug];
      if (legacyCategoryNames && legacyCategoryNames.includes(doc.name)) {
        patch.name = cat.name;
      }
      if (Object.keys(patch).length > 0) {
        await this.categoryModel.updateOne({ _id: doc._id }, { $set: patch }).exec();
      }
      categoryIdBySlug.set(cat.slug, doc._id);
      if (parentId) {
        parentCategoryIdBySubSlug.set(cat.slug, parentId);
      }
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
              description: prod.description ?? '',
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
      // Migrate existing seeded products off retired categories or old flat root categories into their 4-step sub-category
      const currentCategoryIdStr = prodDoc.categoryId?.toString();
      const expectedParentRootId = parentCategoryIdBySubSlug.get(prod.categorySlug);
      if (
        currentCategoryIdStr &&
        (legacyCategoryIds.has(currentCategoryIdStr) ||
          (expectedParentRootId && currentCategoryIdStr === expectedParentRootId.toString()))
      ) {
        prodPatch.categoryId = categoryId;
      }
      // Upgrade untouched legacy default names to the updated variant names
      const legacyNames = LEGACY_PRODUCT_NAMES[prod.slug];
      if (legacyNames && legacyNames.includes(prodDoc.name)) {
        prodPatch.name = prod.name;
      }
      if (prod.syncPackages) {
        if (prodDoc.fallbackEmoji !== prod.fallbackEmoji) {
          prodPatch.fallbackEmoji = prod.fallbackEmoji;
        }
        if (prod.description !== undefined && prodDoc.description !== prod.description) {
          prodPatch.description = prod.description;
        }
        if (prodDoc.productType !== prod.productType) {
          prodPatch.productType = prod.productType;
        }
        if (prodDoc.fulfillmentMode !== prod.fulfillmentMode) {
          prodPatch.fulfillmentMode = prod.fulfillmentMode;
        }
        if (
          prod.inputSchema &&
          prod.inputSchema.length > 0 &&
          (!prodDoc.inputSchema || prodDoc.inputSchema.length === 0)
        ) {
          prodPatch.inputSchema = prod.inputSchema;
        }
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

        const pkgPatch: Record<string, unknown> = {};
        if (pkgDoc.customEmojiId) {
          pkgPatch.customEmojiId = null;
        }
        if (prod.syncPackages) {
          pkgPatch.price = toDecimal128(pkg.price);
          pkgPatch.fallbackEmoji = prod.fallbackEmoji;
          pkgPatch.sortOrder = j + 1;
          pkgPatch.isActive = true;
          if (pkg.apiPackageCode !== undefined) {
            pkgPatch.apiPackageCode = pkg.apiPackageCode;
          }
          if (pkg.regionLabel !== undefined) {
            pkgPatch.regionLabel = pkg.regionLabel;
          }
        }
        if (Object.keys(pkgPatch).length > 0) {
          await this.packageModel.updateOne({ _id: pkgDoc._id }, { $set: pkgPatch }).exec();
        }
        pkgTotal += 1;
      }

      if (prod.syncPackages) {
        const activeNames = prod.packages.map((pkg) => pkg.name);
        await this.packageModel
          .updateMany(
            { productId: prodDoc._id, name: { $nin: activeNames } },
            { $set: { isActive: false } },
          )
          .exec();
      }
    }

    // Safely hide retired default placeholders if untouched
    for (const retired of RETIRED_DEFAULT_PRODUCTS) {
      await this.productModel
        .updateOne(
          { slug: retired.slug, name: retired.name },
          { $set: { isActive: false } },
        )
        .exec();
    }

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
