import { FulfillmentMode, ProductType } from '@dsdukan/shared';
import { SeedProductDef, SUPERCELL_LOGIN_SCHEMA } from './seed-types';

export const SUPERCELL_LOGIN_PRODUCTS: SeedProductDef[] = [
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
];
