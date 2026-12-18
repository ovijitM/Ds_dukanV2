export interface GroupRoutingRule {
  displayName: string;
  targetKind: 'product' | 'category';
  targetSlug: string;
  aliases: readonly string[];
}

export function normalizeGroupTitle(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Default fulfillment group title -> catalog routing rules (one group = one dedicated Order Bot).
 * Includes exact group titles from Telegram (including common spelling variants) so adding an
 * Order Bot or running /bind automatically binds the group to the right product or category.
 */
export const DEFAULT_GROUP_ROUTING_RULES: readonly GroupRoutingRule[] = [
  // PUBG Mobile per-variant groups
  {
    displayName: 'PUBG CN Web / Razer',
    targetKind: 'product',
    targetSlug: 'pubg-cn-web',
    aliases: ['pubg cn web razer', 'pubg cn web', 'pubg cn', 'pubg razer'],
  },
  {
    displayName: 'PUBG Via Card',
    targetKind: 'product',
    targetSlug: 'pubg-card',
    aliases: ['pubg via card', 'pubg card'],
  },
  {
    displayName: 'PUBG Subscription',
    targetKind: 'product',
    targetSlug: 'pubg-subscription',
    aliases: ['pubg subscription', 'pubg sub'],
  },
  {
    displayName: 'PUBG WOW Token',
    targetKind: 'product',
    targetSlug: 'pubg-wow-token',
    aliases: ['pubg wow token', 'pubg wow'],
  },

  // Game Top-Up category groups
  {
    displayName: 'Free Fire Top-Up',
    targetKind: 'category',
    targetSlug: 'free-fire-top-up',
    aliases: ['free fire top up', 'free fire topup', 'free fire'],
  },
  {
    displayName: 'Mobile Legends',
    targetKind: 'category',
    targetSlug: 'mobile-legends',
    aliases: ['mobile legends', 'mobile legends top up', 'mobile legends topup', 'mlbb'],
  },
  {
    displayName: 'Delta Force',
    targetKind: 'category',
    targetSlug: 'delta-force',
    aliases: ['delta force', 'deltra force', 'delta force top up', 'delta force topup'],
  },
  {
    displayName: 'Arena Breakout',
    targetKind: 'category',
    targetSlug: 'arena-breakout',
    aliases: ['arena breakout', 'arena breakout top up', 'arena breakout topup'],
  },
  {
    displayName: 'Arena Breakout Infinite',
    targetKind: 'category',
    targetSlug: 'arena-breakout-infinite',
    aliases: ['arena breakout infinite', 'arena breakout infinite top up', 'arena breakout infinite topup'],
  },
  {
    displayName: 'Honor of Kings',
    targetKind: 'category',
    targetSlug: 'honor-of-kings',
    aliases: ['honor of kings', 'honer of kings', 'honor of king', 'honer of king', 'hok'],
  },
  {
    displayName: 'Telegram Items',
    targetKind: 'category',
    targetSlug: 'telegram-items',
    aliases: ['telegram items', 'telegram iteams', 'teligram iteams', 'teligram items'],
  },
  {
    displayName: '8 Ball Pool',
    targetKind: 'category',
    targetSlug: '8-ball-pool',
    aliases: ['8 ball pool', '8ball pool'],
  },
  {
    displayName: 'Genshin Impact',
    targetKind: 'category',
    targetSlug: 'genshin-impact',
    aliases: ['genshin impact', 'genshin'],
  },
  {
    displayName: 'Magic Chess: Go Go',
    targetKind: 'category',
    targetSlug: 'magic-chess-go-go',
    aliases: ['magic chess go go', 'magin chess go go', 'magic chess gogo', 'magin chess gogo', 'magic chess'],
  },
  {
    displayName: 'Whiteout Survival',
    targetKind: 'category',
    targetSlug: 'whiteout-survival',
    aliases: ['whiteout survival', 'whiteout'],
  },

  // Supercell & Login Top-Up category groups
  {
    displayName: 'Supercell Login Top-Up',
    targetKind: 'category',
    targetSlug: 'supercell-login-top-up',
    aliases: ['supercell login top up', 'supercell login topup', 'supercell login', 'supercell'],
  },
  {
    displayName: 'PUBG Mobile Login QR',
    targetKind: 'category',
    targetSlug: 'login-pubg-mobile',
    aliases: ['pubg mobile login qr', 'pubg mobile login', 'pubg login qr', 'pubg login'],
  },
  {
    displayName: 'eFootball Top-Up',
    targetKind: 'category',
    targetSlug: 'login-efootball',
    aliases: ['efootball top up', 'efootball topup', 'efootball login', 'efootball'],
  },
  {
    displayName: 'Yalla Ludo Login',
    targetKind: 'category',
    targetSlug: 'login-yalla-ludo',
    aliases: ['yalla ludo login', 'yalla ludu login', 'yalla ludo', 'yalla ludu'],
  },
  {
    displayName: 'Call of Duty Login',
    targetKind: 'category',
    targetSlug: 'login-call-of-duty',
    aliases: ['call of duty login', 'call of duty', 'codm login', 'cod login'],
  },
  {
    displayName: 'TikTok Coin Login',
    targetKind: 'category',
    targetSlug: 'login-tiktok-coins',
    aliases: ['tiktok coin login', 'tiktok coins login', 'tiktok coins', 'tiktok coin', 'tiktok login'],
  },
];

const RULE_BY_ALIAS = new Map<string, GroupRoutingRule>();
for (const rule of DEFAULT_GROUP_ROUTING_RULES) {
  for (const alias of rule.aliases) {
    RULE_BY_ALIAS.set(normalizeGroupTitle(alias), rule);
  }
}

export function matchGroupRoutingRule(chatTitle: string): GroupRoutingRule | null {
  const normalized = normalizeGroupTitle(chatTitle);
  if (!normalized) return null;
  return RULE_BY_ALIAS.get(normalized) ?? null;
}
