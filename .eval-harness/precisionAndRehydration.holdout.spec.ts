import { afterEach, describe, expect, it } from 'vitest';
import { PrivacyGuard, rehydrate } from '../server/src/privacy/PrivacyGuard.js';
import { SanitizationResultSchema } from '@oscar/shared';

/**
 * Systemic black-box invariants of PrivacyGuard across PL/DE/EN multiline documents.
 * All data is synthetic (example.* domains, fake numbers).
 */
const mask = (text: string) => SanitizationResultSchema.parse(PrivacyGuard.mask(text));
const personValues = (text: string) =>
  mask(text)
    .tokens.filter((t) => t.type === 'PERSON')
    .map((t) => t.originalValue);

describe('Adversarial Holdout — precision & rehydration invariants', () => {
  afterEach(() => {
    PrivacyGuard.setPipeline(undefined);
  });

  describe('1. Exact zero-loss round-trip rehydration', () => {
    const docs: Array<[string, string]> = [
      [
        'DE document with umlauts, ß, house number suffix 15a',
        [
          'Versicherungsantrag',
          '',
          'Antragsteller: Jürgen Müller',
          'Adresse: Große Straße 15a, 50667 Köln',
          'E-Mail: juergen.mueller@example.com',
          '',
          'Selbstbeteiligung Vollkasko: 500 EUR',
          'Jährliche Fahrleistung: 12000 km',
          'Grüße aus Düsseldorf – Weißbier & Süßes',
        ].join('\n'),
      ],
      [
        'PL document with diacritics and header',
        [
          'FAKTURA VAT',
          '',
          'Sprzedawca: Dział Księgowości',
          'Kontakt: Zofia Zielińska, zofia.zielinska@example.org',
          'Telefon: +48 601 234 567',
          'Adres: ul. Łąkowa 7a/3, 00-950 Warszawa',
          'Żółć gęślą jaźń — zażółć gęślą jaźń.',
        ].join('\n'),
      ],
      [
        'EN document with mixed case, colons and blank lines',
        [
          'Master Services Agreement',
          '',
          'Client: Hannah Brooks <hannah.brooks@example.net>',
          'Service Level Target: 99.9%',
          '',
          '',
          'Annual License Fee: 1200 USD',
          'iPhone, eBay and McDonald are written as-is; 15a stays 15a.',
        ].join('\n'),
      ],
      [
        'CRLF and trailing newline',
        'Zeile eins\r\nKontakt: raj.patel@example.com\r\n\r\nEnde 15a\r\n',
      ],
    ];

    it.each(docs)('rehydrate(mask(x)) === x for %s', (_n, input) => {
      const r = mask(input);
      expect(rehydrate(r.sanitizedText, r.tokens)).toBe(input);
    });

    it('preserves newlines in sanitizedText line count', () => {
      const input = 'A: Lukas Weber\n\nB: raj.patel@example.com\nC: 15a';
      const r = mask(input);
      expect(r.sanitizedText.split('\n').length).toBe(input.split('\n').length);
    });

    it('token originalValue is an exact substring of the input (no mid-word slicing)', () => {
      const input = 'Adresse: Große Straße 15a, 50667 Köln\nKontakt: Jürgen Müller';
      const r = mask(input);
      for (const t of r.tokens) {
        expect(input.includes(t.originalValue)).toBe(true);
      }
    });
  });

  describe('2. Double-labeled credential secret safety', () => {
    const cases: Array<[string, string, string]> = [
      ['EN DB Password: pwd:', 'DB Password: pwd: NotARealPass!42', 'NotARealPass!42'],
      ['PL Hasło: pass:', 'Hasło: pass: Zima2026!#99', 'Zima2026!#99'],
      ['DE Passwort: kennwort:', 'Passwort: kennwort: Winter_Test-77!', 'Winter_Test-77!'],
      ['in prose', 'Dane logowania do bazy, DB Password: pwd: NotARealPass!42, proszę nie udostępniać.', 'NotARealPass!42'],
      ['multiline', 'Konfiguracja\nHasło: pass: Zima2026!#99\nKoniec', 'Zima2026!#99'],
    ];

    it.each(cases)('masks the actual secret value (%s)', (_n, input, secret) => {
      const r = mask(input);
      expect(r.sanitizedText).not.toContain(secret);
      expect(r.tokens.some((t) => t.type === 'SECRET_KEY')).toBe(true);
      expect(rehydrate(r.sanitizedText, r.tokens)).toBe(input);
    });
  });

  describe('3. Non-PII precision traps (no PERSON spam)', () => {
    const nonPii: Array<[string, string]> = [
      ['EN', 'Master Services Agreement'],
      ['EN', 'Service Level Target: 99.9%'],
      ['EN', 'Annual License Fee'],
      ['EN multiline', 'Master Services Agreement\nService Level Target\nAnnual License Fee'],
      ['DE', 'Selbstbeteiligung Vollkasko'],
      ['DE', 'Jährliche Fahrleistung'],
      ['DE colon', 'Selbstbeteiligung Vollkasko: 500 EUR\nJährliche Fahrleistung: 12000 km'],
      ['PL', 'Dział Księgowości'],
      ['PL', 'Faktura Vat'],
      ['PL multiline', 'Faktura Vat\nDział Księgowości:\nTermin płatności'],
    ];

    it.each(nonPii)('does not tag %s header "%s" as PERSON', (_n, input) => {
      expect(personValues(input)).toEqual([]);
    });

    const names: Array<[string, string]> = [
      ['Lukas Weber', 'Der Vertrag wurde von Lukas Weber unterschrieben.'],
      ['Hannah Brooks', 'Please contact Hannah Brooks tomorrow.'],
      ['Raj Patel', 'Customer: Raj Patel'],
      ['Jürgen Müller', 'Antragsteller: Jürgen Müller'],
      ['Zofia Zielińska', 'Klientka: Zofia Zielińska zgłosiła reklamację.'],
      ['Marka Nowaka', 'Proszę zadzwonić do Marka Nowaka w sprawie umowy.'],
    ];

    it.each(names)('still masks genuine name "%s"', (name, input) => {
      const r = mask(input);
      expect(r.tokens.some((t) => t.type === 'PERSON')).toBe(true);
      expect(r.sanitizedText).not.toContain(name.split(' ')[1]!);
    });

    it('masks genuine name but not adjacent header in the same document', () => {
      const input = 'Master Services Agreement\nClient: Hannah Brooks\nAnnual License Fee: 1200 USD';
      const r = mask(input);
      const people = r.tokens.filter((t) => t.type === 'PERSON').map((t) => t.originalValue);
      expect(people.some((p) => p.includes('Brooks'))).toBe(true);
      expect(people.some((p) => /Agreement|Services|License|Fee/.test(p))).toBe(false);
      expect(r.sanitizedText).toContain('Master Services Agreement');
      expect(r.sanitizedText).toContain('Annual License Fee');
    });
  });

  describe('4. Structural IDs', () => {
    it('masks synthetic labeled PESEL as NATIONAL_ID, never PHONE', () => {
      const r = mask('Dane klienta\nPESEL: 44051401359\nUwagi: brak');
      expect(r.tokens.some((t) => t.type === 'NATIONAL_ID')).toBe(true);
      expect(r.tokens.some((t) => t.type === 'PHONE')).toBe(false);
      expect(r.sanitizedText).not.toContain('44051401359');
    });

    it('masks PESEL in prose', () => {
      const r = mask('Mój numer PESEL: 44051401359, proszę zweryfikować.');
      expect(r.tokens.some((t) => t.type === 'NATIONAL_ID')).toBe(true);
      expect(r.tokens.some((t) => t.type === 'PHONE')).toBe(false);
    });

    it.each([
      ['Kod PIN do archiwum: 4829', '4829'],
      ['Kod PIN do archiwum: 4829\nDziękuję.', '4829'],
      ['Der PIN-Code: 7351 gilt nur heute.', '7351'],
      ['Archive PIN: 6208', '6208'],
    ])('masks labeled PIN as SECRET_KEY: "%s"', (input, pin) => {
      const r = mask(input);
      expect(r.tokens.some((t) => t.type === 'SECRET_KEY')).toBe(true);
      expect(r.sanitizedText).not.toContain(pin);
      expect(rehydrate(r.sanitizedText, r.tokens)).toBe(input);
    });
  });
});
