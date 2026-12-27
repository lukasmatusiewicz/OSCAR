import { describe, it, expect } from 'vitest';
import {
  DeterministicFallbackExtractor,
  stripCommandPrefixes,
  deduplicateSummaryMetadata,
  ExtractedTaskSchema,
} from '@oscar/shared';

describe('Shared DeterministicFallbackExtractor Suite (@oscar/shared)', () => {
  it('extracts structured task metadata, priority, category, subtasks, and PII tokens directly from @oscar/shared', () => {
    const memo =
      'Please remind me to call [PERSON_1] at [ADDRESS_1] regarding 2500 EUR invoice ASAP\n' +
      '- Confirm IBAN [IBAN_1]\n' +
      '- Prepare summary\n' +
      'note: verify quarterly budget';

    const extracted = DeterministicFallbackExtractor.extract(memo);
    expect(ExtractedTaskSchema.safeParse(extracted).success).toBe(true);
    expect(extracted.title).toBe('Call [PERSON_1] at [ADDRESS_1] regarding 2500 EUR invoice ASAP');
    expect(extracted.category).toBe('FINANCE');
    expect(extracted.priority).toBe('URGENT');
    expect(extracted.contactPerson).toBe('[PERSON_1]');
    expect(extracted.location).toBe('[ADDRESS_1]');
    expect(extracted.amount).toBe('2500 EUR');
    expect(extracted.subtasks).toHaveLength(2);
    expect(extracted.summary).toContain('• 👤 Contact: [PERSON_1]');
    expect(extracted.summary).toContain('• 📍 Location: [ADDRESS_1]');
    expect(extracted.summary).toContain('• 💰 Amount: 2500 EUR');
    expect(extracted.summary).toContain('• 📝 Notes: verify quarterly budget; [IBAN_1]');

    const withMeta = DeterministicFallbackExtractor.extractWithMetadata(memo);
    expect(withMeta.provenance).toBe('DETERMINISTIC_FALLBACK');
    expect(withMeta.modelVersion).toBe('rule-based-v1');
    expect(withMeta.task.title).toBe(extracted.title);
  });

  it('stripCommandPrefixes removes multilingual greetings and directive fillers', () => {
    expect(stripCommandPrefixes('Hey team, please remind me to submit quarterly report')).toBe(
      'Submit quarterly report',
    );
    expect(stripCommandPrefixes('Cześć, przypomnij mi żeby wysłać fakturę')).toBe('Wysłać fakturę');
    expect(stripCommandPrefixes('Hallo, vergiss nicht zu bezahlen')).toBe('Bezahlen');
  });

  it('deduplicateSummaryMetadata keeps only the first occurrence of each metadata bullet type', () => {
    const summary = [
      'Project sync',
      '• 👤 Contact: Anna Nowak',
      '• 👤 Contact: Duplicate Contact',
      '• 📍 Location: Berlin',
      '• 📍 Location: Duplicate Location',
      '• 💰 Amount: 500 EUR',
      '• 💰 Amount: 999 EUR',
    ].join('\n');

    const deduped = deduplicateSummaryMetadata(summary);
    expect(deduped).toContain('• 👤 Contact: Anna Nowak');
    expect(deduped).not.toContain('Duplicate Contact');
    expect(deduped).toContain('• 📍 Location: Berlin');
    expect(deduped).not.toContain('Duplicate Location');
    expect(deduped).toContain('• 💰 Amount: 500 EUR');
    expect(deduped).not.toContain('999 EUR');
  });

  describe('ReDoS regression & clause/address preservation', () => {
    it('handles 50,000+ char punctuation, whitespace, and letter flood inputs in linear time (< 200ms)', () => {
      const inputs = [
        `Check invoice${'.?!,:; \t'.repeat(7_000)}`,
        `${'a'.repeat(50_000)}.${' '.repeat(50_000)}`,
        `ul. ${'abcdefghij '.repeat(5_000)}`,
        `${'Abcdefghij '.repeat(5_000)}no suffix`,
        `123 ${'Abcdefghij '.repeat(5_000)}`,
      ];

      for (const input of inputs) {
        const start = performance.now();
        const extracted = DeterministicFallbackExtractor.extract(input);
        const elapsedMs = performance.now() - start;

        expect(ExtractedTaskSchema.safeParse(extracted).success).toBe(true);
        expect(elapsedMs).toBeLessThan(200);
      }
    });

    it('preserves multi-sentence clause splitting, CRLF handling, and decimal amounts without splitting on digits', () => {
      const memo = 'Pay 12.50 EUR for hosting.\r\nConfirm receipt tomorrow!\nThank you? Yes.';
      const extracted = DeterministicFallbackExtractor.extract(memo);

      expect(extracted.title).toBe('Pay 12.50 EUR for hosting');
      expect(extracted.amount).toBe('12.50 EUR');
      expect(extracted.summary).toContain('Confirm receipt tomorrow');
      expect(extracted.summary).toContain('Thank you');
      expect(extracted.summary).toContain('Yes');
    });

    it('strips trailing punctuation from title and extra clauses', () => {
      const memo = 'Review quarterly report...:;?! \nVerify numbers,;:.';
      const extracted = DeterministicFallbackExtractor.extract(memo);

      expect(extracted.title).toBe('Review quarterly report');
      expect(extracted.summary).toContain('Verify numbers');
      expect(extracted.summary).not.toMatch(/Verify numbers[,;:.]/);
    });

    it('preserves PL, DE, and EN street address extraction', () => {
      const cases = [
        { memo: 'Meet at ul. Marszałkowska 12a tomorrow', expected: /Marszałkowska 12a/i },
        { memo: 'Visit Friedrichstraße 42 next week', expected: /Friedrichstraße 42/i },
        { memo: 'Deliver package to 221 Baker Street', expected: /221 Baker Street/i },
        { memo: 'Pick up docs at Oak Avenue 15b', expected: /Oak Avenue 15b/i },
      ];

      for (const { memo, expected } of cases) {
        const extracted = DeterministicFallbackExtractor.extract(memo);
        expect(extracted.location).toMatch(expected);
      }
    });
  });
});
