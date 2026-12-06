import { FulfillmentMode, InputFieldType, InputSchemaFieldDto, ProductType } from '@dsdukan/shared';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { toDecimal128 } from '../../common/db/decimal128.util';
import { AuditActorMeta, AuditService } from '../audit/audit.service';
import {
  DEFAULT_CATEGORY_CUSTOM_EMOJI_IDS,
  DEFAULT_PRODUCT_CUSTOM_EMOJI_IDS,
} from './product-emoji-presets';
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

const LEGACY_ROOT_SLUGS = ['core-top-ups', 'game-direct-logins', 'game-keys-stock'] as const;

/** Old default seeded product names that should auto-rename to the new 4-step method labels on re-seed. */
const LEGACY_PRODUCT_NAMES: Readonly<Record<string, string>> = {
  'pubg-auto-top-up': 'PUBG Auto Top-up',
  'pubg-cn-web': 'PUBG CN Web',
  'pubg-card': 'PUBG Card',
  'free-fire-bd': 'Free Fire BD',
  'pubg-game-keys': 'PUBG',
  'free-fire-mena': 'Free Fire MENA',
  'free-fire-uc-bd': 'Free Fire UC BD',
  'yalla-ludo-diamonds': 'Yalla Ludo Diamonds',
  'yalla-ludo-gold': 'Yalla Ludo Gold',
};

const CATEGORIES: SeedCategoryDef[] = [
  // Step 1: Discover Products (Root Categories)
  { slug: 'game-top-up', name: 'Game Top-Up', fallbackEmoji: '🎮', sortOrder: 1 },
  { slug: 'voucher-products', name: 'Voucher Products', fallbackEmoji: '🎟', sortOrder: 2 },
  { slug: 'gift-cards', name: 'Gift Cards', fallbackEmoji: '🎁', sortOrder: 3 },
  { slug: 'loaded-accounts', name: 'Loaded Accounts', fallbackEmoji: '👤', sortOrder: 4 },
  { slug: 'supercell-login-top-up', name: 'Supercell Login Top-Up', fallbackEmoji: '👑', sortOrder: 5 },
  { slug: 'login-game-top-up', name: 'Login Game Top-Up', fallbackEmoji: '🔐', sortOrder: 6 },

  // Step 2: Game Top-Up Sub-Categories (each holds Methods -> Packages)
  { slug: 'pubg-mobile-top-up', parentSlug: 'game-top-up', name: 'PUBG Mobile Top-Up', fallbackEmoji: '🔫', sortOrder: 1 },
  { slug: 'free-fire-top-up', parentSlug: 'game-top-up', name: 'Free Fire Top-Up', fallbackEmoji: '🔥', sortOrder: 2 },
  { slug: 'mobile-legends', parentSlug: 'game-top-up', name: 'Mobile Legends', fallbackEmoji: '⚔️', sortOrder: 3 },
  { slug: 'delta-force', parentSlug: 'game-top-up', name: 'Delta Force', fallbackEmoji: '🔺', sortOrder: 4 },
  { slug: 'arena-breakout', parentSlug: 'game-top-up', name: 'Arena Breakout', fallbackEmoji: '🎯', sortOrder: 5 },
  { slug: 'arena-breakout-infinite', parentSlug: 'game-top-up', name: 'Arena Breakout Infinite', fallbackEmoji: '♾️', sortOrder: 6 },
  { slug: 'honor-of-kings', parentSlug: 'game-top-up', name: 'Honor of Kings', fallbackEmoji: '🏆', sortOrder: 7 },
  { slug: 'telegram-stars', parentSlug: 'game-top-up', name: 'Telegram Stars', fallbackEmoji: '⭐', sortOrder: 8 },
  { slug: 'telegram-subscription-username', parentSlug: 'game-top-up', name: 'Telegram Subscription (Username)', fallbackEmoji: '✈️', sortOrder: 9 },
  { slug: '8-ball-pool', parentSlug: 'game-top-up', name: '8 Ball Pool', fallbackEmoji: '🎱', sortOrder: 10 },
  { slug: 'genshin-impact', parentSlug: 'game-top-up', name: 'Genshin Impact', fallbackEmoji: '✨', sortOrder: 11 },
  { slug: 'magic-chess-go-go', parentSlug: 'game-top-up', name: 'Magic Chess: Go Go', fallbackEmoji: '♟️', sortOrder: 12 },
];

const PRODUCTS: SeedProductDef[] = [
  // Step 3: PUBG Mobile Top-Up Methods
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

  // Free Fire Top-Up Methods
  {
    categorySlug: 'free-fire-top-up',
    slug: 'free-fire-bd',
    name: 'Free Fire BD (Auto UID)',
    fallbackEmoji: '🔥',
    productType: ProductType.API_TOPUP,
    fulfillmentMode: FulfillmentMode.AUTO_API,
    apiProviderConfig: {
      providerKey: 'freefire_bd_mock',
      externalProductId: 'ff_bd_diamonds',
      region: 'BD',
      supportsNicknameCheck: true,
    },
    inputSchema: [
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
    ],
    packages: [
      { name: '115 Diamonds (BD)', price: '0.8500', costPrice: '0.7800', regionLabel: 'BD', apiPackageCode: 'FF_BD_115' },
      { name: '610 Diamonds (BD)', price: '4.3000', costPrice: '3.9500', regionLabel: 'BD', apiPackageCode: 'FF_BD_610' },
    ],
  },
  {
    categorySlug: 'free-fire-top-up',
    slug: 'free-fire-global-uid',
    name: 'Free Fire Global UID',
    fallbackEmoji: '🌍',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      {
        key: 'player_uid',
        label: 'Free Fire UID',
        type: InputFieldType.NUMBER,
        required: true,
        validationRegex: '^[0-9]{8,12}$',
        isSensitive: false,
        stepOrder: 1,
      },
    ],
    packages: [
      { name: '100+10 Diamonds (Global)', price: '1.0500', costPrice: '0.9500', regionLabel: 'Global' },
      { name: 'Weekly Membership', price: '1.8500', costPrice: '1.6800', regionLabel: 'Global' },
    ],
  },

  // Mobile Legends Methods
  {
    categorySlug: 'mobile-legends',
    slug: 'mobile-legends-myanmar',
    name: 'Mobile Legends Myanmar',
    fallbackEmoji: '⚔️',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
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
    ],
    packages: [{ name: '86 Diamonds (MM)', price: '1.3500', costPrice: '1.2200', regionLabel: 'MM' }],
  },
  {
    categorySlug: 'mobile-legends',
    slug: 'mobile-legends-global',
    name: 'Mobile Legends Global',
    fallbackEmoji: '🌐',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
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
    ],
    packages: [{ name: '172 Diamonds (Global)', price: '2.9500', costPrice: '2.7000', regionLabel: 'Global' }],
  },

  // Remaining Game Top-Up Sub-Categories (each follows Discover -> Game -> Method -> Package)
  {
    categorySlug: 'delta-force',
    slug: 'delta-force-uid',
    name: 'Delta Force Coins (UID)',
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
    categorySlug: 'arena-breakout',
    slug: 'arena-breakout-uid',
    name: 'Arena Breakout Bonds (UID)',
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
    categorySlug: 'arena-breakout-infinite',
    slug: 'arena-breakout-infinite-uid',
    name: 'Arena Breakout Infinite Bonds (UID)',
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
    categorySlug: 'honor-of-kings',
    slug: 'honor-of-kings-uid',
    name: 'Honor of Kings Tokens (UID)',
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
    categorySlug: 'telegram-stars',
    slug: 'telegram-stars-username',
    name: 'Telegram Stars (Username)',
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
    categorySlug: 'telegram-subscription-username',
    slug: 'telegram-premium-username',
    name: 'Telegram Premium (Username)',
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
    categorySlug: '8-ball-pool',
    slug: '8-ball-pool-uid',
    name: '8 Ball Pool Cash & Coins (UID)',
    fallbackEmoji: '🎱',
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
    categorySlug: 'genshin-impact',
    slug: 'genshin-impact-uid',
    name: 'Genshin Impact Crystals (UID)',
    fallbackEmoji: '✨',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'uid', label: 'Genshin UID', type: InputFieldType.NUMBER, required: true, isSensitive: false, stepOrder: 1 },
      { key: 'server', label: 'Server (Asia/EU/NA)', type: InputFieldType.TEXT, required: true, placeholder: 'Asia', isSensitive: false, stepOrder: 2 },
    ],
    packages: [
      { name: 'Blessing of the Welkin Moon', price: '4.6000', costPrice: '4.1500' },
      { name: '300+30 Genesis Crystals', price: '4.7000', costPrice: '4.2500' },
    ],
  },
  {
    categorySlug: 'magic-chess-go-go',
    slug: 'magic-chess-go-go-uid',
    name: 'Magic Chess: Go Go Diamonds (UID)',
    fallbackEmoji: '♟️',
    productType: ProductType.MANUAL_DIRECT,
    fulfillmentMode: FulfillmentMode.MANUAL_GROUP,
    inputSchema: [
      { key: 'user_id', label: 'User ID', type: InputFieldType.NUMBER, required: true, isSensitive: false, stepOrder: 1 },
      { key: 'zone_id', label: 'Zone ID', type: InputFieldType.NUMBER, required: true, isSensitive: false, stepOrder: 2 },
    ],
    packages: [
      { name: '86 Diamonds', price: '1.4000', costPrice: '1.2500' },
      { name: '172 Diamonds', price: '2.7500', costPrice: '2.5000' },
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

  /** Idempotently seeds the 4-step gaming taxonomy (Discover -> Game -> Method -> Packages) and migrates legacy root categories cleanly. */
  async seedDefaultTaxonomy(actor?: AuditActorMeta): Promise<{
    categories: number;
    products: number;
    packages: number;
  }> {
    const legacyCategories = await this.categoryModel
      .find({ slug: { $in: [...LEGACY_ROOT_SLUGS] } })
      .select({ _id: 1, slug: 1 })
      .lean()
      .exec();
    const legacyCategoryIds = new Set(legacyCategories.map((c) => c._id.toString()));

    const categoryIdBySlug = new Map<string, Types.ObjectId>();

    for (const cat of CATEGORIES) {
      const parentId = cat.parentSlug ? (categoryIdBySlug.get(cat.parentSlug) ?? null) : null;
      const defaultCustomEmojiId = DEFAULT_CATEGORY_CUSTOM_EMOJI_IDS[cat.slug] ?? null;
      const doc = await this.categoryModel
        .findOneAndUpdate(
          { slug: cat.slug },
          {
            $setOnInsert: {
              parentId,
              name: cat.name,
              slug: cat.slug,
              customEmojiId: defaultCustomEmojiId,
              fallbackEmoji: cat.fallbackEmoji,
              sortOrder: cat.sortOrder,
              isActive: true,
            },
          },
          { upsert: true, new: true },
        )
        .exec();

      const patch: Record<string, unknown> = {};
      if (defaultCustomEmojiId && !doc.customEmojiId) {
        patch.customEmojiId = defaultCustomEmojiId;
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
      const defaultProductEmojiId = DEFAULT_PRODUCT_CUSTOM_EMOJI_IDS[prod.slug] ?? null;
      const prodDoc = await this.productModel
        .findOneAndUpdate(
          { slug: prod.slug },
          {
            $setOnInsert: {
              categoryId,
              name: prod.name,
              slug: prod.slug,
              customEmojiId: defaultProductEmojiId,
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
      if (defaultProductEmojiId && !prodDoc.customEmojiId) {
        prodPatch.customEmojiId = defaultProductEmojiId;
      }
      // Migrate existing seeded products off retired flat legacy categories into their new 4-step sub-category
      if (prodDoc.categoryId && legacyCategoryIds.has(prodDoc.categoryId.toString())) {
        prodPatch.categoryId = categoryId;
      }
      // Upgrade untouched legacy default names to the new 4-step method names
      if (LEGACY_PRODUCT_NAMES[prod.slug] && prodDoc.name === LEGACY_PRODUCT_NAMES[prod.slug]) {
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
                customEmojiId: defaultProductEmojiId,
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

        if (defaultProductEmojiId && !pkgDoc.customEmojiId) {
          await this.packageModel
            .updateOne(
              {
                _id: pkgDoc._id,
                $or: [
                  { customEmojiId: null },
                  { customEmojiId: '' },
                  { customEmojiId: { $exists: false } },
                ],
              },
              { $set: { customEmojiId: defaultProductEmojiId } },
            )
            .exec();
        }
        pkgTotal += 1;
      }
    }

    // Remove retired flat legacy root categories only if no products or subcategories remain under them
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
