import {
  MIDASBUY_THEME,
  OrderInvoiceRenderData,
  escapeXml,
  formatDmyCommaTimestamp,
  formatInvoiceStatusText,
  formatSgOrderNumber,
  renderModalHeaderSvg,
  resolveAccountLine,
} from './invoice-shared.util';

function cleanSubscriptionPackageName(packageName: string, quantity: number): string {
  const cleaned = packageName.replace(/\s*\(Growth\s*\d+\)\s*$/i, '').trim() || packageName.trim();
  return quantity > 1 ? `${cleaned} x${quantity}` : cleaned;
}

/**
 * Individual Invoice Template 4: PUBG Subscription (`pubg-subscription`).
 * Matches Midasbuy Subscription receipt layout:
 * - Order Number (`SG...`), Time (`DD/MM/YYYY, HH:MM:SS`), Payment (`Credit/ Debit/ Prepaid Card`), Status
 * - Product (e.g. `First Purchase Pack`), Rewards (`No Rewards`), Account (`UID (Name)` + `PUBG MOBILE`)
 * - No VIP Points row, no Price row
 */
export function buildPubgSubscriptionInvoiceSvg(data: OrderInvoiceRenderData): string {
  const { width, padX, valueX, divider, label, value } = MIDASBUY_THEME;
  const orderNumber = formatSgOrderNumber(data);
  const timestamp = formatDmyCommaTimestamp(data.completedAt ?? data.createdAt);
  const statusText = formatInvoiceStatusText(data.status);
  const productText = cleanSubscriptionPackageName(data.packageName, data.quantity);
  const accountLine = resolveAccountLine(data);

  const yOrd = 132;
  const yTime = 186;
  const yPayment = 240;
  const yStatus = 294;
  const yDiv1 = 334;

  const yProduct = 388;
  const yRewards = 442;
  const yAccount1 = 496;
  const yAccount2 = 532;
  const height = yAccount2 + 44;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  ${renderModalHeaderSvg(height)}

  <!-- Section 1: Metadata -->
  <text x="${padX}" y="${yOrd}" font-family="Noto Sans" font-size="21" fill="${label}">Order Number :</text>
  <text x="${valueX}" y="${yOrd}" font-family="Noto Sans" font-size="21" font-weight="500" fill="${value}">${escapeXml(orderNumber)}</text>

  <text x="${padX}" y="${yTime}" font-family="Noto Sans" font-size="21" fill="${label}">Time :</text>
  <text x="${valueX}" y="${yTime}" font-family="Noto Sans" font-size="21" font-weight="500" fill="${value}">${escapeXml(timestamp)}</text>

  <text x="${padX}" y="${yPayment}" font-family="Noto Sans" font-size="21" fill="${label}">Payment :</text>
  <text x="${valueX}" y="${yPayment}" font-family="Noto Sans" font-size="21" font-weight="500" fill="${value}">Credit/ Debit/ Prepaid Card</text>

  <text x="${padX}" y="${yStatus}" font-family="Noto Sans" font-size="21" fill="${label}">Status :</text>
  <text x="${valueX}" y="${yStatus}" font-family="Noto Sans" font-size="21" font-weight="500" fill="${value}">${escapeXml(statusText)}</text>

  <line x1="${padX}" y1="${yDiv1}" x2="${width - padX}" y2="${yDiv1}" stroke="${divider}" stroke-width="1" />

  <!-- Section 2: Product & Account -->
  <text x="${padX}" y="${yProduct}" font-family="Noto Sans" font-size="21" fill="${label}">Product :</text>
  <text x="${valueX}" y="${yProduct}" font-family="Noto Sans" font-size="21" font-weight="500" fill="${value}">${escapeXml(productText)}</text>

  <text x="${padX}" y="${yRewards}" font-family="Noto Sans" font-size="21" fill="${label}">Rewards :</text>
  <text x="${valueX}" y="${yRewards}" font-family="Noto Sans" font-size="21" font-weight="500" fill="${value}">No Rewards</text>

  <text x="${padX}" y="${yAccount1}" font-family="Noto Sans" font-size="21" fill="${label}">Account:</text>
  <text x="${valueX}" y="${yAccount1}" font-family="Noto Sans" font-size="21" font-weight="500" fill="${value}">${escapeXml(accountLine)}</text>
  <text x="${valueX}" y="${yAccount2}" font-family="Noto Sans" font-size="21" font-weight="500" fill="${value}">PUBG MOBILE</text>
</svg>`;
}
