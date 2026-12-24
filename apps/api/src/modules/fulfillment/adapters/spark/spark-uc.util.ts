export const SPARK_DENOMINATIONS_DESC = [
  40500, 32400, 24300, 16200, 8100, 4500, 3850, 1800, 660, 325, 60,
] as const;

export const SPARK_MAX_CODES_PER_JOB = 10;

export const SPARK_KNOWN_ERROR_CODES = new Set<string>([
  'REDEEM_CODE_ALREADY_USED',
  'CODE_EXPIRED',
  'PLAYER_NOT_FOUND',
  'PLAYER_BANNED',
  'PLAYER_RISK_LIMITED',
  'PLAYER_RECHARGE_LIMITED',
  'ROLE_INACTIVE_LONG_TIME',
]);

export const SPARK_PERMANENT_PLAYER_ERRORS = new Set<string>([
  'PLAYER_NOT_FOUND',
  'PLAYER_BANNED',
]);

export type SparkPicks = Record<string, number>;

export type UcDecompositionResult =
  | {
      ok: true;
      targetUc: number;
      picks: SparkPicks;
      totalCodes: number;
    }
  | {
      ok: false;
      targetUc: number;
      reason: string;
    };

export interface SparkOrderDetails {
  price?: number | string | null;
  rewards?: string | null;
  order_number?: string | null;
  charac_name?: string | null;
  [key: string]: unknown;
}

export interface SparkRedeemRow {
  success?: boolean;
  status?: string;
  err_code?: string | null;
  error_code?: string | null;
  error?: string | null;
  msg?: string | null;
  message?: string | null;
  denomination?: number | string | null;
  order_number?: string | null;
  charac_name?: string | null;
  player_name?: string | null;
  order_details?: SparkOrderDetails | null;
  [key: string]: unknown;
}

export interface SparkJobEvaluation {
  outcome: 'FULL_SUCCESS' | 'PARTIAL_SUCCESS' | 'FULL_FAILURE';
  targetUc: number;
  expectedCodes: number;
  succeededCount: number;
  failedCount: number;
  creditedUc: number;
  remainingUc: number;
  midasbuyOrderNumbers: string[];
  characName?: string;
  errorCodes: string[];
  reason: string;
}

/**
 * Extracts a single-unit UC integer from a package code (e.g. "PUBG_1045")
 * or fallback package name (e.g. "1045 UC").
 */
export function parsePackageUnitUc(
  packageCode?: string | null,
  packageName?: string | null,
): number | null {
  if (packageCode) {
    const codeMatch = packageCode.match(/(?:^|[^0-9])(\d{2,6})(?:$|[^0-9])/);
    if (codeMatch) {
      const value = Number(codeMatch[1]);
      if (Number.isInteger(value) && value > 0) {
        return value;
      }
    }
  }
  if (packageName) {
    const ucMatch = packageName.match(/(\d{2,6})\s*UC\b/i) ?? packageName.match(/\b(\d{2,6})\b/);
    if (ucMatch) {
      const value = Number(ucMatch[1]);
      if (Number.isInteger(value) && value > 0) {
        return value;
      }
    }
  }
  return null;
}

/**
 * Greedily decomposes a total UC amount into Spark voucher denominations
 * in descending order, enforcing the Spark 10-codes-per-job ceiling.
 */
export function decomposeUcToPicks(
  totalUc: number,
  maxCodes = SPARK_MAX_CODES_PER_JOB,
): UcDecompositionResult {
  if (!Number.isInteger(totalUc) || totalUc <= 0) {
    return {
      ok: false,
      targetUc: totalUc,
      reason: `Invalid UC amount: ${totalUc}`,
    };
  }

  let remaining = totalUc;
  let totalCodes = 0;
  const picks: SparkPicks = {};

  for (const denom of SPARK_DENOMINATIONS_DESC) {
    if (remaining < denom) continue;
    const count = Math.floor(remaining / denom);
    if (count > 0) {
      picks[String(denom)] = count;
      totalCodes += count;
      remaining -= count * denom;
    }
  }

  if (remaining !== 0) {
    return {
      ok: false,
      targetUc: totalUc,
      reason: `Cannot decompose ${totalUc} UC cleanly into Spark denominations (remainder ${remaining} UC)`,
    };
  }

  if (totalCodes === 0) {
    return {
      ok: false,
      targetUc: totalUc,
      reason: `No Spark denominations matched ${totalUc} UC`,
    };
  }

  if (totalCodes > maxCodes) {
    return {
      ok: false,
      targetUc: totalUc,
      reason: `Decomposed ${totalUc} UC requires ${totalCodes} codes, exceeding Spark limit of ${maxCodes} codes per job`,
    };
  }

  return {
    ok: true,
    targetUc: totalUc,
    picks,
    totalCodes,
  };
}

/**
 * Produces a deterministic canonical key for a picks map so job deduplication
 * compares identical picks regardless of object key insertion order.
 */
export function canonicalizePicks(picks: Record<string, unknown> | null | undefined): string {
  if (!picks || typeof picks !== 'object') return '{}';
  const entries = Object.entries(picks)
    .map(([k, v]) => [String(k).trim(), Number(v)] as const)
    .filter(([k, v]) => k.length > 0 && Number.isFinite(v) && v > 0)
    .sort(([a], [b]) => Number(a) - Number(b) || a.localeCompare(b));
  return JSON.stringify(Object.fromEntries(entries));
}

/**
 * Extracts bonus UC from Spark/Midasbuy reward strings like "UC* 25", "UC * 60",
 * "25 UC", "+60 UC", or comma-separated reward clauses.
 */
export function parseRewardsBonusUc(rewards: unknown): number {
  if (typeof rewards === 'number' && Number.isFinite(rewards) && rewards > 0) {
    return Math.trunc(rewards);
  }
  if (typeof rewards !== 'string') return 0;
  const trimmed = rewards.trim();
  if (!trimmed) return 0;

  let bonus = 0;
  // Match patterns like "UC* 25", "UC * 60", "UC x 25", "UC: 25"
  const ucPrefixRegex = /\bUC\s*(?:\*|x|×|:|\+)?\s*(\d+)/gi;
  let matchedPrefix = false;
  for (const match of trimmed.matchAll(ucPrefixRegex)) {
    const n = Number(match[1]);
    if (Number.isFinite(n) && n > 0) {
      bonus += Math.trunc(n);
      matchedPrefix = true;
    }
  }
  if (matchedPrefix) return bonus;

  // Fallback for patterns like "25 UC" or "+60 UC"
  const ucSuffixRegex = /\+?\s*(\d+)\s*UC\b/gi;
  for (const match of trimmed.matchAll(ucSuffixRegex)) {
    const n = Number(match[1]);
    if (Number.isFinite(n) && n > 0) {
      bonus += Math.trunc(n);
    }
  }
  return bonus;
}

/**
 * Computes exact UC credited for a single succeeded Spark redemption row:
 * Number(order_details.price) + bonusFrom(order_details.rewards).
 * Example: price=300 + rewards="UC* 25" => 325 UC; price=600 + rewards="UC* 60" => 660 UC.
 */
export function computeRowCreditedUc(row: SparkRedeemRow): number {
  const details = row.order_details;
  if (details && details.price !== undefined && details.price !== null && details.price !== '') {
    const basePrice = Number(details.price);
    if (Number.isFinite(basePrice) && basePrice > 0) {
      return Math.trunc(basePrice) + parseRewardsBonusUc(details.rewards);
    }
  }
  const denom = Number(row.denomination);
  if (Number.isFinite(denom) && denom > 0) {
    return Math.trunc(denom) + parseRewardsBonusUc(details?.rewards);
  }
  return 0;
}

/**
 * Normalizes Spark's `job.result` into a uniform row array, supporting both
 * `result.results[]` arrays and flat single-code result objects.
 */
export function normalizeSparkResultRows(result: unknown): SparkRedeemRow[] {
  if (!result) return [];
  if (Array.isArray(result)) {
    return result.filter((item): item is SparkRedeemRow => Boolean(item && typeof item === 'object'));
  }
  if (typeof result !== 'object') return [];

  const record = result as Record<string, unknown>;
  if (Array.isArray(record.results)) {
    return record.results.filter(
      (item): item is SparkRedeemRow => Boolean(item && typeof item === 'object'),
    );
  }

  // Flat single-code object shape
  const looksLikeRow =
    'success' in record ||
    'err_code' in record ||
    'error_code' in record ||
    'order_details' in record ||
    'order_number' in record ||
    'denomination' in record;
  return looksLikeRow ? [record as SparkRedeemRow] : [];
}

function extractRowErrorCode(row: SparkRedeemRow): string | null {
  const raw = row.err_code ?? row.error_code ?? row.error;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed.toUpperCase() : null;
}

function isRowSuccessful(row: SparkRedeemRow): boolean {
  const errCode = extractRowErrorCode(row);
  if (errCode) return false;
  if (typeof row.success === 'boolean') return row.success;
  if (typeof row.status === 'string') {
    const normalized = row.status.trim().toLowerCase();
    return normalized === 'success' || normalized === 'ok' || normalized === 'done';
  }
  return false;
}

function extractOrderNumber(row: SparkRedeemRow): string | null {
  const raw = row.order_details?.order_number ?? row.order_number;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function extractCharacName(row: SparkRedeemRow): string | null {
  const raw = row.order_details?.charac_name ?? row.charac_name ?? row.player_name;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Performs 3-layer validation on a Spark `status: "done"` job payload.
 * Never trusts HTTP 200 + job status="done" alone — inspects every normalized row.
 */
export function evaluateSparkJobResult(input: {
  result: unknown;
  targetUc: number;
  expectedCodes: number;
  fallbackCharacName?: string | null;
}): SparkJobEvaluation {
  const rows = normalizeSparkResultRows(input.result);
  const resultRecord =
    input.result && typeof input.result === 'object' && !Array.isArray(input.result)
      ? (input.result as Record<string, unknown>)
      : null;

  const succeededRows: SparkRedeemRow[] = [];
  const failedRows: SparkRedeemRow[] = [];
  const errorCodes = new Set<string>();
  const failureMessages: string[] = [];
  const midasbuyOrderNumbers: string[] = [];
  let characName: string | undefined =
    typeof resultRecord?.charac_name === 'string' && resultRecord.charac_name.trim()
      ? resultRecord.charac_name.trim()
      : input.fallbackCharacName?.trim() || undefined;

  for (const row of rows) {
    const rowCharac = extractCharacName(row);
    if (!characName && rowCharac) {
      characName = rowCharac;
    }

    if (isRowSuccessful(row)) {
      succeededRows.push(row);
      const orderNo = extractOrderNumber(row);
      if (orderNo && !midasbuyOrderNumbers.includes(orderNo)) {
        midasbuyOrderNumbers.push(orderNo);
      }
    } else {
      failedRows.push(row);
      const errCode = extractRowErrorCode(row);
      if (errCode) errorCodes.add(errCode);
      const msg =
        (typeof row.msg === 'string' && row.msg.trim()) ||
        (typeof row.message === 'string' && row.message.trim()) ||
        errCode ||
        'Redeem row failed';
      if (!failureMessages.includes(msg)) {
        failureMessages.push(msg);
      }
    }
  }

  const missingRows = Math.max(0, input.expectedCodes - rows.length);
  const totalFailedCount = failedRows.length + missingRows;
  if (missingRows > 0) {
    failureMessages.push(
      `Expected ${input.expectedCodes} redeem row(s) but Spark returned ${rows.length}`,
    );
  }

  const creditedUc = succeededRows.reduce((sum, row) => sum + computeRowCreditedUc(row), 0);
  const remainingUc = Math.max(0, input.targetUc - creditedUc);
  const errorCodeList = [...errorCodes];

  if (
    succeededRows.length === input.expectedCodes &&
    totalFailedCount === 0 &&
    input.expectedCodes > 0
  ) {
    return {
      outcome: 'FULL_SUCCESS',
      targetUc: input.targetUc,
      expectedCodes: input.expectedCodes,
      succeededCount: succeededRows.length,
      failedCount: 0,
      creditedUc: creditedUc > 0 ? creditedUc : input.targetUc,
      remainingUc: 0,
      midasbuyOrderNumbers,
      ...(characName ? { characName } : {}),
      errorCodes: [],
      reason: 'All Spark UC codes redeemed successfully',
    };
  }

  if (succeededRows.length > 0) {
    const summary =
      errorCodeList.length > 0 ? errorCodeList.join(', ') : failureMessages.join('; ') || 'Partial failure';
    return {
      outcome: 'PARTIAL_SUCCESS',
      targetUc: input.targetUc,
      expectedCodes: input.expectedCodes,
      succeededCount: succeededRows.length,
      failedCount: totalFailedCount,
      creditedUc,
      remainingUc,
      midasbuyOrderNumbers,
      ...(characName ? { characName } : {}),
      errorCodes: errorCodeList,
      reason: `Partial Spark UC credit (${creditedUc}/${input.targetUc} UC credited, ${remainingUc} UC remaining): ${summary}`,
    };
  }

  const failSummary =
    errorCodeList.length > 0
      ? errorCodeList.join(', ')
      : failureMessages.join('; ') || 'Spark returned no successful redemption rows';
  return {
    outcome: 'FULL_FAILURE',
    targetUc: input.targetUc,
    expectedCodes: input.expectedCodes,
    succeededCount: 0,
    failedCount: Math.max(totalFailedCount, input.expectedCodes),
    creditedUc: 0,
    remainingUc: input.targetUc,
    midasbuyOrderNumbers,
    ...(characName ? { characName } : {}),
    errorCodes: errorCodeList,
    reason: `Spark redemption failed: ${failSummary}`,
  };
}
