import {
  MIDASBUY_THEME,
  OrderInvoiceRenderData,
  escapeXml,
  formatInvoiceStatusText,
  formatSgOrderNumber,
  formatYmdSlashTimestamp,
  renderModalHeaderSvg,
  renderRewardsValueSvg,
  renderVipPointsValueSvg,
  resolveAccountLine,
  resolveUcBreakdown,
} from './invoice-shared.util';

/**
 * Individual Invoice Template 3: PUBG CN Web / Razer (`pubg-cn-web`).
 * Matches Midasbuy Razer Gold receipt layout:
 * - Compact colons without space (`Order Number:`, `Time:`, `Payment:`, `Status:`, `Product:`, `Rewards:`, `VIP Points:`, `Account:`)
 * - Time (`YYYY/MM/DD HH:MM:SS`), Payment (`Razer Gold`), Status (`Success`)
 * - Product (`300 UnKnown Cash`), Rewards (`UC*25` without space after `*`), VIP Points (`x100`), Account (`UID` + `PUBG MOBILE`)
 */
export function buildPubgCnWebInvoiceSvg(data: OrderInvoiceRenderData): string {
  const { width, padX, valueX, divider, label, value } = MIDASBUY_THEME;
  const orderNumber = formatSgOrderNumber(data);
  const timestamp = formatYmdSlashTimestamp(data.completedAt ?? data.createdAt);
  const statusText = formatInvoiceStatusText(data.status);
  const uc = resolveUcBreakdown(data.packageName, data.quantity);
  const productText = uc.baseUc > 0 ? `${uc.baseUc} UnKnown Cash` : data.packageName;
  const accountLine = resolveAccountLine(data);

  const yOrd = 132;
  const yTime = 186;
  const yPayment = 240;
  const yStatus = 294;
  const yDiv1 = 334;

  const yProduct = 388;
  const yRewards = 442;
  const yVip = 496;
  const yAccount1 = 550;
  const yAccount2 = 586;
  const height = yAccount2 + 44;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  ${renderModalHeaderSvg(height)}

  <!-- Section 1: Metadata -->
  <text x="${padX}" y="${yOrd}" font-family="Noto Sans" font-size="21" fill="${label}">Order Number:</text>
  <text x="${valueX}" y="${yOrd}" font-family="Noto Sans" font-size="21" font-weight="500" fill="${value}">${escapeXml(orderNumber)}</text>

  <text x="${padX}" y="${yTime}" font-family="Noto Sans" font-size="21" fill="${label}">Time:</text>
  <text x="${valueX}" y="${yTime}" font-family="Noto Sans" font-size="21" font-weight="500" fill="${value}">${escapeXml(timestamp)}</text>

  <text x="${padX}" y="${yPayment}" font-family="Noto Sans" font-size="21" fill="${label}">Payment:</text>
  <text x="${valueX}" y="${yPayment}" font-family="Noto Sans" font-size="21" font-weight="500" fill="${value}">Razer Gold</text>

  <text x="${padX}" y="${yStatus}" font-family="Noto Sans" font-size="21" fill="${label}">Status:</text>
  <text x="${valueX}" y="${yStatus}" font-family="Noto Sans" font-size="21" font-weight="500" fill="${value}">${escapeXml(statusText)}</text>

  <line x1="${padX}" y1="${yDiv1}" x2="${width - padX}" y2="${yDiv1}" stroke="${divider}" stroke-width="1" />

  <!-- Section 2: Product & Account -->
  <text x="${padX}" y="${yProduct}" font-family="Noto Sans" font-size="21" fill="${label}">Product:</text>
  <text x="${valueX}" y="${yProduct}" font-family="Noto Sans" font-size="21" font-weight="500" fill="${value}">${escapeXml(productText)}</text>

  <text x="${padX}" y="${yRewards}" font-family="Noto Sans" font-size="21" fill="${label}">Rewards:</text>
  ${renderRewardsValueSvg(valueX, yRewards, uc.bonusUc, false)}

  <text x="${padX}" y="${yVip}" font-family="Noto Sans" font-size="21" fill="${label}">VIP Points:</text>
  ${renderVipPointsValueSvg(valueX, yVip, 100)}

  <text x="${padX}" y="${yAccount1}" font-family="Noto Sans" font-size="21" fill="${label}">Account:</text>
  <text x="${valueX}" y="${yAccount1}" font-family="Noto Sans" font-size="21" font-weight="500" fill="${value}">${escapeXml(accountLine)}</text>
  <text x="${valueX}" y="${yAccount2}" font-family="Noto Sans" font-size="21" font-weight="500" fill="${value}">PUBG MOBILE</text>
</svg>`;
}
