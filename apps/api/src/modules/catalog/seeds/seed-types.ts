import { CATALOG_EMOJI_IDS } from '../../notifications/custom-emojis';
import { InputFieldType, InputSchemaFieldDto, ProductType, FulfillmentMode } from '@dsdukan/shared';
import { ApiProviderConfigDoc } from '../schemas/product.schema';

export interface SeedCategoryDef {
  slug: string;
  parentSlug?: string;
  name: string;
  fallbackEmoji: string;
  /** Animated Telegram custom emoji ID; omit when no good match exists. */
  customEmojiId?: string;
  sortOrder: number;
}

export interface SeedPackageDef {
  name: string;
  /** Overrides the product's package emoji, e.g. for passes among currency packages. */
  customEmojiId?: string;
  price: string;
  costPrice: string;
  regionLabel?: string;
  apiPackageCode?: string;
  maxQuantity?: number;
  isActive?: boolean;
}

export interface SeedProductDef {
  categorySlug: string;
  slug: string;
  name: string;
  fallbackEmoji: string;
  /** Animated Telegram custom emoji ID; omit when no good match exists. */
  customEmojiId?: string;
  /** Custom emoji ID for this product's packages; defaults to `customEmojiId`. */
  packageCustomEmojiId?: string;
  description?: string;
  productType: ProductType;
  fulfillmentMode: FulfillmentMode;
  apiProviderConfig?: ApiProviderConfigDoc;
  inputSchema?: InputSchemaFieldDto[];
  syncPackages?: boolean;
  /**
   * Set to false to seed the product hidden. An existing product is hidden only when the seed switches
   * its API provider config, so later admin changes to its visibility are kept.
   */
  isActive?: boolean;
  packages: SeedPackageDef[];
}

export const ROOT_CATEGORIES: SeedCategoryDef[] = [
  { slug: 'game-top-up', name: 'Game Top-Up', fallbackEmoji: '🎮', customEmojiId: CATALOG_EMOJI_IDS.controller, sortOrder: 1 },
  { slug: 'voucher-products', name: 'Voucher Products', fallbackEmoji: '🎟', customEmojiId: CATALOG_EMOJI_IDS.voucherTicket, sortOrder: 2 },
  { slug: 'gift-cards', name: 'Gift Cards', fallbackEmoji: '🎁', customEmojiId: CATALOG_EMOJI_IDS.gift, sortOrder: 4 },
  { slug: 'loaded-accounts', name: 'Loaded Accounts', fallbackEmoji: '👤', customEmojiId: CATALOG_EMOJI_IDS.account, sortOrder: 5 },
  { slug: 'supercell-login-top-up', name: 'Supercell Login Top-Up', fallbackEmoji: '👑', customEmojiId: CATALOG_EMOJI_IDS.supercell, sortOrder: 5 },
  { slug: 'login-game-top-up', name: 'Login Top-Up', fallbackEmoji: '🔐', customEmojiId: CATALOG_EMOJI_IDS.lock, sortOrder: 6 },
];

export const LEGACY_CATEGORY_SLUGS = [
  'core-top-ups',
  'game-direct-logins',
  'game-keys-stock',
  'telegram-stars',
  'telegram-subscription-username',
] as const;

/** Old default seeded category names that should auto-rename on re-seed. */
export const LEGACY_CATEGORY_NAMES: Readonly<Record<string, readonly string[]>> = {
  'login-game-top-up': ['Login Game Top-Up'],
};

/** Old default seeded product names that should auto-rename to the current variant labels on re-seed. */
export const LEGACY_PRODUCT_NAMES: Readonly<Record<string, readonly string[]>> = {
  'pubg-auto-top-up': ['PUBG Auto Top-up'],
  'pubg-cn-web': ['PUBG CN Web'],
  'pubg-card': ['PUBG Card'],
  'free-fire-bd': ['Free Fire BD', 'Free Fire BD (Auto UID)'],
  'free-fire-indonesia': ['Free Fire Indonesia'],
  'mobile-legends-myanmar': ['Mobile Legends Myanmar', 'Mobile Legends (Myanmar)'],
  'mobile-legends-global': [
    'Mobile Legends Global',
    'Mobile Legends (Global)',
    'Mobile Legends (Global/USA)',
  ],
  'mobile-legends-malaysia': [
    'Mobile Legends (Malaysia)',
    'Mobile Legends Malaysia',
  ],
  'mobile-legends-brazil': [
    'Mobile Legends (Brazil)',
    'Mobile Legends Brazil',
  ],
  'mobile-legends-singapore': [
    'Mobile Legends (Singapore)',
    'Mobile Legends (Malaysia/Singapore)',
    'Mobile Legends MY/SG (Auto)',
  ],
  'mobile-legends-russia': ['Mobile Legends (Russia)'],
  'mobile-legends-philippines': ['Mobile Legends (Philippines)'],
  'mobile-legends-indonesia': ['Mobile Legends (Indonesia)'],
  'delta-force-uid': ['Delta Force Coins (UID)'],
  'arena-breakout-uid': ['Arena Breakout Bonds (UID)'],
  'arena-breakout-infinite-uid': ['Arena Breakout Infinite Bonds (UID)', 'Arena Breakout (UID)'],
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
export const RETIRED_DEFAULT_PRODUCTS: ReadonlyArray<{ slug: string; name: string }> = [
  { slug: 'free-fire-global-uid', name: 'Free Fire Global UID' },
  { slug: 'mobile-legends-united-states', name: 'Mobile Legends (United States)' },
  { slug: 'xbox-live-gift-card', name: 'Xbox Live Gift Card' },
  { slug: 'steam-gift-card', name: 'Steam Gift Card' },
  { slug: 'roblox-loaded-account', name: 'Roblox Loaded Account' },
  { slug: 'razer-loaded-account', name: 'Razer Loaded Account' },
  { slug: 'yalla-ludo-yalla-chat', name: 'Yalla Ludo Yalla Chat' },
];

export const PUBG_UID_SCHEMA: InputSchemaFieldDto[] = [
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

export const FF_UID_SCHEMA: InputSchemaFieldDto[] = [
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

export const MLBB_SCHEMA: InputSchemaFieldDto[] = [
  {
    key: 'user_id',
    label: 'Game UID / ID',
    type: InputFieldType.NUMBER,
    required: true,
    validationRegex: '^[0-9]{5,12}$',
    isSensitive: false,
    stepOrder: 1,
  },
  {
    key: 'zone_id',
    label: 'Game Server ID',
    type: InputFieldType.NUMBER,
    required: true,
    validationRegex: '^[0-9]{4,6}$',
    isSensitive: false,
    stepOrder: 2,
  },
];

export const MAGIC_CHESS_SCHEMA: InputSchemaFieldDto[] = [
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

export const GENSHIN_SCHEMA: InputSchemaFieldDto[] = [
  {
    key: 'uid',
    label: 'Game UID / ID',
    type: InputFieldType.NUMBER,
    required: true,
    isSensitive: false,
    stepOrder: 1,
  },
  {
    key: 'server',
    label: 'Game Server / Region Name',
    type: InputFieldType.TEXT,
    required: true,
    placeholder: 'Asia',
    isSensitive: false,
    stepOrder: 2,
  },
];

export const SUPERCELL_LOGIN_SCHEMA: InputSchemaFieldDto[] = [
  {
    key: 'supercell_email',
    label: 'Supercell Mail',
    type: InputFieldType.EMAIL,
    required: true,
    isSensitive: true,
    stepOrder: 1,
  },
  {
    key: 'supercell_otp',
    label: 'OTP Code',
    type: InputFieldType.TEXT,
    required: true,
    placeholder: '6-digit verification code',
    isSensitive: true,
    stepOrder: 2,
  },
];

export const PUBG_QR_LOGIN_SCHEMA: InputSchemaFieldDto[] = [
  {
    key: 'game_name_or_uid',
    label: 'Game Name / UID',
    type: InputFieldType.TEXT,
    required: true,
    placeholder: 'e.g. PlayerName or 5123456789',
    isSensitive: false,
    stepOrder: 1,
  },
];

export const EFOOTBALL_LOGIN_SCHEMA: InputSchemaFieldDto[] = [
  {
    key: 'konami_mail',
    label: 'Konami Mail',
    type: InputFieldType.EMAIL,
    required: true,
    isSensitive: true,
    stepOrder: 1,
  },
  {
    key: 'konami_password',
    label: 'Password',
    type: InputFieldType.PASSWORD,
    required: true,
    isSensitive: true,
    stepOrder: 2,
  },
];

export const YALLA_LUDO_LOGIN_SCHEMA: InputSchemaFieldDto[] = [
  {
    key: 'game_email',
    label: 'Game Mail',
    type: InputFieldType.EMAIL,
    required: true,
    isSensitive: true,
    stepOrder: 1,
  },
  {
    key: 'game_password',
    label: 'Password',
    type: InputFieldType.PASSWORD,
    required: true,
    isSensitive: true,
    stepOrder: 2,
  },
];

export const TIKTOK_LOGIN_SCHEMA: InputSchemaFieldDto[] = [
  {
    key: 'tiktok_login',
    label: 'Username / Mail / Number',
    type: InputFieldType.TEXT,
    required: true,
    isSensitive: true,
    stepOrder: 1,
  },
  {
    key: 'tiktok_password',
    label: 'Password',
    type: InputFieldType.PASSWORD,
    required: true,
    isSensitive: true,
    stepOrder: 2,
  },
];

export const LOGIN_CREDENTIALS_SCHEMA: InputSchemaFieldDto[] = [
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
