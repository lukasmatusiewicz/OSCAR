import { describe, it, expect } from 'vitest';
import {
  maskDeterministicPii,
  detectClientTokens,
  rehydrateTokens,
  isValidPesel,
  isValidIban,
  isGermanSteuerId,
  isValidSsn,
  isValidSingleName,
  TOKEN_PATTERN,
} from '@oscar/shared';
import { PrivacyGuard } from '../../src/privacy/PrivacyGuard.js';

describe('Shared PiiDetector Suite (@oscar/shared)', () => {
  describe('Validators: PESEL, IBAN MOD-97, Steuer-ID, SSN, Single Name', () => {
    it('validates compact and space-separated Polish PESEL numbers with statutory checksum', () => {
      expect(isValidPesel('90010112349')).toBe(true);
      expect(isValidPesel('44051401359')).toBe(true);
      expect(isValidPesel('44 05 14 01 359')).toBe(true);
      expect(isValidPesel('90 01 01 12 349')).toBe(true);
      expect(isValidPesel('90010112348')).toBe(false);
      expect(isValidPesel('44 05 14 01 350')).toBe(false);
      expect(isValidPesel('123')).toBe(false);
    });

    it('validates international IBANs using ISO 13616 MOD-97 checksum', () => {
      expect(isValidIban('DE89 3704 0044 0532 0130 00')).toBe(true);
      expect(isValidIban('PL61109010140000071219812874')).toBe(true);
      expect(isValidIban('GB29 NWBK 6016 1331 9268 19')).toBe(true);
      expect(isValidIban('DE89 3704 0044 0532 0130 01')).toBe(false);
      expect(isValidIban('XX00INVALID')).toBe(false);
    });

    it('validates German Steuer-ID with formatted, tax-context, structural, and phone-exclusion rules', () => {
      expect(isGermanSteuerId('03 245 678 912', 'plain text', 0)).toBe(true);
      expect(isGermanSteuerId('03 245 678 912', '+03 245 678 912', 1)).toBe(false);
      expect(isGermanSteuerId('03245678912', 'Steuer-ID 03245678912 hier', 10)).toBe(true);
      expect(isGermanSteuerId('11234567890', 'Unmarked 11234567890', 9)).toBe(true);
      expect(isGermanSteuerId('01234567890', 'Unmarked 01234567890', 9)).toBe(false);
      expect(isGermanSteuerId('11223456789', 'Unmarked 11223456789', 9)).toBe(false);
    });

    it('validates US SSNs and rejects invalid area/group/serial numbers', () => {
      expect(isValidSsn('123-45-6789')).toBe(true);
      expect(isValidSsn('000-12-3456')).toBe(false);
      expect(isValidSsn('666-12-3456')).toBe(false);
      expect(isValidSsn('900-12-3456')).toBe(false);
      expect(isValidSsn('123-00-4567')).toBe(false);
      expect(isValidSsn('123-45-0000')).toBe(false);
    });

    it('validates single person names and filters out common non-name nouns and stop words', () => {
      expect(isValidSingleName('markiem')).toBe(true);
      expect(isValidSingleName('beatą')).toBe(true);
      expect(isValidSingleName('anna')).toBe(true);
      expect(isValidSingleName('mlekiem')).toBe(false);
      expect(isValidSingleName('sobą')).toBe(false);
      expect(isValidSingleName('tomorrow')).toBe(false);
      expect(isValidSingleName('berlin')).toBe(false);
    });
  });

  describe('maskDeterministicPii, detectClientTokens, and rehydrateTokens', () => {
    it('masks multi-category PII including spaced PESEL, IBAN, secret keys, and Unicode evasion', () => {
      const secret = 'sk-' + 'abcdef12345678901234567890';
      const input = `Transfer 500 EUR to DE89 3704 0044 0532 0130 00, PESEL 44 05 14 01 359, email ł\u200Bukasz@ex\u200Bample.com, key ${secret}`;
      const masked = maskDeterministicPii(input);

      expect(masked.riskLevel).toBe('HIGH');
      expect(masked.tokenCount).toBe(5);
      expect(masked.sanitizedText).not.toContain('DE89 3704 0044 0532 0130 00');
      expect(masked.sanitizedText).not.toContain('44 05 14 01 359');
      expect(masked.sanitizedText).not.toContain(secret);
      expect(TOKEN_PATTERN.test(masked.sanitizedText)).toBe(true);

      const restored = rehydrateTokens(masked.sanitizedText, masked.tokens);
      expect(restored).toBe(input);
    });

    it('detectClientTokens mirrors maskDeterministicPii tokens, riskLevel, and sanitizedText', () => {
      const clientRes = detectClientTokens('Meeting with Jan Kowalski in Berlin at 1500 PLN');
      expect(clientRes.riskLevel).toBe('HIGH');
      expect(clientRes.tokens.some((t) => t.type === 'PERSON')).toBe(true);
      expect(clientRes.tokens.some((t) => t.type === 'ADDRESS')).toBe(true);
      expect(clientRes.tokens.some((t) => t.type === 'AMOUNT_MONEY')).toBe(true);
      expect(clientRes.sanitizedText).toContain('[PERSON_1]');
    });

    it('promotes Tier 3 prefixed 9-digit IDs over partial PHONE spans without overriding full PHONE/AMOUNT_MONEY matches', () => {
      const cases = [
        {
          text: 'Numer polisy ubezpieczenia POL-987654321 dla pacjenta',
          type: 'HEALTH_DATA',
          value: 'POL-987654321',
        },
        {
          text: 'Numer dokumentu tożsamości dowód ID-987654321 dla urzędu',
          type: 'NATIONAL_ID',
          value: 'ID-987654321',
        },
        {
          text: 'versichert bei krankenkasse TK-987654321',
          type: 'HEALTH_DATA',
          value: 'TK-987654321',
        },
        {
          text: 'personalausweis PA-123456789',
          type: 'NATIONAL_ID',
          value: 'PA-123456789',
        },
      ] as const;

      for (const item of cases) {
        const clientRes = detectClientTokens(item.text);
        const serverRes = PrivacyGuard.mask(item.text);
        expect(clientRes.tokens).toHaveLength(1);
        expect(clientRes.tokens[0].type).toBe(item.type);
        expect(clientRes.tokens[0].originalValue).toBe(item.value);
        expect(serverRes.tokens).toHaveLength(1);
        expect(serverRes.tokens[0].type).toBe(item.type);
        expect(serverRes.tokens[0].originalValue).toBe(item.value);
      }

      const phoneNearPolicy = PrivacyGuard.mask('Insurance phone +48601234567');
      expect(phoneNearPolicy.tokens).toHaveLength(1);
      expect(phoneNearPolicy.tokens[0].type).toBe('PHONE');
      expect(phoneNearPolicy.tokens[0].originalValue).toBe('+48601234567');

      const amountNearPolicy = PrivacyGuard.mask('Insurance policy costs 100000 PLN');
      expect(amountNearPolicy.tokens).toHaveLength(1);
      expect(amountNearPolicy.tokens[0].type).toBe('AMOUNT_MONEY');
      expect(amountNearPolicy.tokens[0].originalValue).toBe('100000 PLN');
    });

    it('rehydrateTokens restores nested objects, arrays, and contactPerson nominative forms atomically', () => {
      const tokenMap = new Map<string, string>([
        ['[PERSON_1]', 'janem kowalskim'],
        ['[ADDRESS_1]', 'ul. marszałkowska 10'],
        ['[ADDRESS_10]', 'berlin'],
      ]);
      const payload = {
        title: 'Call [PERSON_1] at [ADDRESS_1] or [ADDRESS_10]',
        contactPerson: '[PERSON_1]',
        subtasks: [{ title: 'Visit [ADDRESS_10]', completed: false }],
        createdAt: new Date('2026-12-03T12:00:00.000Z'),
        count: 1,
      };

      const restored = rehydrateTokens(payload, tokenMap);
      expect(restored.title).toBe('Call Janem Kowalskim at ul. Marszałkowska 10 or Berlin');
      expect(restored.contactPerson).toBe('Jan Kowalski');
      expect(restored.subtasks[0].title).toBe('Visit Berlin');
      expect(restored.createdAt).toBe(payload.createdAt);
      expect(restored.count).toBe(1);
    });

    it('resets Tier-2 ML pipeline state via PrivacyGuard.resetTier2()', async () => {
      PrivacyGuard.setPipeline(async () => []);
      expect(await PrivacyGuard.getPipeline()).not.toBeNull();
      PrivacyGuard.resetTier2();
      expect(await PrivacyGuard.getPipeline()).toBeNull();
    });
  });
});
