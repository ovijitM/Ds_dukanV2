import { stripTgEmojiTags } from '../src/modules/notifications/telegram-html.util';
import {
  ProductType,
  XBOX_DEFAULT_SECOND_MAIL_LINK,
  maskLoadedAccountPayload,
  parseLoadedAccountLine,
  resolveLoadedAccountKind,
  serializeLoadedAccountPayload,
} from '@dsdukan/shared';
import { describe, expect, it } from 'vitest';
import { CUSTOMER_COPY } from '../src/modules/notifications/customer-copy';

describe('Structured Loaded Accounts Stock & Delivery', () => {
  it('resolves iTunes, Xbox, and PSN loaded account kinds only for LOADED_ACCOUNT products', () => {
    expect(
      resolveLoadedAccountKind({
        productType: ProductType.LOADED_ACCOUNT,
        slug: 'itunes-loaded-account',
        name: '9+ USA iTunes Account',
      }),
    ).toBe('itunes');
    expect(
      resolveLoadedAccountKind({
        productType: ProductType.LOADED_ACCOUNT,
        slug: 'xbox-loaded-account',
        name: 'Xbox USA Account',
      }),
    ).toBe('xbox');
    expect(
      resolveLoadedAccountKind({
        productType: ProductType.LOADED_ACCOUNT,
        slug: 'psn-loaded-account-uk',
        name: 'PSN Account (UK)',
      }),
    ).toBe('psn');
    expect(
      resolveLoadedAccountKind({
        productType: ProductType.GIFT_CARD,
        slug: 'itunes-gift-card-usa',
        name: 'iTunes Gift Card (USA)',
      }),
    ).toBeNull();
  });

  it('parses iTunes (12h), Xbox (48h + default link), and PSN (72h, no password) bulk lines', () => {
    const itunes = parseLoadedAccountLine(
      'itunes',
      'torijames682@yahoo.com | Saa112211 | https://8x-sms.com/api/public/message?key=abc',
    );
    expect(itunes.ok).toBe(true);
    if (itunes.ok) {
      expect(itunes.payload).toEqual({
        __loadedAccount: 'itunes',
        email: 'torijames682@yahoo.com',
        password: 'Saa112211',
        codeCollectLink: 'https://8x-sms.com/api/public/message?key=abc',
      });
      expect(maskLoadedAccountPayload(itunes.payload)).toBe('iTunes: tor***@yahoo.com');
    }

    const xboxDefault = parseLoadedAccountLine('xbox', 'player1@outlook.com | XbPass99');
    expect(xboxDefault.ok).toBe(true);
    if (xboxDefault.ok) {
      expect(xboxDefault.payload).toEqual({
        __loadedAccount: 'xbox',
        email: 'player1@outlook.com',
        password: 'XbPass99',
        secondMailLink: XBOX_DEFAULT_SECOND_MAIL_LINK,
      });
      expect(maskLoadedAccountPayload(xboxDefault.payload)).toBe('Xbox: pla***@outlook.com');
    }

    const psn = parseLoadedAccountLine('psn', 'psnuser@gmail.com | VKEY-9988-7766');
    expect(psn.ok).toBe(true);
    if (psn.ok) {
      expect(psn.payload).toEqual({
        __loadedAccount: 'psn',
        email: 'psnuser@gmail.com',
        verificationKey: 'VKEY-9988-7766',
      });
      expect(maskLoadedAccountPayload(psn.payload)).toBe('PSN: psn***@gmail.com');
    }
  });

  it('renders exact Telegram delivery cards for iTunes (12h), Xbox (48h), and PSN (72h)', () => {
    const itunesRaw = serializeLoadedAccountPayload({
      __loadedAccount: 'itunes',
      email: 'torijames682@yahoo.com',
      password: 'Saa112211',
      codeCollectLink: 'https://8x-sms.com/api/public/message?key=0197',
    });
    const itunesHtml = CUSTOMER_COPY.orderReceiptDelivered({
      orderCode: 'ORD-IT01',
      productName: '9+ USA iTunes Account',
      packageName: '100$ Loaded Account',
      quantity: 1,
      totalAmount: '94.0000',
      deliveredItems: [itunesRaw],
    });
    expect(stripTgEmojiTags(itunesHtml)).toContain('Your Order Delivery ✅');
    expect(itunesHtml).toContain('100$ Loaded Account');
    expect(itunesHtml).toContain("12 Hour's Warranty");
    expect(itunesHtml).toContain('iCloud Mail :');
    expect(itunesHtml).toContain('torijames682@yahoo.com');
    expect(itunesHtml).toContain('Password  :');
    expect(itunesHtml).toContain('Saa112211');
    expect(itunesHtml).toContain('Code Collect Link :');
    expect(itunesHtml).toContain('https://8x-sms.com/api/public/message?key=0197');

    const xboxRaw = serializeLoadedAccountPayload({
      __loadedAccount: 'xbox',
      email: 'xb@outlook.com',
      password: 'XboxPass1',
      secondMailLink: XBOX_DEFAULT_SECOND_MAIL_LINK,
    });
    const xboxHtml = CUSTOMER_COPY.orderReceiptDelivered({
      orderCode: 'ORD-XB01',
      productName: 'Xbox USA Account',
      packageName: '$300 USA Account',
      quantity: 1,
      totalAmount: '240.0000',
      deliveredItems: [xboxRaw],
    });
    expect(xboxHtml).toContain("48 Hour's Warranty");
    expect(xboxHtml).toContain('2nd Mail Login Link :');
    expect(xboxHtml).toContain('http://mail.hc0210.top/mail/');

    const psnRaw = serializeLoadedAccountPayload({
      __loadedAccount: 'psn',
      email: 'psn@gmail.com',
      verificationKey: 'KEY-1234',
    });
    const psnHtml = CUSTOMER_COPY.orderReceiptDelivered({
      orderCode: 'ORD-PS01',
      productName: 'PSN Account (USA)',
      packageName: '$100 PSN USA Account',
      quantity: 1,
      totalAmount: '73.0000',
      deliveredItems: [psnRaw],
    });
    expect(psnHtml).toContain("72 Hour's Warranty");
    expect(psnHtml).toContain('Verification Key :');
    expect(psnHtml).toContain('KEY-1234');
    expect(psnHtml).not.toContain('Password');
  });
});
