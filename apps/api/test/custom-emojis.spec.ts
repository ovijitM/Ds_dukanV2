import { InlineKeyboard } from 'grammy';
import { withButtonIcons } from '../src/modules/notifications/button-icons';
import { describe, expect, it, vi } from 'vitest';
import { CatalogSeedService } from '../src/modules/catalog/catalog-seed.service';
import { SEED_CATEGORIES, SEED_PRODUCTS } from '../src/modules/catalog/seeds';
import { CATALOG_EMOJI_IDS, tgEmoji, UI_EMOJI_IDS, type UiEmoji } from '../src/modules/notifications/custom-emojis';
import { ProductType } from '@dsdukan/shared';
import { CUSTOMER_COPY } from '../src/modules/notifications/customer-copy';
import {
  buildPersistentMenuMarkup,
  homeMenuKeyboard,
  matchPersistentMenuAction,
  sendWithButtonIcons,
} from '../src/modules/bots/customer-bot/handlers/ui.helpers';
import {
  stripReplyMarkupCustomEmojis,
  stripTgEmojiTags,
} from '../src/modules/notifications/telegram-html.util';

describe('Custom emoji wiring', () => {
  it('uses well-formed IDs and always preserves the exact Unicode fallback', () => {
    for (const [fallback, id] of Object.entries(UI_EMOJI_IDS)) {
      expect(id).toMatch(/^\d{15,20}$/);
      expect(stripTgEmojiTags(tgEmoji(fallback as UiEmoji))).toBe(fallback);
    }
    const { flags, ...rest } = CATALOG_EMOJI_IDS;
    for (const id of [...Object.values(rest), ...Object.values(flags)]) {
      expect(id).toMatch(/^\d{15,20}$/);
    }
  });

  it('leaves only the known unmatched seed slots without a custom emoji', () => {
    const missing = [...SEED_CATEGORIES, ...SEED_PRODUCTS].filter((s) => !s.customEmojiId);
    expect(missing.map((s) => s.slug).sort()).toEqual(['8-ball-pool']);
    expect(missing.every((s) => s.fallbackEmoji.length > 0)).toBe(true);
  });

  it('shows the UC icon on the PUBG UC product, its menu button and every PUBG UC package', () => {
    const uc = CATALOG_EMOJI_IDS.pubgUc;
    const pubg = SEED_PRODUCTS.filter((p) => p.slug.startsWith('pubg'));
    expect(pubg.find((p) => p.slug === 'pubg-auto-top-up')?.customEmojiId).toBe(uc);
    const wrong = pubg
      .filter((p) => p.packages.some((pkg) => /\bUC\b/.test(pkg.name)))
      .filter((p) => (p.packageCustomEmojiId ?? p.customEmojiId) !== uc)
      .map((p) => p.slug);
    expect(wrong).toEqual([]);
    expect(JSON.stringify(buildPersistentMenuMarkup())).toContain(
      `"text":"PUBG UC ( AUTO )","icon_custom_emoji_id":"${uc}"`,
    );
  });

  it('shows gem icons on gem packages only, while passes keep the game logo', () => {
    const { clashGem, brawlGem } = CATALOG_EMOJI_IDS;
    const products = SEED_PRODUCTS.filter((p) =>
      ['brawl-stars', 'clash-of-clans', 'clash-royale'].includes(p.slug),
    );
    expect(products).toHaveLength(3);
    for (const product of products) {
      const gem = product.slug === 'brawl-stars' ? brawlGem : clashGem;
      for (const pkg of product.packages) {
        expect(pkg.customEmojiId ?? product.packageCustomEmojiId, pkg.name).toBe(
          / Gems$/.test(pkg.name) ? gem : product.customEmojiId,
        );
      }
    }
  });

  it('restores Unicode labels on menu buttons, and those labels still match their action', () => {
    const inline = stripReplyMarkupCustomEmojis({ reply_markup: homeMenuKeyboard() });
    expect(JSON.stringify(inline.extra)).toContain('🛟 Customer Support');

    const reply = stripReplyMarkupCustomEmojis({ reply_markup: buildPersistentMenuMarkup() });
    const markup = reply.extra!.reply_markup as { keyboard: Array<Array<{ text: string }>> };
    for (const { text } of markup.keyboard.flat()) {
      expect(matchPersistentMenuAction(text), text).not.toBeNull();
    }
  });

  it('shows the brand logo in product headings without changing the Unicode wording', () => {
    const params = {
      emoji: '',
      name: 'Xbox Gift (USA)',
      fulfillmentMode: 'AUTO_STOCK',
      productType: ProductType.GIFT_CARD,
    };
    const branded = CUSTOMER_COPY.productDetail({ ...params, brandEmojiId: CATALOG_EMOJI_IDS.xbox });
    expect(branded).toContain(`<tg-emoji emoji-id="${CATALOG_EMOJI_IDS.xbox}">🎁</tg-emoji>`);
    expect(stripTgEmojiTags(branded)).toBe(stripTgEmojiTags(CUSTOMER_COPY.productDetail(params)));
  });

  it('adds icons to standard action buttons only, and restores Unicode labels on fallback', () => {
    const extra = withButtonIcons({
      reply_markup: {
        inline_keyboard: [
          [
            { text: 'Home', callback_data: 'nav:home' },
            { text: 'ORD-1 — 5 USDT', callback_data: 'ord:1' },
            { text: 'Home', url: 'https://example.com' },
          ],
        ],
      },
    });
    const [home, order, link] = (
      extra!.reply_markup as unknown as { inline_keyboard: Array<Array<Record<string, unknown>>> }
    ).inline_keyboard[0]!;
    expect(home).toEqual({
      text: 'Home',
      callback_data: 'nav:home',
      icon_custom_emoji_id: UI_EMOJI_IDS['🏠'],
    });
    expect(order).not.toHaveProperty('icon_custom_emoji_id');
    expect(link).not.toHaveProperty('icon_custom_emoji_id');
    expect(JSON.stringify(stripReplyMarkupCustomEmojis(extra).extra)).toContain('"🏠 Home"');
  });

  it('retries a send with Unicode buttons when Telegram rejects the icons', async () => {
    const sent: string[] = [];
    const result = await sendWithButtonIcons(
      new InlineKeyboard().text('Home', 'nav:home'),
      async (markup) => {
        sent.push(markup.inline_keyboard[0]![0]!.text);
        if (sent.length === 1) {
          throw { error_code: 400, description: 'Bad Request: CUSTOM_EMOJI_INVALID' };
        }
        return 'ok';
      },
    );
    expect(result).toBe('ok');
    expect(sent).toEqual(['Home', '🏠 Home']);
  });

  it('re-seeding fills empty custom emojis but keeps IDs set by an admin', async () => {
    const makeModel = (existingId: string | null) => ({
      find: () => ({ select: () => ({ lean: () => ({ exec: async () => [] }) }) }),
      findOneAndUpdate: vi.fn(() => ({ exec: async () => ({ _id: 'x', customEmojiId: existingId, inputSchema: [] }) })),
      updateOne: vi.fn((_filter: unknown, _update: unknown) => ({ exec: async () => undefined })),
      updateMany: () => ({ exec: async () => undefined }),
    });
    const writtenIds = async (existingId: string | null): Promise<unknown[]> => {
      const models = [makeModel(existingId), makeModel(existingId), makeModel(existingId)];
      const service = new CatalogSeedService(
        ...(models as unknown as [never, never, never]),
        {} as never,
      );
      await service.seedDefaultTaxonomy();
      return models.flatMap((m) =>
        m.updateOne.mock.calls
          .map(([, update]) => (update as { $set: Record<string, unknown> }).$set)
          .filter((set) => 'customEmojiId' in set),
      );
    };
    expect((await writtenIds(null)).length).toBeGreaterThan(0);
    expect(await writtenIds('111')).toEqual([]);
  });
});
