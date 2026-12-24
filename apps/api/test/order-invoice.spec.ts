import { OrderStatus } from '@dsdukan/shared';
import { describe, expect, it } from 'vitest';
import {
  buildOrderInvoiceSvg,
  isInvoiceEligibleProduct,
  renderOrderInvoicePng,
} from '../src/modules/orders/order-invoice.renderer';

describe('Order Invoice Screenshot Renderer (4 Individual PUBG Templates)', () => {
  it('restricts invoice screenshot eligibility strictly to the 4 PUBG products', () => {
    expect(isInvoiceEligibleProduct('pubg-auto-top-up')).toBe(true);
    expect(isInvoiceEligibleProduct('pubg-cn-web')).toBe(true);
    expect(isInvoiceEligibleProduct('pubg-card')).toBe(true);
    expect(isInvoiceEligibleProduct('pubg-subscription')).toBe(true);

    expect(isInvoiceEligibleProduct('pubg-wow-token')).toBe(false);
    expect(isInvoiceEligibleProduct('pubg-mobile-login-qr-huawei')).toBe(false);
    expect(isInvoiceEligibleProduct('mobile-legends-myanmar')).toBe(false);
    expect(isInvoiceEligibleProduct('itunes-loaded-account')).toBe(false);
    expect(isInvoiceEligibleProduct(null)).toBe(false);
  });

  it('renders pubg-auto-top-up with Midasbuy redeem layout, base Price, Rewards, VIP Points, and Feedback Problem', () => {
    const svg = buildOrderInvoiceSvg({
      productSlug: 'pubg-auto-top-up',
      orderCode: 'ORD-AUTO01',
      createdAt: new Date('2026-11-22T10:55:57.000Z'),
      completedAt: new Date('2026-11-22T10:55:57.000Z'),
      status: OrderStatus.COMPLETED,
      productName: 'PUBG UC (Auto)',
      packageName: '660 UC',
      quantity: 1,
      totalAmount: '8.7000',
      customerInputsPlain: { player_id: '5669481687' },
      characName: 'MDAFIF',
      midasbuyOrderNumber: '-CART1001-20261122-Ctu39Ocjw50X',
    });

    expect(svg).toContain('ORDER DETAILS');
    expect(svg).toContain('-CART1001-20261122-');
    expect(svg).toContain('Ctu39Ocjw50X');
    expect(svg).toContain('22/11/2026, 10:55:57');
    expect(svg).toContain('>redeem<');
    expect(svg).toContain('>Success<');
    expect(svg).toContain('>UC<');
    expect(svg).toContain('* 60');
    expect(svg).toContain('x100');
    expect(svg).toContain('5669481687 (MDAFIF)');
    expect(svg).toContain('PUBG MOBILE');
    expect(svg).toContain('>600<');
    expect(svg).toContain('Feedback Problem');
  });

  it('renders pubg-card with Credit/ Debit/ Prepaid Card, <base>UC, UC* <bonus>, VIP Points, and no Price/Feedback', () => {
    const svg = buildOrderInvoiceSvg({
      productSlug: 'pubg-card',
      orderCode: 'ORD-CARD01',
      createdAt: new Date('2026-11-25T21:38:28.000Z'),
      completedAt: new Date('2026-11-25T21:38:28.000Z'),
      status: OrderStatus.COMPLETED,
      productName: 'PUBG Via Card',
      packageName: '325 UC',
      quantity: 1,
      totalAmount: '4.5000',
      customerInputsPlain: { player_id: '51622909187' },
      characName: 'RADif',
    });

    expect(svg).toContain('SG261125');
    expect(svg).toContain('25/11/2026, 21:38:28');
    expect(svg).toContain('Credit/ Debit/ Prepaid Card');
    expect(svg).toContain('>300UC<');
    expect(svg).toContain('* 25');
    expect(svg).toContain('x100');
    expect(svg).toContain('51622909187 (RADif)');
    expect(svg).toContain('PUBG MOBILE');
    expect(svg).not.toContain('Feedback Problem');
    expect(svg).not.toContain('Price :');
  });

  it('renders pubg-cn-web with Razer Gold, YYYY/MM/DD HH:MM:SS, <base> UnKnown Cash, and UC*<bonus>', () => {
    const svg = buildOrderInvoiceSvg({
      productSlug: 'pubg-cn-web',
      orderCode: 'ORD-CNWEB1',
      createdAt: new Date('2026-12-22T21:50:50.000Z'),
      completedAt: new Date('2026-12-22T21:50:50.000Z'),
      status: OrderStatus.COMPLETED,
      productName: 'PUBG CN Web / Razer',
      packageName: '325 UC CN Web',
      quantity: 1,
      totalAmount: '4.5000',
      customerInputsPlain: { player_id: '5123456789' },
    });

    expect(svg).toContain('Order Number:');
    expect(svg).toContain('SG261222');
    expect(svg).toContain('2026/12/22 21:50:50');
    expect(svg).toContain('Razer Gold');
    expect(svg).toContain('300 UnKnown Cash');
    expect(svg).toContain('*25');
    expect(svg).toContain('x100');
    expect(svg).toContain('5123456789');
    expect(svg).not.toContain('Feedback Problem');
  });

  it('renders pubg-subscription with Credit/ Debit/ Prepaid Card, cleaned pack name, No Rewards, and no VIP Points', () => {
    const svg = buildOrderInvoiceSvg({
      productSlug: 'pubg-subscription',
      orderCode: 'ORD-SUB01',
      createdAt: new Date('2026-11-29T11:25:29.000Z'),
      completedAt: new Date('2026-11-29T11:25:29.000Z'),
      status: OrderStatus.COMPLETED,
      productName: 'PUBG Subscription',
      packageName: 'First Purchase Pack (Growth 1)',
      quantity: 1,
      totalAmount: '0.9500',
      customerInputsPlain: { player_id: '52136493363' },
      characName: 'TS××Khalid',
    });

    expect(svg).toContain('SG261129');
    expect(svg).toContain('29/11/2026, 11:25:29');
    expect(svg).toContain('Credit/ Debit/ Prepaid Card');
    expect(svg).toContain('First Purchase Pack');
    expect(svg).not.toContain('(Growth 1)');
    expect(svg).toContain('No Rewards');
    expect(svg).toContain('52136493363 (TS××Khalid)');
    expect(svg).not.toContain('VIP Points');
    expect(svg).not.toContain('Feedback Problem');
  });

  it('renders valid PNG buffers for all 4 templates using bundled Noto Sans font', () => {
    const slugs = ['pubg-auto-top-up', 'pubg-card', 'pubg-cn-web', 'pubg-subscription'] as const;
    for (const productSlug of slugs) {
      const png = renderOrderInvoicePng({
        productSlug,
        orderCode: `ORD-${productSlug}`,
        createdAt: new Date('2026-12-22T12:55:04.000Z'),
        status: OrderStatus.COMPLETED,
        productName: productSlug,
        packageName: productSlug === 'pubg-subscription' ? 'First Purchase Pack' : '660 UC',
        quantity: 1,
        totalAmount: '8.7000',
        customerInputsPlain: { player_id: '52188159343' },
      });
      expect(Buffer.isBuffer(png)).toBe(true);
      expect(png.length).toBeGreaterThan(5_000);
      expect(png.subarray(0, 8)).toEqual(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );
    }
  });
});
