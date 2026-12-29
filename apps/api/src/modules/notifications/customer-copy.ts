import { tgEmoji, type UiEmoji } from './custom-emojis';
import {
  DepositExceptionCode,
  DepositMethod,
  FulfillmentMode,
  LoadedAccountPayload,
  ProductType,
  getLoadedAccountWarrantyHours,
  parseLoadedAccountPayload,
} from '@dsdukan/shared';
import { escapeHtml, renderEmojiTag } from './telegram-html.util';

const DIVIDER = '━━━━━━━━━━━━━━';

function formatDeliveredItem(item: string): string {
  const escaped = escapeHtml(item);
  return item.includes('\n') ? `<pre>${escaped}</pre>` : `<code>${escaped}</code>`;
}

function formatDepositMethodLabel(method: DepositMethod | string): string {
  switch (method) {
    case DepositMethod.BINANCE_PAY_RO:
      return 'Binance Pay';
    case DepositMethod.BYBIT_PAY_RO:
      return 'Bybit Pay';
    case DepositMethod.BEP20_USDT:
      return 'BEP-20 (BSC USDT)';
    default:
      return method;
  }
}

function formatFulfillmentLabel(mode: string): string {
  switch (mode) {
    case FulfillmentMode.AUTO_STOCK:
      return 'Instant Delivery';
    case FulfillmentMode.AUTO_API:
      return 'Auto Top-Up';
    case FulfillmentMode.MANUAL_GROUP:
      return 'Fast Delivery';
    default:
      return mode;
  }
}

export function formatDisplayUsdt(raw: string): string {
  const num = Number(raw);
  if (!Number.isFinite(num)) return raw;
  const fixed4 = num.toFixed(4);
  return fixed4.endsWith('00') ? num.toFixed(2) : fixed4.replace(/0+$/, '');
}

function formatLoadedAccountHtmlBlock(payload: LoadedAccountPayload): string {
  switch (payload.__loadedAccount) {
    case 'itunes':
      return [
        `<b>iCloud Mail :</b> <code>${escapeHtml(payload.email)}</code>`,
        '',
        `<b>Password  :</b> <code>${escapeHtml(payload.password)}</code>`,
        '',
        `<b>Code Collect Link :</b> ${escapeHtml(payload.codeCollectLink)}`,
      ].join('\n');
    case 'xbox':
      if (payload.details) {
        return escapeHtml(payload.details);
      }
      return [
        `<b>Email :</b> <code>${escapeHtml(payload.email ?? '')}</code>`,
        '',
        `<b>Password :</b> <code>${escapeHtml(payload.password ?? '')}</code>`,
        '',
        `<b>2nd Mail Login Link :</b> ${escapeHtml(payload.secondMailLink ?? '')}`,
      ].join('\n');
    case 'psn':
      if (payload.details) {
        return escapeHtml(payload.details);
      }
      return [
        `<b>Email :</b> <code>${escapeHtml(payload.email ?? '')}</code>`,
        '',
        `<b>Verification Key :</b> <code>${escapeHtml(payload.verificationKey ?? '')}</code>`,
      ].join('\n');
  }
}

export const CUSTOMER_COPY = {
  welcome(params: {
    firstName?: string | null;
    balance: string;
    referralCode: string;
    referredByApplied?: boolean;
  }): string {
    const name = params.firstName?.trim() ? escapeHtml(params.firstName.trim()) : 'there';
    const lines = [
      `<b>Welcome to DS Dukan Pro, ${name}</b>`,
      '━━━━━━━━━━━━━━━━━━━━━━',
      `<b>Balance:</b> <code>${escapeHtml(params.balance)} USDT</code>`,
      `<b>Referral Code:</b> <code>${escapeHtml(params.referralCode)}</code>`,
    ];
    if (params.referredByApplied) {
      lines.push('Referral code linked to your account.');
    }
    lines.push('', 'Browse instant top-ups, manage your wallet, or track orders below.');
    return lines.join('\n');
  },

  channelSubscriptionRequired(params: { channelLabel: string; channelUrl: string }): string {
    return [
      '📢 <b>Join Our Official Channel First</b>',
      DIVIDER,
      'To use <b>DS Dukan Pro Bot</b>, please join our official Telegram channel first:',
      `👉 <a href="${escapeHtml(params.channelUrl)}">${escapeHtml(params.channelLabel)}</a>`,
      '',
      'After joining, tap <b>✅ I\'ve Joined</b> below to unlock full bot access.',
    ].join('\n');
  },

  maintenance(message?: string | null): string {
    const text = message?.trim()
      ? escapeHtml(message.trim())
      : 'Store is temporarily under maintenance. Please check back shortly.';
    return `<b>Maintenance Notice</b>\n\n${text}`;
  },

  restricted(reason?: string | null): string {
    const base =
      '<b>Account Restricted</b>\n\nYour account is currently unable to place orders or deposits.';
    if (reason?.trim()) {
      return `${base}\n<b>Reason:</b> ${escapeHtml(reason.trim())}`;
    }
    return base;
  },

  catalogRoot(balance: string): string {
    return [
      '<b>Discover Products</b>',
      `<b>Balance:</b> <code>${escapeHtml(balance)} USDT</code>`,
      '',
      'Select a category below:',
    ].join('\n');
  },

  catalogCategory(params: {
    emoji: string;
    name: string;
    slug?: string | null;
    parentName?: string | null;
    parentSlug?: string | null;
    hasChildren?: boolean;
    onlySubCategories?: boolean;
  }): string {
    if (params.parentSlug === 'voucher-products') {
      const heading =
        params.slug === 'voucher-pubg-mobile'
          ? 'GLOBAL PUBG MOBILE'
          : params.slug === 'voucher-free-fire'
            ? 'FREE FIRE VOUCHERS'
            : `GLOBAL ${params.name.toUpperCase()}`;
      return [
        `${tgEmoji('🌍')} <b>${escapeHtml(heading)}</b>`,
        '',
        `${tgEmoji('✅')} <b>Validity:</b> 1-Year Stockable Redeem Code`,
        '',
        `${tgEmoji('📌')} <b>Note:</b> All codes are guaranteed to be stockable for 1 year.`,
        '',
        'Select a variant below:',
      ].join('\n');
    }

    const emojiPrefix = params.emoji ? `${params.emoji} ` : '';
    const title = params.parentName
      ? `<i>${escapeHtml(params.parentName)}</i> › ${emojiPrefix}<b>${escapeHtml(params.name)}</b>`
      : `${emojiPrefix}<b>${escapeHtml(params.name)}</b>`;
    const prompt = params.onlySubCategories
      ? 'Select a game below:'
      : params.parentName
        ? 'Select a variant below:'
        : params.hasChildren
          ? 'Select a subcategory or product:'
          : 'Select a product:';
    return `${title}\n\n${prompt}`;
  },

  catalogEmpty(): string {
    return '<b>No items available in this section right now.</b>';
  },

  productDetail(params: {
    emoji: string;
    /** Brand logo shown in the heading; the Unicode fallback stays unchanged. */
    brandEmojiId?: string | null;
    name: string;
    productSlug?: string | null;
    categoryName?: string | null;
    categorySlug?: string | null;
    parentCategorySlug?: string | null;
    description?: string | null;
    fulfillmentMode: string;
    productType?: ProductType | string;
    regionLabel?: string | null;
  }): string {
    const brandEmoji = (fallback: UiEmoji): string =>
      params.brandEmojiId?.trim()
        ? renderEmojiTag(params.brandEmojiId, fallback)
        : tgEmoji(fallback);

    if (params.productType === ProductType.GIFT_CARD) {
      const regionMatch = params.name.match(/\(([^)]+)\)/);
      const region = (params.regionLabel?.trim() || regionMatch?.[1]?.trim() || 'Global');
      const strippedName = params.name.replace(/\s*\([^)]*\)\s*/g, '').trim();
      const baseTitle = /gift\s*card$/i.test(strippedName)
        ? strippedName
        : /gift$/i.test(strippedName)
          ? `${strippedName} Card`
          : `${strippedName} Gift Card`;

      const lines = [
        `<b>${escapeHtml(baseTitle.toUpperCase())} ${brandEmoji('🎁')}</b>`,
        '',
        `<b>Region :</b> ${escapeHtml(region)}`,
        '',
        '<b>Valid :</b> 1 Year Stockable Redeem Code',
        '',
        '<b>Note :</b> All code 1 year Stockable 100% Safe and Warranty',
      ];
      if (params.description?.trim() && /^coming\s+soon$/i.test(params.description.trim())) {
        lines.push('', `<i>${escapeHtml(params.description.trim())}</i>`);
      }
      lines.push('', 'Select a package:');
      return lines.join('\n');
    }

    if (params.productType === ProductType.LOADED_ACCOUNT) {
      const haystack = `${params.categorySlug ?? ''} ${params.categoryName ?? ''} ${params.name}`.toLowerCase();
      const warrantyHours = haystack.includes('xbox')
        ? 48
        : haystack.includes('psn')
          ? 72
          : 12;

      const parenRegion = params.name.match(/\(([^)]+)\)/)?.[1]?.trim();
      const tokenRegion = params.name.match(/\b(USA|AUD|SAR|UK|EUR|EURO|UAE)\b/i)?.[1]?.trim();
      const rawRegion = params.regionLabel?.trim() || parenRegion || tokenRegion || 'USA';
      const regionUpper = rawRegion.toUpperCase() === 'EURO' ? 'EUR' : rawRegion.toUpperCase();

      const flagByRegion: Record<string, UiEmoji> = {
        USA: '🇺🇸',
        AUD: '🇦🇺',
        SAR: '🇸🇦',
        UK: '🇬🇧',
        EUR: '🇪🇺',
        UAE: '🇦🇪',
      };
      const flag = flagByRegion[regionUpper];

      let title: string;
      if (haystack.includes('itunes')) {
        const prefix = params.name.match(/^\s*(9\+)\s/i)?.[1]?.toUpperCase();
        title = `${prefix ? `${prefix} ` : ''}${regionUpper}${flag ? ` ${flag}` : ''} ITUNES LOADED ACCOUNT`;
      } else if (haystack.includes('xbox')) {
        title = `XBOX ${regionUpper}${flag ? ` ${flag}` : ''} LOADED ACCOUNT`;
      } else if (haystack.includes('psn')) {
        title = `PSN ${regionUpper}${flag ? ` ${flag}` : ''} LOADED ACCOUNT`;
      } else {
        title = `${params.name.toUpperCase()}${flag ? ` ${flag}` : ''}`;
      }

      const lines = [
        `<b>${flag ? escapeHtml(title).replace(flag, tgEmoji(flag)) : escapeHtml(title)}</b>`,
        '',
        `<b>REGION :</b> ${escapeHtml(regionUpper)}`,
        '',
        `<b>${warrantyHours} Hours Warranty After Sale</b>`,
        '',
        'Please review all rules carefully before purchasing any Loaded Account.',
      ];
      if (params.description?.trim() && /^coming\s+soon$/i.test(params.description.trim())) {
        lines.push('', `<i>${escapeHtml(params.description.trim())}</i>`);
      }
      lines.push('', 'Select a package:');
      return lines.join('\n');
    }

    if (
      params.productType === ProductType.DIGITAL_STOCK &&
      Boolean(params.categorySlug?.startsWith('voucher-'))
    ) {
      const heading =
        params.categorySlug === 'voucher-pubg-mobile'
          ? 'GLOBAL PUBG MOBILE'
          : params.name.toUpperCase();
      const lines = [
        `${brandEmoji('🌍')} <b>${escapeHtml(heading)}</b>`,
        '',
        `${tgEmoji('✅')} <b>Validity:</b> 1-Year Stockable Redeem Code`,
        '',
        `${tgEmoji('📌')} <b>Note:</b> All codes are guaranteed to be stockable for 1 year.`,
      ];
      if (params.description?.trim() && /^coming\s+soon$/i.test(params.description.trim())) {
        lines.push('', `<i>${escapeHtml(params.description.trim())}</i>`);
      }
      lines.push('', 'Select a package:');
      return lines.join('\n');
    }

    if (params.productSlug === 'pubg-cn-web') {
      const lines = [
        `${brandEmoji('🎮')} <b>${escapeHtml(params.name.toUpperCase())}</b>`,
        '',
        `${tgEmoji('⏱')} <b>Delivery Time:</b> 5–10 Minutes ${tgEmoji('✅')}`,
        '',
        `${tgEmoji('📌')} <b>Note:</b> Only Done/Error, some time work slow due to high volume order, stock issue or server issue. Thank you for your patience.`,
      ];
      if (params.description?.trim() && /^coming\s+soon$/i.test(params.description.trim())) {
        lines.push('', `<i>${escapeHtml(params.description.trim())}</i>`);
      }
      lines.push('', 'Select a package:');
      return lines.join('\n');
    }

    if (params.parentCategorySlug === 'game-top-up' || params.categorySlug === 'game-top-up') {
      const isAutoApi = params.fulfillmentMode === FulfillmentMode.AUTO_API;
      const lines = [
        `${brandEmoji('🎮')} <b>${escapeHtml(params.name.toUpperCase())}</b>`,
        '',
        isAutoApi
          ? `${tgEmoji('⚡')} <b>Delivery Time:</b> Instant (Auto Top-Up)`
          : `${tgEmoji('⏱')} <b>Delivery Time:</b> 5–20 Minutes`,
        '',
        `${tgEmoji('✅')} <b>100% Legit Products with Warranty.</b>`,
        '',
        isAutoApi
          ? `${tgEmoji('📌')} <b>Note:</b> Automated instant delivery right after confirmation. Rarely delayed during game server maintenance.`
          : `${tgEmoji('📌')} <b>Note:</b> Delivery may occasionally be delayed due to stock availability, server issues, or high order volume. Thank you for your patience and understanding!`,
      ];
      if (params.description?.trim() && /^coming\s+soon$/i.test(params.description.trim())) {
        lines.push('', `<i>${escapeHtml(params.description.trim())}</i>`);
      }
      lines.push('', 'Select a package:');
      return lines.join('\n');
    }

    if (
      params.categorySlug === 'supercell-login-top-up' ||
      params.parentCategorySlug === 'supercell-login-top-up'
    ) {
      const baseTitle = /top-?up$/i.test(params.name.trim())
        ? params.name.trim()
        : `${params.name.trim()} Top-Up`;
      const lines = [
        `${brandEmoji('🎮')} <b>${escapeHtml(baseTitle.toUpperCase())}</b>`,
        '',
        `${tgEmoji('⏱')} <b>Processing Time:</b> 5 Minutes – 2 Hours`,
        '',
        `${tgEmoji('📱')} <b>Method:</b> Google / iOS`,
        '',
        `${tgEmoji('✅')} <b>100% Safe &amp; Guaranteed Service.</b>`,
        '',
        `${tgEmoji('📌')} <b>Note:</b> Provide the correct Supercell ID email and OTP. Generate the OTP yourself and send it to us without logging in.`,
      ];
      if (params.description?.trim() && /^coming\s+soon$/i.test(params.description.trim())) {
        lines.push('', `<i>${escapeHtml(params.description.trim())}</i>`);
      }
      lines.push('', 'Select a package:');
      return lines.join('\n');
    }

    if (params.categorySlug === 'login-pubg-mobile') {
      const lines = [
        `${brandEmoji('🎮')} <b>PUBG MOBILE – QR LOGIN</b>`,
        '',
        `${tgEmoji('🔐')} <b>Login Method:</b> QR Code`,
        '',
        `${tgEmoji('⚠️')} <b>Important Notice:</b>`,
        '',
        '• Scan the QR code within 3 minutes.',
        '• After 3 minutes, the QR code will automatically be reassigned to another customer.',
        '• Please keep your client ready before placing an order.',
      ];
      if (params.description?.trim() && /^coming\s+soon$/i.test(params.description.trim())) {
        lines.push('', `<i>${escapeHtml(params.description.trim())}</i>`);
      }
      lines.push('', 'Select a package:');
      return lines.join('\n');
    }

    if (params.categorySlug === 'login-efootball') {
      const isAndroid = /android/i.test(params.name);
      const methodLabel = isAndroid ? 'Android' : 'iOS';
      const lines = [
        `${tgEmoji('⚽')} <b>eFOOTBALL LOGIN (${escapeHtml(methodLabel)})</b>`,
        '',
        `${tgEmoji('📱')} <b>Method:</b> ${escapeHtml(methodLabel)}`,
        '',
        `${tgEmoji('📌')} <b>Important Notice:</b>`,
        '',
        '• Provide the correct KONAMI ID email and password.',
        '• Submit the verification code within 3 minutes to avoid login delays.',
      ];
      if (params.description?.trim() && /^coming\s+soon$/i.test(params.description.trim())) {
        lines.push('', `<i>${escapeHtml(params.description.trim())}</i>`);
      }
      lines.push('', 'Select a package:');
      return lines.join('\n');
    }

    if (params.categorySlug === 'login-yalla-ludo') {
      const methodLabel = /huawei/i.test(params.name) ? 'HUAWEI LOGIN' : 'GOOGLE LOGIN';
      const lines = [
        `${brandEmoji('🎮')} <b>YALLA LUDO – ${escapeHtml(methodLabel)}</b>`,
        '',
        `${tgEmoji('⏳')} <b>Delivery Time:</b> 5–20 Minutes`,
        '',
        `${tgEmoji('🛡')} <b>100% Safe &amp; Guaranteed Service</b>`,
        '',
        `${tgEmoji('⚠️')} Delivery may occasionally be delayed due to stock availability or staff-related issues.`,
      ];
      if (params.description?.trim() && /^coming\s+soon$/i.test(params.description.trim())) {
        lines.push('', `<i>${escapeHtml(params.description.trim())}</i>`);
      }
      lines.push('', 'Select a package:');
      return lines.join('\n');
    }

    if (params.categorySlug === 'login-tiktok-coins') {
      const lines = [
        `${tgEmoji('🎵')} <b>TIKTOK COINS – LOGIN</b>`,
        '',
        `${tgEmoji('⏳')} <b>Processing Time:</b> 5–15 Minutes (Maximum).`,
        '',
        `${tgEmoji('⚠️')} Processing may occasionally take longer due to login-related issues.`,
        '',
        `${tgEmoji('📌')} <b>IMPORTANT NOTE:</b>`,
        '',
        '• Make sure to provide the correct login information.',
        '• Double-check your login credentials before submitting your order.',
      ];
      if (params.description?.trim() && /^coming\s+soon$/i.test(params.description.trim())) {
        lines.push('', `<i>${escapeHtml(params.description.trim())}</i>`);
      }
      lines.push('', 'Select a package:');
      return lines.join('\n');
    }

    if (params.categorySlug === 'login-call-of-duty') {
      const lines = [
        `${tgEmoji('🎖️')} <b>Call of Duty Login</b>`,
        '',
        `${tgEmoji('⏱')} <b>Delivery Time :</b> 5-20 Minute`,
        '',
        `${tgEmoji('📌')} <b>Note :</b> Some time delivery 5-40 Minutes ( 100% Safe and Guaranteed )`,
      ];
      if (params.description?.trim() && /^coming\s+soon$/i.test(params.description.trim())) {
        lines.push('', `<i>${escapeHtml(params.description.trim())}</i>`);
      }
      lines.push('', 'Select a package:');
      return lines.join('\n');
    }

    const emojiPrefix = params.emoji ? `${params.emoji} ` : '';
    const title = params.categoryName
      ? `<i>${escapeHtml(params.categoryName)}</i> › ${emojiPrefix}<b>${escapeHtml(params.name)}</b>`
      : `${emojiPrefix}<b>${escapeHtml(params.name)}</b>`;
    const lines = [title];
    if (params.description?.trim()) {
      lines.push(escapeHtml(params.description.trim()));
    }
    lines.push(
      `<i>${escapeHtml(formatFulfillmentLabel(params.fulfillmentMode))}</i>`,
      '',
      'Select a package:',
    );
    return lines.join('\n');
  },

  packageDetail(params: {
    emoji: string;
    productName: string;
    packageName: string;
    price: string;
    minQuantity: number;
    maxQuantity: number;
    stockCount?: number;
    regionLabel?: string | null;
  }): string {
    const emojiPrefix = params.emoji ? `${params.emoji} ` : '';
    const lines = [
      `${emojiPrefix}<b>${escapeHtml(params.productName)} — ${escapeHtml(params.packageName)}</b>`,
      DIVIDER,
      `<b>Price:</b> <code>${escapeHtml(formatDisplayUsdt(params.price))} USDT</code>`,
      `<b>Qty Range:</b> ${params.minQuantity}–${params.maxQuantity}`,
    ];
    if (params.regionLabel?.trim()) {
      lines.push(`<b>Region:</b> ${escapeHtml(params.regionLabel.trim())}`);
    }
    if (typeof params.stockCount === 'number') {
      lines.push(`<b>In Stock:</b> ${params.stockCount}`);
    }
    return lines.join('\n');
  },

  shortfall(params: {
    requiredAmount: string;
    currentBalance: string;
    shortfallAmount: string;
  }): string {
    return [
      '<b>Insufficient Wallet Balance</b>',
      DIVIDER,
      `<b>Required:</b> <code>${escapeHtml(params.requiredAmount)} USDT</code>`,
      `<b>Balance:</b> <code>${escapeHtml(params.currentBalance)} USDT</code>`,
      `<b>Shortfall:</b> <code>${escapeHtml(params.shortfallAmount)} USDT</code>`,
      '',
      'Top up your wallet to continue.',
    ].join('\n');
  },

  checkoutConfirm(params: {
    productName: string;
    packageName: string;
    quantity: number;
    unitPrice: string;
    totalAmount: string;
    balanceBefore: string;
    balanceAfter: string;
    customerInputs?: Record<string, string>;
  }): string {
    const pkgText =
      params.quantity > 1
        ? `${escapeHtml(params.packageName)} (x${params.quantity})`
        : escapeHtml(params.packageName);
    const lines = [
      '<b>Confirm Order</b>',
      DIVIDER,
      `<b>Product:</b> ${escapeHtml(params.productName)}`,
      `<b>Package:</b> ${pkgText}`,
      `<b>Total:</b> <code>${escapeHtml(params.totalAmount)} USDT</code>`,
      `<b>Balance After:</b> <code>${escapeHtml(params.balanceAfter)} USDT</code>`,
    ];
    const entries = Object.entries(params.customerInputs ?? {});
    if (entries.length > 0) {
      lines.push('');
      for (const [key, val] of entries) {
        lines.push(`<b>${escapeHtml(key)}:</b> <code>${escapeHtml(val)}</code>`);
      }
    }
    return lines.join('\n');
  },

  orderReceiptDelivered(params: {
    orderCode: string;
    productName: string;
    packageName: string;
    quantity: number;
    totalAmount: string;
    deliveredItems: string[];
    playerUid?: string | null;
    playerName?: string | null;
  }): string {
    const parsedLoaded = params.deliveredItems
      .map((item) => parseLoadedAccountPayload(item))
      .filter((item): item is LoadedAccountPayload => item !== null);

    if (parsedLoaded.length > 0 && parsedLoaded.length === params.deliveredItems.length) {
      const warrantyHours = getLoadedAccountWarrantyHours(parsedLoaded[0]!.__loadedAccount);
      const headerPkg =
        params.quantity > 1
          ? `${escapeHtml(params.packageName)} (x${params.quantity})`
          : escapeHtml(params.packageName);
      const lines = [
        `<b>Your Order Delivery ${tgEmoji('✅')}</b>`,
        '',
        `<b>${headerPkg}</b>`,
        '',
        `${tgEmoji('⚠️')} <b>${warrantyHours} Hour's Warranty</b>`,
      ];
      for (let i = 0; i < parsedLoaded.length; i += 1) {
        if (parsedLoaded.length > 1) {
          lines.push('', `<b>Account #${i + 1}</b>`);
        }
        lines.push('', formatLoadedAccountHtmlBlock(parsedLoaded[i]!));
      }
      return lines.join('\n');
    }

    const pkgText =
      params.quantity > 1
        ? `${escapeHtml(params.packageName)} (x${params.quantity})`
        : escapeHtml(params.packageName);
    const lines = [
      '<b>Order Delivered</b>',
      DIVIDER,
      `<b>Order:</b> <code>${escapeHtml(params.orderCode)}</code>`,
      `<b>Product:</b> ${escapeHtml(params.productName)}`,
      ...(params.playerUid?.trim()
        ? [`<b>Player UID:</b> <code>${escapeHtml(params.playerUid.trim())}</code>`]
        : []),
      ...(params.playerName?.trim()
        ? [`<b>Player Name:</b> ${escapeHtml(params.playerName.trim())}`]
        : []),
      `<b>Package:</b> ${pkgText}`,
      `<b>Total Paid:</b> <code>${escapeHtml(params.totalAmount)} USDT</code>`,
    ];
    if (params.deliveredItems.length > 0) {
      lines.push('', '<b>Delivered Items:</b>');
      for (let i = 0; i < params.deliveredItems.length; i += 1) {
        lines.push(`${i + 1}. ${formatDeliveredItem(params.deliveredItems[i]!)}`);
      }
    }
    return lines.join('\n');
  },

  orderProcessing(params: {
    orderCode: string;
    productName: string;
    packageName: string;
    note?: string;
  }): string {
    return [
      '<b>Order Processing</b>',
      DIVIDER,
      `<b>Order:</b> <code>${escapeHtml(params.orderCode)}</code>`,
      `<b>Product:</b> ${escapeHtml(params.productName)}`,
      `<b>Package:</b> ${escapeHtml(params.packageName)}`,
      `<b>Status:</b> Processing`,
      '',
      escapeHtml(params.note?.trim() || 'Your order is now being processed.'),
    ].join('\n');
  },

  orderQueuedManual(params: {
    orderCode: string;
    productName: string;
    packageName: string;
    note?: string;
  }): string {
    return [
      '<b>Order Queued</b>',
      DIVIDER,
      `<b>Order:</b> <code>${escapeHtml(params.orderCode)}</code>`,
      `<b>Product:</b> ${escapeHtml(params.productName)}`,
      `<b>Package:</b> ${escapeHtml(params.packageName)}`,
      `<b>Status:</b> Queued`,
      '',
      escapeHtml(params.note?.trim() || 'Your order is in queue and will be processed shortly.'),
    ].join('\n');
  },

  orderApiFailedRefunded(params: { orderCode: string; reason: string }): string {
    return [
      '<b>Order Failed — Refunded</b>',
      DIVIDER,
      `<b>Order:</b> <code>${escapeHtml(params.orderCode)}</code>`,
      `<b>Reason:</b> ${escapeHtml(params.reason)}`,
      '',
      'Amount returned to your wallet.',
    ].join('\n');
  },

  orderOtpRequested(params: { orderCode: string; prompt: string }): string {
    return [
      `<b>Action Required — ${escapeHtml(params.orderCode)}</b>`,
      DIVIDER,
      escapeHtml(params.prompt),
    ].join('\n');
  },

  orderOtpReminder(params: { orderCode: string }): string {
    return `<b>Reminder — ${escapeHtml(params.orderCode)}</b>\n\nStill waiting for your requested information.`;
  },

  orderOtpTimedOut(params: { orderCode: string }): string {
    return `<b>Request Expired — ${escapeHtml(params.orderCode)}</b>\n\nPlease contact support if you still need help.`;
  },

  supportTicketCreated(params: { ticketCode: string }): string {
    return [
      `<b>Ticket Created:</b> <code>${escapeHtml(params.ticketCode)}</code>`,
      '',
      'Reply here anytime to add more details, or message our support admin directly: <b>@dssupportadmin</b>',
    ].join('\n');
  },

  supportStaffReplied(params: { ticketCode: string; message: string }): string {
    return `<b>Support Reply — ${escapeHtml(params.ticketCode)}</b>\n${DIVIDER}\n${escapeHtml(params.message)}`;
  },

  supportStatusUpdated(params: { ticketCode: string; status: string }): string {
    return `<b>Ticket Update:</b> <code>${escapeHtml(params.ticketCode)}</code> is now <b>${escapeHtml(params.status)}</b>.`;
  },

  orderRefunded(params: {
    orderCode: string;
    refundAmount: string;
    newBalance: string;
    reason: string;
    isPartial?: boolean;
  }): string {
    const title = params.isPartial
      ? '<b>Order Partially Refunded</b>'
      : '<b>Order Refunded</b>';
    return [
      title,
      DIVIDER,
      `<b>Order:</b> <code>${escapeHtml(params.orderCode)}</code>`,
      `<b>Refunded:</b> <code>${escapeHtml(params.refundAmount)} USDT</code>`,
      `<b>New Balance:</b> <code>${escapeHtml(params.newBalance)} USDT</code>`,
      `<b>Reason:</b> ${escapeHtml(params.reason)}`,
    ].join('\n');
  },

  orderRejectedNoRefund(params: { orderCode: string; reason: string }): string {
    return [
      '<b>Order Rejected (No Refund)</b>',
      DIVIDER,
      `<b>Order:</b> <code>${escapeHtml(params.orderCode)}</code>`,
      `<b>Reason:</b> ${escapeHtml(params.reason)}`,
    ].join('\n');
  },

  referralCommissionPending(params: {
    orderCode: string;
    commissionAmount: string;
    ratePct?: number | null;
    tierName?: string | null;
    pendingTotal?: string | null;
  }): string {
    const rateLabel =
      params.ratePct && params.ratePct > 0
        ? params.tierName
          ? `${params.ratePct}% – ${escapeHtml(params.tierName)}`
          : `${params.ratePct}%`
        : 'Tiered';
    const lines = [
      `${tgEmoji('⏳')} <b>Referral Reward Pending (${rateLabel})</b>`,
      DIVIDER,
      `<b>Order:</b> <code>${escapeHtml(params.orderCode)}</code>`,
      `<b>Commission:</b> <code>+${escapeHtml(params.commissionAmount)} USDT</code>`,
      `<b>Status:</b> Pending (Weekly Distribution)`,
    ];
    if (params.pendingTotal) {
      lines.push(`<b>Total Pending:</b> <code>${escapeHtml(params.pendingTotal)} USDT</code>`);
    }
    lines.push('', 'Rewards are automatically credited to your wallet during the weekly payout (Mondays 00:00 UTC).');
    return lines.join('\n');
  },

  referralWeeklyPayoutCredited(params: {
    totalAmount: string;
    orderCount: number;
    newBalance: string;
    batchCode: string;
  }): string {
    return [
      `${tgEmoji('🎉')} <b>Weekly Referral Payout Credited</b>`,
      DIVIDER,
      `<b>Payout Batch:</b> <code>${escapeHtml(params.batchCode)}</code>`,
      `<b>Orders Settled:</b> ${params.orderCount}`,
      `<b>Credited:</b> <code>+${escapeHtml(params.totalAmount)} USDT</code>`,
      `<b>New Balance:</b> <code>${escapeHtml(params.newBalance)} USDT</code>`,
    ].join('\n');
  },

  referralCommissionEarned(params: {
    orderCode: string;
    commissionAmount: string;
    ratePct?: number | null;
    tierName?: string | null;
    newBalance?: string | null;
  }): string {
    const rateLabel =
      params.ratePct && params.ratePct > 0
        ? params.tierName
          ? `${params.ratePct}% – ${escapeHtml(params.tierName)}`
          : `${params.ratePct}%`
        : 'Tiered';
    const lines = [
      `<b>Referral Reward (${rateLabel})</b>`,
      DIVIDER,
      `<b>Order:</b> <code>${escapeHtml(params.orderCode)}</code>`,
      `<b>Commission:</b> <code>+${escapeHtml(params.commissionAmount)} USDT</code>`,
    ];
    if (params.newBalance) {
      lines.push(`<b>New Balance:</b> <code>${escapeHtml(params.newBalance)} USDT</code>`);
    }
    return lines.join('\n');
  },

  referralCommissionClawedBack(params: {
    orderCode: string;
    clawbackAmount: string;
    newBalance?: string | null;
  }): string {
    const lines = [
      '<b>Referral Reward Reversed</b>',
      DIVIDER,
      `<b>Order:</b> <code>${escapeHtml(params.orderCode)}</code>`,
      `<b>Reversed:</b> <code>-${escapeHtml(params.clawbackAmount)} USDT</code>`,
    ];
    if (params.newBalance) {
      lines.push(`<b>New Balance:</b> <code>${escapeHtml(params.newBalance)} USDT</code>`);
    }
    return lines.join('\n');
  },

  adminWalletAdjusted(params: {
    direction: 'CREDIT' | 'DEBIT';
    amount: string;
    balanceAfter: string;
    note: string;
    txCode?: string;
  }): string {
    const isCredit = params.direction === 'CREDIT';
    const title = isCredit ? '<b>Wallet Credited</b>' : '<b>Wallet Debited</b>';
    const sign = isCredit ? '+' : '-';
    const lines = [
      title,
      DIVIDER,
      `<b>Amount:</b> <code>${sign}${escapeHtml(params.amount)} USDT</code>`,
      `<b>Balance:</b> <code>${escapeHtml(params.balanceAfter)} USDT</code>`,
      `<b>Note:</b> ${escapeHtml(params.note)}`,
    ];
    if (params.txCode) {
      lines.push(`<b>Ref:</b> <code>${escapeHtml(params.txCode)}</code>`);
    }
    return lines.join('\n');
  },

  depositCredited(params: {
    depositCode: string;
    method: DepositMethod | string;
    creditedAmount: string;
    newBalance: string;
    txRef?: string | null;
  }): string {
    const lines = [
      '<b>Deposit Credited</b>',
      DIVIDER,
      `<b>Deposit:</b> <code>${escapeHtml(params.depositCode)}</code>`,
      `<b>Method:</b> ${escapeHtml(formatDepositMethodLabel(params.method))}`,
      `<b>Credited:</b> <code>+${escapeHtml(params.creditedAmount)} USDT</code>`,
      `<b>New Balance:</b> <code>${escapeHtml(params.newBalance)} USDT</code>`,
    ];
    if (params.txRef?.trim()) {
      lines.push(`<b>Ref:</b> <code>${escapeHtml(params.txRef.trim())}</code>`);
    }
    return lines.join('\n');
  },

  depositException(params: {
    depositCode: string;
    method: DepositMethod | string;
    exceptionCode: DepositExceptionCode | string;
    observedAmount?: string | null;
    reason: string;
  }): string {
    const lines = [
      '<b>Deposit Needs Manual Review</b>',
      DIVIDER,
      `<b>Deposit:</b> <code>${escapeHtml(params.depositCode)}</code>`,
      `<b>Method:</b> ${escapeHtml(formatDepositMethodLabel(params.method))}`,
      `<b>Code:</b> <code>${escapeHtml(params.exceptionCode)}</code>`,
    ];
    if (params.observedAmount?.trim()) {
      lines.push(`<b>Observed:</b> <code>${escapeHtml(params.observedAmount.trim())} USDT</code>`);
    }
    lines.push(
      `<b>Details:</b> ${escapeHtml(params.reason)}`,
      '',
      'Our team will review this deposit shortly.',
    );
    return lines.join('\n');
  },

  depositRejected(params: {
    depositCode: string;
    method: DepositMethod | string;
    reason: string;
  }): string {
    return [
      '<b>Deposit Closed</b>',
      DIVIDER,
      `<b>Deposit:</b> <code>${escapeHtml(params.depositCode)}</code>`,
      `<b>Method:</b> ${escapeHtml(formatDepositMethodLabel(params.method))}`,
      `<b>Reason:</b> ${escapeHtml(params.reason)}`,
    ].join('\n');
  },
} as const;
