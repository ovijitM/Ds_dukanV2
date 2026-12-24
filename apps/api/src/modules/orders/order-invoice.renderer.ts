import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import type { OrderInvoiceRenderData } from './invoices/invoice-shared.util';
import { buildPubgAutoInvoiceSvg } from './invoices/pubg-auto.invoice';
import { buildPubgCardInvoiceSvg } from './invoices/pubg-card.invoice';
import { buildPubgCnWebInvoiceSvg } from './invoices/pubg-cn-web.invoice';
import { buildPubgSubscriptionInvoiceSvg } from './invoices/pubg-subscription.invoice';

export type { OrderInvoiceRenderData };

/** Product slugs eligible for Order Details invoice screenshot generation (`Send Screenshot`). */
export const INVOICE_ELIGIBLE_PRODUCT_SLUGS: ReadonlySet<string> = new Set([
  'pubg-auto-top-up',
  'pubg-cn-web',
  'pubg-card',
  'pubg-subscription',
]);

export function isInvoiceEligibleProduct(productSlug?: string | null): boolean {
  if (!productSlug) return false;
  return INVOICE_ELIGIBLE_PRODUCT_SLUGS.has(productSlug.trim().toLowerCase());
}

function resolveFontFilePath(): string | null {
  const candidates = [
    join(__dirname, 'assets', 'noto-sans.ttf'),
    resolve(process.cwd(), 'src/modules/orders/assets/noto-sans.ttf'),
    resolve(process.cwd(), 'apps/api/src/modules/orders/assets/noto-sans.ttf'),
    resolve(process.cwd(), 'dist/modules/orders/assets/noto-sans.ttf'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Dispatches to the individual receipt template for each of the 4 PUBG products:
 * - `pubg-auto-top-up`  -> Midasbuy Redeem (`redeem`, `Product: UC`, `Price: <baseUc>`, `Feedback Problem`)
 * - `pubg-card`         -> Midasbuy Card (`Credit/ Debit/ Prepaid Card`, `Product: <baseUc>UC`, `Rewards: UC* <bonus>`)
 * - `pubg-cn-web`       -> Midasbuy Razer Gold (`Razer Gold`, `YYYY/MM/DD HH:MM:SS`, `Product: <baseUc> UnKnown Cash`)
 * - `pubg-subscription` -> Midasbuy Subscription (`Credit/ Debit/ Prepaid Card`, `Rewards: No Rewards`, no VIP row)
 */
export function buildOrderInvoiceSvg(data: OrderInvoiceRenderData): string {
  const slug = (data.productSlug ?? '').trim().toLowerCase();
  switch (slug) {
    case 'pubg-card':
      return buildPubgCardInvoiceSvg(data);
    case 'pubg-cn-web':
      return buildPubgCnWebInvoiceSvg(data);
    case 'pubg-subscription':
      return buildPubgSubscriptionInvoiceSvg(data);
    case 'pubg-auto-top-up':
    default:
      return buildPubgAutoInvoiceSvg(data);
  }
}

/** Renders an Order Details invoice screenshot PNG buffer using resvg + bundled Noto Sans. */
export function renderOrderInvoicePng(data: OrderInvoiceRenderData): Buffer {
  const svg = buildOrderInvoiceSvg(data);
  const fontFile = resolveFontFilePath();
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: 1020 },
    font: fontFile
      ? {
          fontFiles: [fontFile],
          loadSystemFonts: false,
          defaultFontFamily: 'Noto Sans',
        }
      : {
          loadSystemFonts: true,
        },
  });
  const pngData = resvg.render();
  return Buffer.from(pngData.asPng());
}
