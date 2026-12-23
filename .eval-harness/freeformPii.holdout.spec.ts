import { afterEach, describe, expect, it } from 'vitest';
import { PrivacyGuard, isValidIban } from '../server/src/privacy/PrivacyGuard.js';
import { SanitizationResultSchema } from '@oscar/shared';

/**
 * Freeform-prose PL/DE/EN holdout cases for the deterministic Tier-1 engine.
 *
 * Tier-2 (ML NER) cases, intentionally NOT asserted here:
 *  - arbitrary lowercase, un-cued personal names ("rozmawiałem z kowalski")
 *  - city-vs-person disambiguation without context ("Essen" / "Marek" / "Berlin" as surname)
 *  - street addresses without a street cue or postal code
 */
const mask = (text: string) => SanitizationResultSchema.parse(PrivacyGuard.mask(text));

describe('Adversarial Holdout — freeform PL/DE/EN prose PII', () => {
  afterEach(() => {
    PrivacyGuard.setPipeline(undefined);
  });

  describe('Multilingual password/secret labels in sentences', () => {
    const cases: Array<[string, string, string]> = [
      ['PL hasło', 'Cześć, moje hasło: Zx9!kQ@7-p_2 proszę nie przekazuj dalej.', 'Zx9!kQ@7-p_2'],
      ['PL super tajne hasło', 'Zapisz, super tajne hasło: Mi$ioWo-77!_x do serwera.', 'Mi$ioWo-77!_x'],
      ['EN pass', 'For the wifi router the pass: Tr0ub4dor&3-x_Y is fine.', 'Tr0ub4dor&3-x_Y'],
      ['EN pwd', 'Server login, pwd: q!W@e#R-t_9Zz, then restart.', 'q!W@e#R-t_9Zz'],
      ['DE passwort', 'Bitte notieren: Passwort: Hund!Katze@2024-x für das Portal.', 'Hund!Katze@2024-x'],
      ['DE kennwort', 'Das neue Kennwort: Sommer_Sonne!88-Qz wurde gesetzt.', 'Sommer_Sonne!88-Qz'],
      ['PL klucz', 'Do API użyj tego, klucz: aB3!dE5@gH7-jK9_mN1 i nie loguj.', 'aB3!dE5@gH7-jK9_mN1'],
    ];

    it.each(cases)('masks secret value after label (%s) and does not leak it', (_n, input, secret) => {
      const r = mask(input);
      expect(r.sanitizedText).not.toContain(secret);
      expect(r.tokens.some((t) => t.type === 'SECRET_KEY')).toBe(true);
      expect(r.riskLevel).toBe('HIGH');
    });

    it('does not swallow the whole sentence after the secret', () => {
      const r = mask('Moje hasło: Zx9!kQ@7-p_2 a spotkanie jest jutro.');
      expect(r.sanitizedText).not.toContain('Zx9!kQ@7-p_2');
      expect(r.sanitizedText).toContain('spotkanie');
    });

    it('does not tag a plain label without a value as a secret', () => {
      const r = mask('Zapomniałem hasła, muszę je zresetować.');
      expect(r.tokens.some((t) => t.type === 'SECRET_KEY')).toBe(false);
    });
  });

  describe('Full street addresses with postal code and city', () => {
    const cases: Array<[string, string, string, string]> = [
      ['DE', 'Bitte schick es an Hannoverstr. 23, 32414 Essen, danke.', 'Hannoverstr. 23, 32414 Essen', '32414'],
      ['DE long', 'Ich wohne in der Musterstraße 5, 10115 Berlin seit Jahren.', 'Musterstraße 5, 10115 Berlin', '10115'],
      ['PL ul.', 'Wyślij paczkę na ul. Długa 12/4, 00-950 Warszawa jutro.', 'ul. Długa 12/4, 00-950 Warszawa', '00-950'],
      ['PL al.', 'Mieszkam przy al. Jerozolimskich 44, 31-154 Kraków od roku.', 'al. Jerozolimskich 44, 31-154 Kraków', '31-154'],
    ];

    it.each(cases)('masks full address and never tags postal code as PHONE (%s)', (_n, input, address, postal) => {
      const r = mask(input);
      expect(r.tokens.some((t) => t.type === 'PHONE')).toBe(false);
      expect(r.tokens.some((t) => t.type === 'ADDRESS')).toBe(true);
      expect(r.sanitizedText).not.toContain(postal);
      // The full address (street + number + postal + city) must be gone from output.
      const streetName = address.split(',')[0]!;
      expect(r.sanitizedText).not.toContain(streetName);
      expect(r.sanitizedText).not.toContain(address);
    });

    it('keeps a real phone number alongside an address tagged as PHONE exactly once', () => {
      const r = mask('Zadzwoń 601 234 567, adres: ul. Długa 12, 00-950 Warszawa.');
      expect(r.tokens.filter((t) => t.type === 'PHONE')).toHaveLength(1);
      expect(r.sanitizedText).not.toContain('00-950');
      expect(r.sanitizedText).not.toContain('601 234 567');
    });
  });

  describe('IBAN-shaped strings are not split into PHONE tokens', () => {
    const valid = [
      'PL61 1090 1014 0000 0712 1981 2874',
      'PL61109010140000071219812874',
      'DE89 3704 0044 0532 0130 00',
      'GB82 WEST 1234 5698 7654 32',
    ];
    // Deliberately wrong MOD-97 check digits (same shape).
    const invalid = [
      'PL62 1090 1014 0000 0712 1981 2874',
      'DE88 3704 0044 0532 0130 00',
      'PL00 1234 5678 9012 3456 7890 1234',
    ];

    it('fixtures: valid IBANs pass MOD-97 and invalid ones fail', () => {
      for (const v of valid) expect(isValidIban(v)).toBe(true);
      for (const v of invalid) expect(isValidIban(v)).toBe(false);
    });

    it.each(valid)('valid IBAN "%s" is a single IBAN token with no PHONE fragments', (iban) => {
      const r = mask(`Proszę przelać środki na konto ${iban} do piątku.`);
      expect(r.tokens.filter((t) => t.type === 'PHONE')).toHaveLength(0);
      expect(r.tokens.filter((t) => t.type === 'IBAN')).toHaveLength(1);
      expect(r.sanitizedText).not.toMatch(/\d{4}/);
    });

    it.each(invalid)('invalid-checksum IBAN-shaped "%s" never yields multiple PHONE tokens and leaks no digit chunks', (iban) => {
      const r = mask(`Please wire to ${iban} by Friday.`);
      expect(r.tokens.filter((t) => t.type === 'PHONE').length).toBeLessThanOrEqual(1);
      expect(r.sanitizedText).not.toMatch(/\d{4}\s?\d{4}/);
    });

    it('DE prose: IBAN in sentence is masked as one token', () => {
      const r = mask('Meine IBAN lautet DE89 3704 0044 0532 0130 00, BIC COBADEFFXXX.');
      expect(r.tokens.filter((t) => t.type === 'PHONE')).toHaveLength(0);
      expect(r.sanitizedText).not.toContain('0532');
      expect(r.sanitizedText).not.toContain('3704');
    });
  });
});
