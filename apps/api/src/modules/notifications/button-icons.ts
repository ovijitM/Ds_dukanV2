import { CATALOG_EMOJI_IDS, UI_EMOJI_IDS, type UiEmoji } from './custom-emojis';
import { buildEmojiCallbackButton, type TelegramSendExtra } from './telegram-html.util';

type ButtonIcon = UiEmoji | { fallbackEmoji: string; customEmojiId: string };

const SHOP: ButtonIcon = { fallbackEmoji: '🎮', customEmojiId: CATALOG_EMOJI_IDS.shop };

/** Icons for the customer bot's standard action buttons, keyed by exact label. */
const ICON_BY_LABEL: Readonly<Record<string, ButtonIcon>> = {
  Home: '🏠',
  Back: '⬅️',
  'Back to Wallet': '⬅️',
  Prev: '◀️',
  Next: '▶️',
  Skip: '▶️',
  'Skip Link': '▶️',
  Cancel: '❌',
  Okay: '✅',
  'Confirm Order': '✅',
  'Scan Done': '✅',
  'QR Expired — New QR': '🔄',
  'Try Again': '🔄',
  'Discover Products': SHOP,
  'All Categories': SHOP,
  'Search Games': '🔍',
  'Search Again': '🔍',
  'Check Another': '🔎',
  'View Rules': '📜',
  'My Orders': '🧾',
  'Send Screenshot': '📎',
  Wallet: '👛',
  'Top Up Wallet': '💳',
  Methods: '💳',
  'Deposit History': '📜',
  Ledger: '📜',
  'My Refer': '👥',
  Support: '🛟',
  'My Tickets': '🎫',
  'New Ticket': '🎫',
  'New Support Ticket': '🎫',
  Reply: '✏️',
  'Link an Order': '🔗',
  'Link a Deposit': '🔗',
  'Verify by Order ID': '🔍',
  "I've Sent — Submit TxID": '✅',
  'Submit TxHash': '✅',
  'Submit Another TxHash': '✅',
};

/** Icons for action buttons whose label ends with an order or deposit code. */
const ICON_BY_PREFIX: ReadonlyArray<readonly [string, ButtonIcon]> = [
  ['Reply for #', '✏️'],
  ['Verify ', '🔍'],
  ['Submit TxID (', '✅'],
  ['Submit TxHash (', '✅'],
];

function findIcon(label: string): ButtonIcon | undefined {
  return Object.hasOwn(ICON_BY_LABEL, label)
    ? ICON_BY_LABEL[label]
    : ICON_BY_PREFIX.find(([prefix]) => label.startsWith(prefix))?.[1];
}

/**
 * Adds animated icons to standard inline buttons that have none. Labels and callbacks are unchanged;
 * the Unicode fallback is restored by the emoji fallback senders when Telegram rejects the icon.
 */
export function withButtonIcons(extra: TelegramSendExtra | undefined): TelegramSendExtra | undefined {
  const markup = extra?.reply_markup;
  if (!markup || !('inline_keyboard' in markup)) {
    return extra;
  }
  return {
    ...extra,
    reply_markup: {
      inline_keyboard: markup.inline_keyboard.map((row) =>
        row.map((button) => {
          if (!('callback_data' in button) || button.icon_custom_emoji_id) {
            return button;
          }
          const icon = findIcon(button.text);
          if (!icon) {
            return button;
          }
          const { fallbackEmoji, customEmojiId } =
            typeof icon === 'string'
              ? { fallbackEmoji: icon, customEmojiId: UI_EMOJI_IDS[icon] }
              : icon;
          return buildEmojiCallbackButton({
            text: button.text,
            callbackData: button.callback_data,
            customEmojiId,
            fallbackEmoji,
            style: button.style,
          });
        }),
      ),
    },
  };
}
