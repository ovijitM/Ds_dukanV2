export interface CuratedTelegramEmojiPack {
  name: string;
  label: string;
  url: string;
  products: string;
}

/** Verified public Telegram custom emoji packs for gaming top-ups, gift cards, and digital stores. */
export const CURATED_TELEGRAM_EMOJI_PACKS: readonly CuratedTelegramEmojiPack[] = [
  {
    name: 'game_emoji_z1vert1k',
    label: 'Game Logos',
    url: 'https://t.me/addemoji/game_emoji_z1vert1k',
    products: 'PUBG, Free Fire, Mobile Legends, COD, Xbox, PSN, Steam, Roblox, Razer',
  },
  {
    name: 'AdaptiveGamesEmojiKtr',
    label: 'Adaptive Games',
    url: 'https://t.me/addemoji/AdaptiveGamesEmojiKtr',
    products: 'PUBG, Clash Royale, Brawl Stars, COD, Roblox',
  },
  {
    name: 'game_icons_Emoji',
    label: 'Game Icons',
    url: 'https://t.me/addemoji/game_icons_Emoji',
    products: 'Gift Box, Keys, Dice, Diamonds',
  },
  {
    name: 'AppleEmojiFTS',
    label: 'Apple Icons',
    url: 'https://t.me/addemoji/AppleEmojiFTS',
    products: 'Apple Gift Card, iTunes',
  },
  {
    name: 'PlayStationEmoji',
    label: 'PlayStation',
    url: 'https://t.me/addemoji/PlayStationEmoji',
    products: 'PSN Gift Card & Loaded Accounts',
  },
  {
    name: 'pubgmemoji',
    label: 'PUBG Mobile',
    url: 'https://t.me/addemoji/pubgmemoji',
    products: 'PUBG Mobile UC & Cards',
  },
  {
    name: 'clash_of_clans_emoji',
    label: 'Clash of Clans',
    url: 'https://t.me/addemoji/clash_of_clans_emoji',
    products: 'Clash of Clans',
  },
  {
    name: 'ClashRoyaleEmojiTop',
    label: 'Clash Royale',
    url: 'https://t.me/addemoji/ClashRoyaleEmojiTop',
    products: 'Clash Royale',
  },
  {
    name: 'brawlstarschto',
    label: 'Brawl Stars',
    url: 'https://t.me/addemoji/brawlstarschto',
    products: 'Brawl Stars',
  },
  {
    name: 'Steam_games_logos',
    label: 'Steam Logos',
    url: 'https://t.me/addemoji/Steam_games_logos',
    products: 'Steam Gift Cards',
  },
  {
    name: 'BrandsEmoji',
    label: 'Brands',
    url: 'https://t.me/addemoji/BrandsEmoji',
    products: 'Apple, Xbox, Steam, Razer, PlayStation',
  },
] as const;

/** Verified Telegram custom_emoji_id defaults mapped by category slug. */
export const DEFAULT_CATEGORY_CUSTOM_EMOJI_IDS: Readonly<Record<string, string>> = {
  // Root Discover Products categories
  'game-top-up': '5343864142941955337', // Game Emoji — Animated Gamepad
  'voucher-products': '5332417977788681275', // Game Icons — Key / Voucher
  'gift-cards': '5334586635625450597', // Game Icons — Gift Box
  'loaded-accounts': '5026240616934147222', // Gold Crown
  'supercell-login-top-up': '5472135617569636573', // Supercell Crown Shield
  'login-game-top-up': '5472028771668214424', // Adaptive Games Emoji — Gamepad

  // Game Top-Up sub-categories
  'pubg-mobile-top-up': '5344059671328105373', // PUBG Animated Helmet Logo
  'free-fire-top-up': '5343548866572625500', // Free Fire Animated Logo
  'mobile-legends': '5343872247545241144', // Mobile Legends Animated Logo
  'delta-force': '5343650665887475374', // Tactical Shooter Logo
  'arena-breakout': '5472028771668214424', // Gamepad Icon
  'arena-breakout-infinite': '5472028771668214424', // Gamepad Icon
  'honor-of-kings': '5026240616934147222', // Gold Crown
  'telegram-stars': '5026300673461847708', // Gold Star / Emblem
  'telegram-subscription-username': '5334696226010973598', // Blue Diamond Gem
  '8-ball-pool': '5334633936100280734', // Game Icon
  'genshin-impact': '5334696226010973598', // Blue Diamond Gem
  'magic-chess-go-go': '5343872247545241144', // MLBB / Magic Chess
};

/** Verified Telegram custom_emoji_id defaults mapped by product slug. */
export const DEFAULT_PRODUCT_CUSTOM_EMOJI_IDS: Readonly<Record<string, string>> = {
  // PUBG Mobile Top-Up methods
  'pubg-auto-top-up': '5344059671328105373', // PUBG Animated Helmet Logo (game_emoji_z1vert1k)
  'pubg-cn-web': '5472221731663922088', // PUBG Logo (AdaptiveGamesEmojiKtr)
  'pubg-card': '5296781453017751643', // PUBG Static Logo
  'pubg-subscription': '5026240616934147222', // Gold Crown
  'pubg-wow-token': '5334586635625450597', // Gift Box / Token

  // Free Fire Top-Up methods
  'free-fire-bd': '5343548866572625500', // Free Fire Animated Logo (game_emoji_z1vert1k)
  'free-fire-global-uid': '5296743159089340369', // Garena Free Fire Static Logo

  // Mobile Legends methods
  'mobile-legends-myanmar': '5343872247545241144', // Mobile Legends Animated Logo (game_emoji_z1vert1k)
  'mobile-legends-global': '5343872247545241144', // Mobile Legends Animated Logo (game_emoji_z1vert1k)

  // Other Game Top-Up methods
  'delta-force-uid': '5343650665887475374',
  'arena-breakout-uid': '5472028771668214424',
  'arena-breakout-infinite-uid': '5472028771668214424',
  'honor-of-kings-uid': '5026240616934147222',
  'telegram-stars-username': '5026300673461847708',
  'telegram-premium-username': '5334696226010973598',
  '8-ball-pool-uid': '5334633936100280734',
  'genshin-impact-uid': '5334696226010973598',
  'magic-chess-go-go-uid': '5343872247545241144',

  // Supercell Login Top-Up
  'clash-of-clans': '5472135617569636573', // Supercell Crown Shield (AdaptiveGamesEmojiKtr)
  'clash-royale': '5472135617569636573', // Clash Royale Crown Shield (AdaptiveGamesEmojiKtr)
  'brawl-stars': '5472316104980317397', // Brawl Stars Skull Logo (AdaptiveGamesEmojiKtr)

  // Login Game Top-Up
  'call-of-duty-mobile': '5343650665887475374', // Call of Duty Animated Logo (game_emoji_z1vert1k)
  'yalla-ludo-mail-login': '5334633936100280734', // Dice Icon (game_icons_Emoji)
  'yalla-ludo-yalla-chat': '5334633936100280734', // Dice Icon (game_icons_Emoji)

  // Voucher Products
  'pubg-game-keys': '5472221731663922088', // PUBG Logo (AdaptiveGamesEmojiKtr)
  'free-fire-mena': '5296743159089340369', // Garena Free Fire Static Logo
  'free-fire-uc-bd': '5343548866572625500', // Free Fire Animated Logo (game_emoji_z1vert1k)
  'yalla-ludo-diamonds': '5334696226010973598', // Blue Diamond Gem (game_icons_Emoji)
  'yalla-ludo-gold': '5026300673461847708', // Gold Emblem

  // Gift Cards
  'apple-gift-card': '5219708621373324203', // Apple Logo
  'xbox-gift-card': '5343951755979825533', // Xbox Animated Logo (game_emoji_z1vert1k)
  'psn-gift-card': '5344043500776235427', // PlayStation Animated Logo (game_emoji_z1vert1k)
  'roblox-gift-card': '5343942959886803825', // Roblox Animated Logo (game_emoji_z1vert1k)
  'xbox-live-gift-card': '4994860696811340400', // Xbox Green Logo
  'steam-gift-card': '5341782720185936489', // Steam Animated Logo (game_emoji_z1vert1k)
  'razer-gold-gift-card': '5343900680228742105', // Razer Animated Logo (game_emoji_z1vert1k)

  // Loaded Accounts
  'itunes-loaded-account': '5064384191425151763', // Apple Music / iTunes Logo
  'xbox-loaded-account': '5294314788875149685', // Xbox Static Logo
  'psn-loaded-account': '5454228369904247008', // PlayStation Static Logo
  'roblox-loaded-account': '5472379438568063387', // Roblox Square Logo (AdaptiveGamesEmojiKtr)
  'razer-loaded-account': '5296322247999365132', // Razer Static Logo
};
