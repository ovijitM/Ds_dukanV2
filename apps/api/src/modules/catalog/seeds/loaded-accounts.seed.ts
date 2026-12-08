import { FulfillmentMode, ProductType } from '@dsdukan/shared';
import { SeedCategoryDef, SeedProductDef } from './seed-types';

export const LOADED_ACCOUNT_SUB_CATEGORIES: SeedCategoryDef[] = [
  { slug: 'loaded-account-itunes', parentSlug: 'loaded-accounts', name: 'iTunes Loaded Account', fallbackEmoji: '🍎', sortOrder: 1 },
  { slug: 'loaded-account-xbox', parentSlug: 'loaded-accounts', name: 'Xbox Loaded Account', fallbackEmoji: '🟩', sortOrder: 2 },
  { slug: 'loaded-account-psn', parentSlug: 'loaded-accounts', name: 'PSN Loaded Account', fallbackEmoji: '🎮', sortOrder: 3 },
];

export const LOADED_ACCOUNT_PRODUCTS: SeedProductDef[] = [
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
