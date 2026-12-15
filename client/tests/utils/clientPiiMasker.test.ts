import { describe, it, expect } from 'vitest';
import { maskClientPii } from '../../src/utils/clientPiiMasker';

describe('clientPiiMasker', () => {
  it('masks PII while preserving pre-detected token spans and reusing duplicate entity tokens', () => {
    const raw =
      'Call Alice Newman, Jane Roe, Bob Miller and Bob Miller at alice@example.com or bob@example.com';
    const firstIndex = raw.indexOf('Alice Newman');
    const secondIndex = raw.indexOf('Jane Roe');
    const result = maskClientPii(raw, [
      {
        token: '[PERSON_2]',
        type: 'PERSON',
        originalValue: 'Alice Newman',
        startIndex: firstIndex,
        endIndex: firstIndex + 'Alice Newman'.length,
      },
      {
        token: '[PERSON_1]',
        type: 'PERSON',
        originalValue: 'Jane Roe',
        startIndex: secondIndex,
        endIndex: secondIndex + 'Jane Roe'.length,
      },
    ]);

    expect(result.hasPII).toBe(true);
    expect(result.sanitizedText).toContain('[PERSON_2]');
    expect(result.sanitizedText).toContain('[PERSON_1]');
    expect(result.sanitizedText).toContain('[PERSON_3]');
    expect(result.sanitizedText).toContain('[EMAIL_1]');
    expect(result.sanitizedText).toContain('[EMAIL_2]');
    expect(result.sanitizedText).not.toContain('alice@example.com');
  });

  it('applies defense-in-depth masking for explicitly labeled 11-digit PESEL numbers', () => {
    const result = maskClientPii('Check PESEL: 12345678901 before filing');

    expect(result.hasPII).toBe(true);
    expect(result.sanitizedText).toBe('Check PESEL: [NATIONAL_ID_1] before filing');
    expect(result.detectedTokens).toEqual([{ token: '[NATIONAL_ID_1]', type: 'NATIONAL_ID' }]);
  });
});
