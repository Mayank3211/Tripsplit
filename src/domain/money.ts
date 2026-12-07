import type { Paise, PaiseString } from './types';

/**
 * Money helpers. BigInt only — never use JS numbers for monetary arithmetic.
 * The single place where a number is allowed is chart rendering, guarded by
 * `toChartNumber` below.
 */

const PAISE_DIGITS = /^-?\d+$/;

export function paiseFromString(value: PaiseString): Paise {
  if (!PAISE_DIGITS.test(value)) {
    throw new Error(`Invalid paise string: ${value}`);
  }
  return BigInt(value);
}

export function paiseToString(value: Paise): PaiseString {
  return value.toString();
}

/** Accepts "1234.56", "1234", "1,234.5" and returns exact paise. */
export function paiseFromMajorUnits(input: string): Paise | null {
  const cleaned = input.replace(/[\s,_]/g, '');
  if (!/^\d*(\.\d{0,2})?$/.test(cleaned) || cleaned === '' || cleaned === '.') {
    return null;
  }
  const [whole, fraction = ''] = cleaned.split('.');
  const padded = (fraction + '00').slice(0, 2);
  return BigInt(whole || '0') * 100n + BigInt(padded || '0');
}

export function paiseToMajorUnits(value: Paise): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = abs / 100n;
  const fraction = (abs % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${whole}.${fraction}`;
}

/** Indian digit grouping (12,34,567) done on the string — no Number() cast. */
function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  let rest = digits.slice(0, -3);
  const parts: string[] = [];
  while (rest.length > 2) {
    parts.unshift(rest.slice(-2));
    rest = rest.slice(0, -2);
  }
  if (rest) parts.unshift(rest);
  return `${parts.join(',')},${last3}`;
}

/** "₹1,240.50" — Indian digit grouping, exact for any bigint. */
export function formatPaise(value: Paise, currency = 'INR'): string {
  const code = currency.trim();
  const symbol = code === 'INR' ? '₹' : `${code} `;
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = groupIndian((abs / 100n).toString());
  const fraction = (abs % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${symbol}${whole}.${fraction}`;
}

export function absPaise(value: Paise): Paise {
  return value < 0n ? -value : value;
}

/**
 * Chart libraries only accept numbers. This guard guarantees we never lose
 * precision: a monetary chart value must be a safe integer.
 */
export function toChartNumber(value: Paise): number {
  const max = BigInt(Number.MAX_SAFE_INTEGER);
  if (value > max || value < -max) {
    throw new Error('Value exceeds safe chart range');
  }
  return Number(value);
}

/** Major-unit number for charts (₹ not paise). */
export function toChartRupees(value: Paise): number {
  return toChartNumber(value) / 100;
}

/** Deterministic percentage with one decimal, integer math only. */
export function percentOf(part: Paise, total: Paise): string {
  if (total === 0n) return '0.0';
  const tenths = (part * 1000n) / total;
  return `${tenths / 10n}.${tenths % 10n}`;
}
