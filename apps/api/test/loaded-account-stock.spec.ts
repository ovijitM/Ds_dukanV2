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

  it('parses iTunes structured lines and freeform Xbox/PSN pasted account details', () => {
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

    const xboxRawPaste = 'Mail: player1@outlook.com\nPass: XbPass99\nBackup: 1122-3344';
    const xboxParsed = parseLoadedAccountLine('xbox', xboxRawPaste);
    expect(xboxParsed.ok).toBe(true);
    if (xboxParsed.ok) {
      expect(xboxParsed.payload).toEqual({
        __loadedAccount: 'xbox',
        details: xboxRawPaste,
      });
      expect(maskLoadedAccountPayload(xboxParsed.payload)).toBe('Xbox: pla***@outlook.com');
    }

    const psnRawPaste = 'Email: psnuser@gmail.com\nKey: VKEY-9988-7766\nRegion: USA';
    const psnParsed = parseLoadedAccountLine('psn', psnRawPaste);
    expect(psnParsed.ok).toBe(true);
    if (psnParsed.ok) {
      expect(psnParsed.payload).toEqual({
        __loadedAccount: 'psn',
        details: psnRawPaste,
      });
      expect(maskLoadedAccountPayload(psnParsed.payload)).toBe('PSN: psn***@gmail.com');
    }
  });

  it('renders iTunes structured card and verbatim Xbox (48h) / PSN (72h) account details', () => {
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

    const xboxPasted = 'Email: xb@outlook.com\nPass: XboxPass1\nLink: http://mail.hc0210.top/mail/';
    const xboxRaw = serializeLoadedAccountPayload({
      __loadedAccount: 'xbox',
      details: xboxPasted,
    });
    expect(xboxRaw).not.toContain('\n');
    const xboxHtml = CUSTOMER_COPY.orderReceiptDelivered({
      orderCode: 'ORD-XB01',
      productName: 'Xbox USA Account',
      packageName: '$300 USA Account',
      quantity: 1,
      totalAmount: '240.0000',
      deliveredItems: [xboxRaw],
    });
    expect(xboxHtml).toContain("48 Hour's Warranty");
    expect(xboxHtml).toContain(xboxPasted);

    const psnPasted = 'Email: psn@gmail.com\nVerification Key: KEY-1234\nNote: Do not change pass';
    const psnRaw = serializeLoadedAccountPayload({
      __loadedAccount: 'psn',
      details: psnPasted,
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
    expect(psnHtml).toContain(psnPasted);

    // Backward compatibility with previously stored structured Xbox items
    const legacyXboxRaw = serializeLoadedAccountPayload({
      __loadedAccount: 'xbox',
      email: 'legacy@outlook.com',
      password: 'OldPassword1',
      secondMailLink: XBOX_DEFAULT_SECOND_MAIL_LINK,
    });
    const legacyXboxHtml = CUSTOMER_COPY.orderReceiptDelivered({
      orderCode: 'ORD-XB02',
      productName: 'Xbox USA Account',
      packageName: '$300 USA Account',
      quantity: 1,
      totalAmount: '240.0000',
      deliveredItems: [legacyXboxRaw],
    });
    expect(legacyXboxHtml).toContain('2nd Mail Login Link :');
    expect(legacyXboxHtml).toContain('http://mail.hc0210.top/mail/');
  });
});
