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
    expect(stripCommandPrefixes('Cześć, przypomnij mi żeby wysłać fakturę')).toBe(
      'Wysłać fakturę',
    );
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
});
