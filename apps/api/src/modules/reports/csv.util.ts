import { ReportColumnDef } from './reports.types';

const FORMULA_PREFIX_REGEX = /^[=+\-@\t\r]/;

export interface EscapeCsvOptions {
  neutralizeFormula?: boolean;
}

/** Formats a single CSV cell per RFC-4180 and neutralizes spreadsheet formula prefixes on text cells. */
export function escapeCsvCell(value: unknown, options: EscapeCsvOptions = {}): string {
  const neutralizeFormula = options.neutralizeFormula ?? true;
  if (value === null || value === undefined) {
    return '';
  }

  let text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (neutralizeFormula && FORMULA_PREFIX_REGEX.test(text)) {
    text = `'${text}`;
  }

  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/** Serializes report rows into RFC-4180 CSV using column definitions. */
export function serializeCsv(
  columns: readonly ReportColumnDef[],
  rows: readonly Record<string, unknown>[],
): string {
  const headerLine = columns
    .map((col) => escapeCsvCell(col.label, { neutralizeFormula: true }))
    .join(',');

  const bodyLines = rows.map((row) =>
    columns
      .map((col) =>
        escapeCsvCell(row[col.key], {
          neutralizeFormula: !col.numeric,
        }),
      )
      .join(','),
  );

  return [headerLine, ...bodyLines].join('\r\n');
}
