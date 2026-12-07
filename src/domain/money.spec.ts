import { describe, expect, it } from 'vitest';
import {
  formatPaise,
  paiseFromMajorUnits,
  paiseFromString,
  paiseToMajorUnits,
  percentOf,
  toChartNumber,
} from '@/domain/money';

describe('money', () => {
  it('parses major units exactly', () => {
    expect(paiseFromMajorUnits('1234.56')).toBe(123456n);
    expect(paiseFromMajorUnits('1234.5')).toBe(123450n);
    expect(paiseFromMajorUnits('0.01')).toBe(1n);
    expect(paiseFromMajorUnits('1,234.56')).toBe(123456n);
    expect(paiseFromMajorUnits('12,34,567.89')).toBe(123456789n);
    expect(paiseFromMajorUnits('1234.567')).toBeNull();
    expect(paiseFromMajorUnits('abc')).toBeNull();
  });

  it('round-trips through decimal strings without precision loss', () => {
    const value = 9007199254740993n; // 2^53 + 1, beyond Number
    expect(paiseFromString(value.toString())).toBe(value);
    expect(paiseFromMajorUnits(paiseToMajorUnits(value))).toBe(value);
  });

  it('formats with Indian grouping', () => {
    expect(formatPaise(123456n)).toBe('₹1,234.56');
    expect(formatPaise(-500n)).toBe('-₹5.00');
    expect(formatPaise(123456789n)).toBe('₹12,34,567.89');
  });

  it('computes exact percentages with integer math', () => {
    expect(percentOf(1n, 3n)).toBe('33.3');
    expect(percentOf(2n, 3n)).toBe('66.6');
    expect(percentOf(0n, 0n)).toBe('0.0');
    expect(percentOf(1n, 1n)).toBe('100.0');
  });

  it('refuses to convert unsafe chart values', () => {
    expect(toChartNumber(123n)).toBe(123);
    expect(() => toChartNumber(BigInt(Number.MAX_SAFE_INTEGER) + 1n)).toThrow();
  });
});
