import { CATALOG_EMOJI_IDS } from '../../notifications/custom-emojis';
import { FulfillmentMode, ProductType } from '@dsdukan/shared';
import { SeedCategoryDef, SeedProductDef } from './seed-types';

export const VOUCHER_SUB_CATEGORIES: SeedCategoryDef[] = [
  { slug: 'voucher-pubg-mobile', parentSlug: 'voucher-products', name: 'PUBG Mobile', fallbackEmoji: '🔫', customEmojiId: CATALOG_EMOJI_IDS.pubg, sortOrder: 1 },
  { slug: 'voucher-free-fire', parentSlug: 'voucher-products', name: 'Free Fire', fallbackEmoji: '🔥', customEmojiId: CATALOG_EMOJI_IDS.freeFire, sortOrder: 2 },
  { slug: 'voucher-yalla-ludo', parentSlug: 'voucher-products', name: 'Yalla Ludo', fallbackEmoji: '🎲', customEmojiId: CATALOG_EMOJI_IDS.dice, sortOrder: 3 },
];

export const VOUCHER_PRODUCTS: SeedProductDef[] = [
  {
    categorySlug: 'voucher-pubg-mobile',
    slug: 'pubg-game-keys',
    name: 'PUBG Mobile Voucher',
    fallbackEmoji: '🗝️',
    customEmojiId: CATALOG_EMOJI_IDS.keys,
    packageCustomEmojiId: CATALOG_EMOJI_IDS.pubgUc,
    productType: ProductType.DIGITAL_STOCK,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: 'PUBG 660 UC Code', price: '9.7500', costPrice: '9.0000', maxQuantity: 10 }],
  },
  {
    categorySlug: 'voucher-free-fire',
    slug: 'free-fire-mena',
    name: 'Free Fire MENA Key',
    fallbackEmoji: '🌍',
    customEmojiId: CATALOG_EMOJI_IDS.globe,
    productType: ProductType.DIGITAL_STOCK,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '100+10 Diamonds (MENA)', price: '1.0500', costPrice: '0.9600', regionLabel: 'MENA', maxQuantity: 10 }],
  },
  {
    categorySlug: 'voucher-free-fire',
    slug: 'free-fire-uc-bd',
    name: 'Free Fire BD UC Voucher',
    fallbackEmoji: '🇧🇩',
    customEmojiId: CATALOG_EMOJI_IDS.flags.bd,
    productType: ProductType.DIGITAL_STOCK,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: 'UniPin Voucher BD (100 UC)', price: '0.9200', costPrice: '0.8400', regionLabel: 'BD', maxQuantity: 10 }],
  },
  {
    categorySlug: 'voucher-yalla-ludo',
    slug: 'yalla-ludo-diamonds',
    name: 'Yalla Ludo Diamond Voucher',
    fallbackEmoji: '💠',
    customEmojiId: CATALOG_EMOJI_IDS.diamond,
    productType: ProductType.DIGITAL_STOCK,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '830 Diamonds Code', price: '1.9800', costPrice: '1.8500', maxQuantity: 10 }],
  },
  {
    categorySlug: 'voucher-yalla-ludo',
    slug: 'yalla-ludo-gold',
    name: 'Yalla Ludo Gold Voucher',
    fallbackEmoji: '🪙',
    customEmojiId: CATALOG_EMOJI_IDS.goldCoin,
    productType: ProductType.DIGITAL_STOCK,
    fulfillmentMode: FulfillmentMode.AUTO_STOCK,
    packages: [{ name: '68,500 Gold Code', price: '1.9500', costPrice: '1.8000', maxQuantity: 10 }],
  },
];
