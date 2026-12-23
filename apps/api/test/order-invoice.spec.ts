import { OrderStatus } from '@dsdukan/shared';
import { describe, expect, it } from 'vitest';
import {
  buildOrderInvoiceSvg,
  isInvoiceEligibleProduct,
  renderOrderInvoicePng,
} from '../src/modules/orders/order-invoice.renderer';

describe('Order Invoice Screenshot Renderer', () => {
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

  it('builds escaped dark-theme SVG markup with all order metadata', () => {
    const svg = buildOrderInvoiceSvg({
      orderCode: 'ORD-20261222-INV001',
      createdAt: new Date('2026-12-22T12:55:04.000Z'),
      completedAt: new Date('2026-12-22T12:56:10.000Z'),
      status: OrderStatus.COMPLETED,
      productName: 'PUBG Mobile <Global> & UC',
      packageName: '660 UC',
      quantity: 2,
      totalAmount: '17.4000',
      customerLabel: '@okovijit',
      customerInputsPlain: { player_id: '52188159343', server_id: 'ASIA' },
    });

    expect(svg).toContain('ORDER DETAILS');
    expect(svg).toContain('ORD-20261222-INV001');
    expect(svg).toContain('2026-12-22 12:56:10 (UTC+0)');
    expect(svg).toContain('Wallet (USDT)');
    expect(svg).toContain('Success');
    expect(svg).toContain('PUBG Mobile &lt;Global&gt; &amp; UC');
    expect(svg).toContain('660 UC x2');
    expect(svg).toContain('52188159343');
    expect(svg).toContain('17.4000 USDT');
  });

  it('renders a valid PNG buffer with PNG magic bytes using bundled Noto Sans font', () => {
    const png = renderOrderInvoicePng({
      orderCode: 'ORD-20261222-INV002',
      createdAt: new Date('2026-12-22T12:55:04.000Z'),
      status: OrderStatus.COMPLETED,
      productName: 'PUBG Mobile UC (Auto)',
      packageName: '660 UC',
      quantity: 1,
      totalAmount: '8.7000',
      customerInputsPlain: { player_id: '52188159343' },
    });

    expect(Buffer.isBuffer(png)).toBe(true);
    expect(png.length).toBeGreaterThan(5_000);
    // Standard PNG signature: 89 50 4E 47 0D 0A 1A 0A
    expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  });
});
