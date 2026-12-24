import {
  MIDASBUY_THEME,
  OrderInvoiceRenderData,
  escapeXml,
  formatDmyCommaTimestamp,
  formatInvoiceStatusText,
  formatRedeemOrderNumber,
  renderModalHeaderSvg,
  renderRewardsValueSvg,
  renderVipPointsValueSvg,
  resolveAccountLine,
  resolveUcBreakdown,
  splitRedeemOrderNumberLines,
} from './invoice-shared.util';

/**
 * Individual Invoice Template 1: PUBG UC (Auto) (`pubg-auto-top-up`).
 * Matches Midasbuy redeem receipt layout:
 * - Order Number (`-CART1001-YYYYMMDD-...`), Time (`DD/MM/YYYY, HH:MM:SS`), Payment (`redeem`), Status
 * - Product (`UC`), Rewards (`UC* 60`), VIP Points (`x100`), Account (`UID (Name)` + `PUBG MOBILE`)
 * - Price (`<baseUc>`), footer `Feedback Problem` link
 */
export function buildPubgAutoInvoiceSvg(data: OrderInvoiceRenderData): string {
  const { width, padX, valueX, divider, label, value, title, feedbackLink } = MIDASBUY_THEME;
  const orderNumber = formatRedeemOrderNumber(data);
  const [ordLine1, ordLine2] = splitRedeemOrderNumberLines(orderNumber);
  const timestamp = formatDmyCommaTimestamp(data.completedAt ?? data.createdAt);
  const statusText = formatInvoiceStatusText(data.status);
  const uc = resolveUcBreakdown(data.packageName, data.quantity);
  const accountLine = resolveAccountLine(data);
  const priceText = uc.baseUc > 0 ? String(uc.baseUc) : data.totalAmount;

  let y = 132;
  const yOrd1 = y;
  const yOrd2 = ordLine2 ? y + 32 : null;
  y = ordLine2 ? y + 84 : y + 54;

  const yTime = y;
  y += 54;
  const yPayment = y;
  y += 54;
  const yStatus = y;
  y += 40;
  const yDiv1 = y;

  y += 54;
  const yProduct = y;
  y += 54;
  const yRewards = y;
  y += 54;
  const yVip = y;
  y += 54;
  const yAccount1 = y;
  const yAccount2 = y + 36;
  y = yAccount2 + 42;
  const yDiv2 = y;

  y += 58;
  const yPrice = y;
  y += 42;
  const yDiv3 = y;

  y += 52;
  const yFeedback = y;
  const height = yFeedback + 40;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  ${renderModalHeaderSvg(height)}

  <!-- Section 1: Metadata -->
  <text x="${padX}" y="${yOrd1}" font-family="Noto Sans" font-size="21" fill="${label}">Order Number :</text>
  <text x="${valueX}" y="${yOrd1}" font-family="Noto Sans" font-size="21" font-weight="500" fill="${value}">${escapeXml(ordLine1)}</text>
  ${
    yOrd2 && ordLine2
      ? `<text x="${valueX}" y="${yOrd2}" font-family="Noto Sans" font-size="21" font-weight="500" fill="${value}">${escapeXml(ordLine2)}</text>`
      : ''
  }

  <text x="${padX}" y="${yTime}" font-family="Noto Sans" font-size="21" fill="${label}">Time :</text>
  <text x="${valueX}" y="${yTime}" font-family="Noto Sans" font-size="21" font-weight="500" fill="${value}">${escapeXml(timestamp)}</text>

  <text x="${padX}" y="${yPayment}" font-family="Noto Sans" font-size="21" fill="${label}">Payment :</text>
  <text x="${valueX}" y="${yPayment}" font-family="Noto Sans" font-size="21" font-weight="500" fill="${value}">redeem</text>

  <text x="${padX}" y="${yStatus}" font-family="Noto Sans" font-size="21" fill="${label}">Status :</text>
  <text x="${valueX}" y="${yStatus}" font-family="Noto Sans" font-size="21" font-weight="500" fill="${value}">${escapeXml(statusText)}</text>

  <line x1="${padX}" y1="${yDiv1}" x2="${width - padX}" y2="${yDiv1}" stroke="${divider}" stroke-width="1" />

  <!-- Section 2: Product & Account -->
  <text x="${padX}" y="${yProduct}" font-family="Noto Sans" font-size="21" fill="${label}">Product :</text>
  <text x="${valueX}" y="${yProduct}" font-family="Noto Sans" font-size="21" font-weight="500" fill="${value}">UC</text>

  <text x="${padX}" y="${yRewards}" font-family="Noto Sans" font-size="21" fill="${label}">Rewards :</text>
  ${renderRewardsValueSvg(valueX, yRewards, uc.bonusUc, true)}

  <text x="${padX}" y="${yVip}" font-family="Noto Sans" font-size="21" fill="${label}">VIP Points :</text>
  ${renderVipPointsValueSvg(valueX, yVip, 100)}

  <text x="${padX}" y="${yAccount1}" font-family="Noto Sans" font-size="21" fill="${label}">Account:</text>
  <text x="${valueX}" y="${yAccount1}" font-family="Noto Sans" font-size="21" font-weight="500" fill="${value}">${escapeXml(accountLine)}</text>
  <text x="${valueX}" y="${yAccount2}" font-family="Noto Sans" font-size="21" font-weight="500" fill="${value}">PUBG MOBILE</text>

  <line x1="${padX}" y1="${yDiv2}" x2="${width - padX}" y2="${yDiv2}" stroke="${divider}" stroke-width="1" />

  <!-- Section 3: Price -->
  <text x="${padX}" y="${yPrice}" font-family="Noto Sans" font-size="21" fill="${label}">Price :</text>
  <text x="${valueX}" y="${yPrice}" font-family="Noto Sans" font-size="26" font-weight="700" fill="${title}" stroke="${title}" stroke-width="0.85" paint-order="stroke">${escapeXml(priceText)}</text>

  <line x1="${padX}" y1="${yDiv3}" x2="${width - padX}" y2="${yDiv3}" stroke="${divider}" stroke-width="1" />

  <!-- Footer link -->
  <text x="${width / 2}" y="${yFeedback}" text-anchor="middle" font-family="Noto Sans" font-size="20" font-weight="500" fill="${feedbackLink}">Feedback Problem</text>
</svg>`;
}
