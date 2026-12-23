import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { OrderStatus } from '@dsdukan/shared';
import { Resvg } from '@resvg/resvg-js';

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

export interface OrderInvoiceRenderData {
  orderCode: string;
  createdAt: Date | string;
  completedAt?: Date | string | null;
  status: OrderStatus;
  productName: string;
  packageName: string;
  quantity: number;
  totalAmount: string;
  customerLabel?: string | null;
  customerInputsPlain?: Record<string, string>;
  paymentLabel?: string;
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function clampText(raw: string, maxLen: number): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1)}…`;
}

function formatUtcTimestamp(value: Date | string): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss} (UTC+0)`;
}

function formatStatusLabel(status: OrderStatus): { text: string; color: string } {
  switch (status) {
    case OrderStatus.COMPLETED:
      return { text: 'Success', color: '#34D399' };
    case OrderStatus.PARTIALLY_REFUNDED:
      return { text: 'Partially Refunded', color: '#FBBF24' };
    case OrderStatus.REFUNDED:
      return { text: 'Refunded', color: '#F87171' };
    default:
      return { text: status.replace(/_/g, ' '), color: '#94A3B8' };
  }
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

function buildAccountDisplay(
  inputs: Record<string, string> | undefined,
  customerLabel?: string | null,
): { primary: string; secondary: string | null } {
  const entries = Object.entries(inputs ?? {}).filter(
    ([, val]) => typeof val === 'string' && val.trim().length > 0,
  );
  if (entries.length === 0) {
    return {
      primary: customerLabel?.trim() || 'Direct Delivery',
      secondary: null,
    };
  }

  const uidEntry = entries.find(([k]) => /uid|player|account|game_id|character|id/i.test(k));
  const serverEntry = entries.find(
    ([k]) => /server|zone|region/i.test(k) && (!uidEntry || k !== uidEntry[0]),
  );

  const primaryVal = (uidEntry ?? entries[0]!)[1].trim();
  const secondaryParts: string[] = [];
  if (serverEntry) {
    secondaryParts.push(`${serverEntry[0].replace(/[_-]+/g, ' ')}: ${serverEntry[1].trim()}`);
  }
  for (const [k, v] of entries) {
    if (k === (uidEntry ?? entries[0]!)[0] || k === serverEntry?.[0]) continue;
    if (secondaryParts.length >= 2) break;
    secondaryParts.push(`${k.replace(/[_-]+/g, ' ')}: ${v.trim()}`);
  }

  return {
    primary: clampText(primaryVal, 44),
    secondary: secondaryParts.length > 0 ? clampText(secondaryParts.join('  •  '), 56) : null,
  };
}

/** Builds the dark-theme Order Details receipt SVG markup. */
export function buildOrderInvoiceSvg(data: OrderInvoiceRenderData): string {
  const width = 880;
  const padX = 56;
  const valueX = 330;
  const timestamp = formatUtcTimestamp(data.completedAt ?? data.createdAt);
  const statusMeta = formatStatusLabel(data.status);
  const payment = data.paymentLabel?.trim() || 'Wallet (USDT)';
  const account = buildAccountDisplay(data.customerInputsPlain, data.customerLabel);
  const pkgDisplay =
    data.quantity > 1
      ? `${clampText(data.packageName, 36)} x${data.quantity}`
      : clampText(data.packageName, 44);
  const productDisplay = clampText(data.productName, 44);
  const orderCodeDisplay = clampText(data.orderCode, 44);

  const yHeader = 78;
  const yDiv1 = 114;

  const yOrderNum = 172;
  const yTime = 228;
  const yPayment = 284;
  const yStatus = 340;
  const yDiv2 = 382;

  const yProduct = 440;
  const yPackage = 496;
  const yQty = 552;
  const yAccount = 608;
  const hasSecondaryAccount = Boolean(account.secondary);
  const yAccountSub = yAccount + 30;
  const yDiv3 = hasSecondaryAccount ? 674 : 652;

  const yPrice = yDiv3 + 62;
  const yFooterDiv = yPrice + 48;
  const yFooterText = yFooterDiv + 40;
  const height = yFooterText + 42;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#161D31" />
      <stop offset="100%" stop-color="#0E1424" />
    </linearGradient>
    <linearGradient id="accentBar" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#10B981" />
      <stop offset="100%" stop-color="#06B6D4" />
    </linearGradient>
  </defs>

  <rect x="0" y="0" width="${width}" height="${height}" rx="28" fill="url(#bgGrad)" />
  <rect x="1.5" y="1.5" width="${width - 3}" height="${height - 3}" rx="26.5" fill="none" stroke="#263352" stroke-width="2" />
  <rect x="28" y="0" width="${width - 56}" height="4" rx="2" fill="url(#accentBar)" />

  <!-- Header -->
  <text x="${padX}" y="${yHeader}" font-family="Noto Sans" font-size="26" font-weight="700" fill="#F8FAFC" letter-spacing="1.2">ORDER DETAILS</text>
  <rect x="${width - padX - 186}" y="${yHeader - 28}" width="186" height="36" rx="18" fill="#10B981" fill-opacity="0.14" stroke="#10B981" stroke-opacity="0.4" stroke-width="1.2" />
  <circle cx="${width - padX - 164}" cy="${yHeader - 10}" r="5" fill="#34D399" />
  <text x="${width - padX - 150}" y="${yHeader - 4}" font-family="Noto Sans" font-size="15" font-weight="700" fill="#6EE7B7" letter-spacing="0.8">DS DUKAN PRO</text>

  <line x1="${padX}" y1="${yDiv1}" x2="${width - padX}" y2="${yDiv1}" stroke="#253250" stroke-width="1.5" />

  <!-- Section 1: Metadata -->
  <text x="${padX}" y="${yOrderNum}" font-family="Noto Sans" font-size="20" fill="#8C9AB8">Order Number :</text>
  <text x="${valueX}" y="${yOrderNum}" font-family="Noto Sans" font-size="20" font-weight="600" fill="#F1F5F9">${escapeXml(orderCodeDisplay)}</text>

  <text x="${padX}" y="${yTime}" font-family="Noto Sans" font-size="20" fill="#8C9AB8">Time :</text>
  <text x="${valueX}" y="${yTime}" font-family="Noto Sans" font-size="20" fill="#E2E8F0">${escapeXml(timestamp)}</text>

  <text x="${padX}" y="${yPayment}" font-family="Noto Sans" font-size="20" fill="#8C9AB8">Payment :</text>
  <text x="${valueX}" y="${yPayment}" font-family="Noto Sans" font-size="20" font-weight="600" fill="#F1F5F9">${escapeXml(payment)}</text>

  <text x="${padX}" y="${yStatus}" font-family="Noto Sans" font-size="20" fill="#8C9AB8">Status :</text>
  <text x="${valueX}" y="${yStatus}" font-family="Noto Sans" font-size="21" font-weight="700" fill="${statusMeta.color}">${escapeXml(statusMeta.text)}</text>

  <line x1="${padX}" y1="${yDiv2}" x2="${width - padX}" y2="${yDiv2}" stroke="#253250" stroke-width="1.5" />

  <!-- Section 2: Product & Account -->
  <text x="${padX}" y="${yProduct}" font-family="Noto Sans" font-size="20" fill="#8C9AB8">Product :</text>
  <text x="${valueX}" y="${yProduct}" font-family="Noto Sans" font-size="21" font-weight="700" fill="#F8FAFC">${escapeXml(productDisplay)}</text>

  <text x="${padX}" y="${yPackage}" font-family="Noto Sans" font-size="20" fill="#8C9AB8">Package :</text>
  <text x="${valueX}" y="${yPackage}" font-family="Noto Sans" font-size="21" font-weight="700" fill="#38BDF8">${escapeXml(pkgDisplay)}</text>

  <text x="${padX}" y="${yQty}" font-family="Noto Sans" font-size="20" fill="#8C9AB8">Quantity :</text>
  <text x="${valueX}" y="${yQty}" font-family="Noto Sans" font-size="20" font-weight="600" fill="#F1F5F9">${data.quantity}</text>

  <text x="${padX}" y="${yAccount}" font-family="Noto Sans" font-size="20" fill="#8C9AB8">Account :</text>
  <text x="${valueX}" y="${yAccount}" font-family="Noto Sans" font-size="21" font-weight="700" fill="#F8FAFC">${escapeXml(account.primary)}</text>
  ${
    hasSecondaryAccount
      ? `<text x="${valueX}" y="${yAccountSub}" font-family="Noto Sans" font-size="16" fill="#94A3B8">${escapeXml(account.secondary!)}</text>`
      : ''
  }

  <line x1="${padX}" y1="${yDiv3}" x2="${width - padX}" y2="${yDiv3}" stroke="#253250" stroke-width="1.5" />

  <!-- Section 3: Total Price -->
  <text x="${padX}" y="${yPrice}" font-family="Noto Sans" font-size="22" font-weight="600" fill="#94A3B8">Price :</text>
  <text x="${valueX}" y="${yPrice}" font-family="Noto Sans" font-size="28" font-weight="700" fill="#34D399">${escapeXml(data.totalAmount)} USDT</text>

  <!-- Footer -->
  <line x1="${padX}" y1="${yFooterDiv}" x2="${width - padX}" y2="${yFooterDiv}" stroke="#1E2A45" stroke-width="1" />
  <text x="${padX}" y="${yFooterText}" font-family="Noto Sans" font-size="15" fill="#64748B">Official digital receipt  •  Thank you for ordering with DS Dukan Pro</text>
</svg>`;
}

/** Renders an Order Details invoice screenshot PNG buffer using resvg + bundled Noto Sans. */
export function renderOrderInvoicePng(data: OrderInvoiceRenderData): Buffer {
  const svg = buildOrderInvoiceSvg(data);
  const fontFile = resolveFontFilePath();
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: 880 },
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
