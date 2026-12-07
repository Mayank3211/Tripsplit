import { describe, expect, it } from 'vitest';
import type { PostgrestError } from '@supabase/supabase-js';
import { conflictVersion, describeError, failure, tokenOf, toFailure } from '@/server/errors';

const pgError = (message: string, details = ''): PostgrestError => ({
  message,
  details,
  hint: '',
  code: 'P0001',
  name: 'PostgrestError',
  toJSON: () => ({ name: 'PostgrestError', message, details, hint: '', code: 'P0001' }),
});

describe('error token extraction', () => {
  it('takes the first all-caps token of a Postgres exception', () => {
    expect(tokenOf(pgError('EXPENSE_CONFLICT'))).toBe('EXPENSE_CONFLICT');
    expect(tokenOf(pgError('P0001: SPLIT_MISMATCH'))).toBe('SPLIT_MISMATCH');
    expect(tokenOf(pgError('  INELIGIBLE_AUTO_SHARE  '))).toBe('INELIGIBLE_AUTO_SHARE');
    expect(tokenOf(pgError('23503: insert or update violates foreign key'))).toBeUndefined();
  });

  it('ignores natural-language messages', () => {
    expect(tokenOf(pgError('duplicate key value violates unique constraint'))).toBeUndefined();
    expect(tokenOf(null)).toBeUndefined();
  });

  it('maps tokens to copy and never leaks SQL', () => {
    expect(describeError(pgError('EXPENSE_CONFLICT')).code).toBe('EXPENSE_CONFLICT');
    expect(describeError(pgError('EXPENSE_CONFLICT')).message).toMatch(/someone else/i);
    expect(describeError(pgError('SOMETHING_UNKNOWN')).message).toMatch(/something went wrong/i);
    expect(describeError(pgError('violates check constraint "amount_positive"')).message).toMatch(
      /something went wrong/i,
    );
  });

  it('builds typed failures', () => {
    const result = toFailure<{ id: string }>(pgError('TRIP_CLOSED'));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('TRIP_CLOSED');
      expect(result.message).toMatch(/closed/i);
    }

    expect(failure('INVALID_INPUT', 'Nope')).toEqual({
      ok: false,
      code: 'INVALID_INPUT',
      message: 'Nope',
    });
  });

  it('reads the current version out of an expense conflict detail', () => {
    expect(conflictVersion(pgError('EXPENSE_CONFLICT', 'current_version=7'))).toBe(7);
    expect(conflictVersion(pgError('EXPENSE_CONFLICT', 'nothing here'))).toBeUndefined();
    expect(conflictVersion(null)).toBeUndefined();
  });
});
