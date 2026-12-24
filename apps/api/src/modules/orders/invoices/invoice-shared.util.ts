import { createHash } from 'node:crypto';
import { OrderStatus } from '@dsdukan/shared';

export interface OrderInvoiceRenderData {
  productSlug?: string | null;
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
  characName?: string | null;
  midasbuyOrderNumber?: string | null;
}

export interface UcBreakdown {
  totalUc: number;
  baseUc: number;
  bonusUc: number;
}

export const MIDASBUY_THEME = {
  width: 680,
  padX: 44,
  valueX: 256,
  bg: '#151A2D',
  border: '#202740',
  divider: '#222A42',
  title: '#FFFFFF',
  closeIcon: '#C6CFE2',
  label: '#8D97B0',
  value: '#ECEFF6',
  rewardAccent: '#D95836',
  feedbackLink: '#3A66D8',
} as const;

const OFFICIAL_UC_SPLITS: ReadonlyArray<{ total: number; base: number; bonus: number }> = [
  { total: 81000, base: 60000, bonus: 21000 },
  { total: 40500, base: 30000, bonus: 10500 },
  { total: 32400, base: 24000, bonus: 8400 },
  { total: 24300, base: 18000, bonus: 6300 },
  { total: 16200, base: 12000, bonus: 4200 },
  { total: 8100, base: 6000, bonus: 2100 },
  { total: 3850, base: 3000, bonus: 850 },
  { total: 1800, base: 1500, bonus: 300 },
  { total: 660, base: 600, bonus: 60 },
  { total: 325, base: 300, bonus: 25 },
  { total: 60, base: 60, bonus: 0 },
];

export function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function toValidDate(value: Date | string): Date {
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

/** Formats timestamp as DD/MM/YYYY, HH:MM:SS (used on Auto, Card, and Subscription receipts). */
export function formatDmyCommaTimestamp(value: Date | string): string {
  const d = toValidDate(value);
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = d.getUTCFullYear();
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy}, ${hh}:${mi}:${ss}`;
}

/** Formats timestamp as YYYY/MM/DD HH:MM:SS (used on CN Web / Razer receipts). */
export function formatYmdSlashTimestamp(value: Date | string): string {
  const d = toValidDate(value);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${yyyy}/${mm}/${dd} ${hh}:${mi}:${ss}`;
}

export function formatInvoiceStatusText(status: OrderStatus): string {
  switch (status) {
    case OrderStatus.COMPLETED:
      return 'Success';
    case OrderStatus.PARTIALLY_REFUNDED:
      return 'Partially Refunded';
    case OrderStatus.REFUNDED:
      return 'Refunded';
    default:
      return status.replace(/_/g, ' ');
  }
}

function deterministicChars(seed: string, alphabet: string, length: number): string {
  const digest = createHash('sha256').update(seed).digest();
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += alphabet[digest[i % digest.length]! % alphabet.length];
  }
  return out;
}

/** Builds Midasbuy redeem order number like `-CART1001-20261122-Ctu39Ocjw50X`. */
export function formatRedeemOrderNumber(data: OrderInvoiceRenderData): string {
  if (data.midasbuyOrderNumber?.trim()) {
    return data.midasbuyOrderNumber.trim();
  }
  const d = toValidDate(data.completedAt ?? data.createdAt);
  const ymd = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  const suffix = deterministicChars(
    `redeem:${data.orderCode}`,
    'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz0123456789',
    12,
  );
  return `-CART1001-${ymd}-${suffix}`;
}

/** Builds Midasbuy SG order number like `SG261125IHUNDM6WLBCF1P`. */
export function formatSgOrderNumber(data: OrderInvoiceRenderData): string {
  if (data.midasbuyOrderNumber?.trim()) {
    return data.midasbuyOrderNumber.trim();
  }
  const d = toValidDate(data.completedAt ?? data.createdAt);
  const yymmdd = `${String(d.getUTCFullYear()).slice(-2)}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  const suffix = deterministicChars(
    `sg:${data.orderCode}`,
    '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ',
    14,
  );
  return `SG${yymmdd}${suffix}`;
}

/**
 * Splits a PUBG UC package + quantity into exact official Midasbuy base UC + bonus UC.
 * E.g. 325 UC -> { baseUc: 300, bonusUc: 25 }, 660 UC -> { baseUc: 600, bonusUc: 60 },
 * 1800 UC -> { baseUc: 1500, bonusUc: 300 }, 3850 UC -> { baseUc: 3000, bonusUc: 850 }.
 */
export function resolveUcBreakdown(packageName: string, quantity = 1): UcBreakdown {
  const qty = Math.max(1, Math.trunc(quantity || 1));
  const match = packageName.match(/(\d{2,6})\s*UC\b/i) ?? packageName.match(/\b(\d{2,6})\b/);
  const unitUc = match ? Number(match[1]) : 0;
  if (!Number.isFinite(unitUc) || unitUc <= 0) {
    return { totalUc: 0, baseUc: 0, bonusUc: 0 };
  }

  const totalUc = unitUc * qty;
  const exact = OFFICIAL_UC_SPLITS.find((entry) => entry.total === totalUc);
  if (exact) {
    return { totalUc: exact.total, baseUc: exact.base, bonusUc: exact.bonus };
  }

  let rem = totalUc;
  let baseUc = 0;
  let bonusUc = 0;
  for (const tier of OFFICIAL_UC_SPLITS) {
    if (rem < tier.total) continue;
    const count = Math.floor(rem / tier.total);
    baseUc += count * tier.base;
    bonusUc += count * tier.bonus;
    rem -= count * tier.total;
  }
  if (rem > 0) {
    baseUc += rem;
  }

  return { totalUc, baseUc, bonusUc };
}

/** Extracts player UID and optional in-game nickname for `5669481687 (MDAFIF)` line. */
export function resolveAccountLine(data: OrderInvoiceRenderData): string {
  const entries = Object.entries(data.customerInputsPlain ?? {}).filter(
    ([, val]) => typeof val === 'string' && val.trim().length > 0,
  );
  const uidEntry = entries.find(([k]) => /uid|player|account|game_id|character|id/i.test(k));
  const uid = (uidEntry ?? entries[0])?.[1]?.trim() || data.customerLabel?.trim() || data.orderCode;

  const explicitNick =
    data.characName?.trim() ||
    entries.find(([k]) => /nick|name|ign|charac/i.test(k) && k !== uidEntry?.[0])?.[1]?.trim() ||
    null;

  return explicitNick ? `${uid} (${explicitNick})` : uid;
}

/** Splits a long `-CART1001-YYYYMMDD-Suffix` order number onto two crisp lines like Midasbuy. */
export function splitRedeemOrderNumberLines(orderNumber: string): [string, string | null] {
  const match = orderNumber.match(/^(-?CART\d+-\d{8}-)(.+)$/);
  if (match && match[1] && match[2]) {
    return [match[1], match[2]];
  }
  if (orderNumber.length > 22) {
    const breakAt = orderNumber.lastIndexOf('-', 22);
    if (breakAt > 8) {
      return [orderNumber.slice(0, breakAt + 1), orderNumber.slice(breakAt + 1)];
    }
    return [orderNumber.slice(0, 22), orderNumber.slice(22)];
  }
  return [orderNumber, null];
}

/** Renders the Midasbuy modal frame + `ORDER DETAILS` header + top-right `×` close button. */
export function renderModalHeaderSvg(height: number): string {
  const { width, padX, bg, border, title, closeIcon } = MIDASBUY_THEME;
  const xCenter = width - padX - 10;
  const yCenter = 48;
  const r = 10;

  return `
  <defs>
    <radialGradient id="vipCoinGrad" cx="35%" cy="30%" r="70%">
      <stop offset="0%" stop-color="#F7FAFF" />
      <stop offset="48%" stop-color="#C8DAF3" />
      <stop offset="100%" stop-color="#7693BD" />
    </radialGradient>
  </defs>
  <rect x="0" y="0" width="${width}" height="${height}" rx="20" fill="${bg}" />
  <rect x="0.75" y="0.75" width="${width - 1.5}" height="${height - 1.5}" rx="19.25" fill="none" stroke="${border}" stroke-width="1.5" />
  <text x="${padX}" y="57" font-family="Noto Sans" font-size="25" font-weight="700" fill="${title}" stroke="${title}" stroke-width="0.85" paint-order="stroke" letter-spacing="0.4">ORDER DETAILS</text>
  <line x1="${xCenter - r}" y1="${yCenter - r}" x2="${xCenter + r}" y2="${yCenter + r}" stroke="${closeIcon}" stroke-width="2.3" stroke-linecap="round" />
  <line x1="${xCenter + r}" y1="${yCenter - r}" x2="${xCenter - r}" y2="${yCenter + r}" stroke="${closeIcon}" stroke-width="2.3" stroke-linecap="round" />`;
}

/** Renders the silver-blue Midasbuy VIP Points coin icon + `x100` label. */
export function renderVipPointsValueSvg(x: number, y: number, points = 100): string {
  const cx = x + 11;
  const cy = y - 7;
  return `
  <circle cx="${cx}" cy="${cy}" r="11" fill="url(#vipCoinGrad)" stroke="#E6EFFB" stroke-width="1" />
  <circle cx="${cx}" cy="${cy}" r="7.2" fill="none" stroke="#89A6D0" stroke-width="1" />
  <polygon points="${cx},${cy - 4.2} ${cx + 3.6},${cy} ${cx},${cy + 4.2} ${cx - 3.6},${cy}" fill="#FFFFFF" fill-opacity="0.88" />
  <text x="${x + 30}" y="${y}" font-family="Noto Sans" font-size="21" font-weight="500" fill="${MIDASBUY_THEME.value}">x${points}</text>`;
}

/** Renders the `UC* 60` or `UC*25` Rewards value with orange bonus accent. */
export function renderRewardsValueSvg(
  x: number,
  y: number,
  bonusUc: number,
  spaceAfterStar: boolean,
): string {
  if (bonusUc <= 0) {
    return `<text x="${x}" y="${y}" font-family="Noto Sans" font-size="21" font-weight="500" fill="${MIDASBUY_THEME.value}">No Rewards</text>`;
  }
  const starText = spaceAfterStar ? `* ${bonusUc}` : `*${bonusUc}`;
  return `<text x="${x}" y="${y}" font-family="Noto Sans" font-size="21" font-weight="500" fill="${MIDASBUY_THEME.value}">UC<tspan fill="${MIDASBUY_THEME.rewardAccent}">${escapeXml(starText)}</tspan></text>`;
}
