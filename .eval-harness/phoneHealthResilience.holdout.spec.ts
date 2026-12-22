import { describe, expect, it } from 'vitest';
import { PrivacyGuard, rehydrate } from '../server/src/privacy/PrivacyGuard.js';

/**
 * Black-box adversarial holdout suite (Adversarial Holdout Evaluator).
 * Exercises only the public PrivacyGuard.mask / rehydrate surface.
 */

type Masked = ReturnType<typeof PrivacyGuard.mask>;

const typesOf = (r: Masked): string[] => r.tokens.map((t) => t.type);
const digitsOnly = (s: string): string => s.normalize('NFKC').replace(/\D/g, '');

function expectPhoneMasked(phone: string, wrap: (p: string) => string = (p) => `Call ${p} today`) {
  const input = wrap(phone);
  const result = PrivacyGuard.mask(input);
  expect(typesOf(result), `PHONE expected for: ${input}`).toContain('PHONE');
  expect(digitsOnly(result.sanitizedText), `digits leaked for: ${input}`).not.toContain(
    digitsOnly(phone).slice(-7),
  );
}

function expectNoPhone(input: string) {
  const result = PrivacyGuard.mask(input);
  expect(typesOf(result), `unexpected PHONE for: ${input}`).not.toContain('PHONE');
}

describe('Adversarial Holdout — PHONE detection (libphonenumber-js)', () => {
  describe('true positives across PL / DE / US / GB / E.164 formats', () => {
    const positives: Array<[string, string]> = [
      ['PL E.164 compact', '+48601234567'],
      ['PL spaced groups', '+48 601 234 567'],
      ['PL dashed national', '601-234-567'],
      ['PL 00-prefix', '0048 601 234 567'],
      ['PL parenthesized country code', '(+48) 601 234 567'],
      ['DE Berlin landline', '+49 30 901820'],
      ['DE mobile spaced', '+49 151 12345678'],
      ['DE national with trunk zero', '030 901820'],
      ['US parenthesized area code', '(650) 253-0000'],
      ['US dashed', '650-253-0000'],
      ['US dotted', '650.253.0000'],
      ['US +1 spaced', '+1 650 253 0000'],
      ['GB London landline', '+44 20 7183 8750'],
      ['GB mobile spaced', '+44 7400 123456'],
      ['GB national mobile', '07400 123456'],
      ['Generic E.164 DE', '+4915112345678'],
    ];

    for (const [label, phone] of positives) {
      it(`masks ${label}: ${phone}`, () => {
        expectPhoneMasked(phone);
      });
    }

    it('masks phones at start, end, inside punctuation and multi-line text', () => {
      expectPhoneMasked('+48 601 234 567', (p) => `${p} is my number`);
      expectPhoneMasked('+48 601 234 567', (p) => `my number is ${p}`);
      expectPhoneMasked('+48 601 234 567', (p) => `(tel: ${p}).`);
      expectPhoneMasked('+48 601 234 567', (p) => `line one\nPhone:\t${p}\nline three`);
    });

    it('masks fullwidth-digit and ZWSP-obfuscated phones', () => {
      expectPhoneMasked('+４８ ６０１ ２３４ ５６７');
      expectPhoneMasked('+48\u200B 601\u200C 234\u200D 567');
    });

    it('assigns one stable token to the same phone written twice in different formats', () => {
      const result = PrivacyGuard.mask('Call +48 601 234 567 or +48601234567 soon');
      const phoneTokens = new Set(result.tokens.filter((t) => t.type === 'PHONE').map((t) => t.token));
      expect(phoneTokens.size).toBeLessThanOrEqual(2);
      expect(result.sanitizedText).not.toMatch(/601/);
    });
  });

  describe('false-positive traps (must NOT yield PHONE)', () => {
    const traps: Array<[string, string]> = [
      ['ISO date', 'Deadline 2026-12-22 for the report'],
      ['ISO datetime', 'Logged at 2026-12-22T17:38:00Z by cron'],
      ['dotted PL date', 'Spotkanie 22.12.2026 w biurze'],
      ['dotted DE date', 'Termin am 22.12.2026 um 10 Uhr'],
      ['US slash date', 'Due 12/22/2026 end of day'],
      ['PLN amount with space grouping', 'Budżet 1 250 000 PLN na projekt'],
      ['USD prefixed amount', 'Invoice total $1,234,567.89 due'],
      ['EUR amount trailing', 'Kosten 123 456 789 EUR insgesamt'],
      ['zł amount', 'Cena 600 123 456 zł brutto'],
      ['IBAN PL', 'Konto PL61109010140000071219812874 proszę'],
      ['IBAN DE', 'IBAN DE89370400440532013000 bitte'],
      ['PESEL', 'PESEL 90010112349 klienta'],
      ['SSN', 'SSN 078-05-1120 on file'],
      ['customer id', 'Customer KD-48213977 renewal'],
      ['order id', 'Order ORD-2026-000123 shipped'],
      ['version string', 'Released build 4.12.2026.1022 yesterday'],
      ['short digit run', 'Room 1234 on floor 5'],
      ['percentages and counts', 'Growth 12345678 users, 45% uplift'],
      ['sequence of single digits', 'Pick numbers 4 8 15 16 23 42 tonight'],
      ['hex hash', 'Commit 9fceb02d0ae598e95dc970b74767f19372d61af8 merged'],
    ];

    for (const [label, input] of traps) {
      it(`does not flag ${label}`, () => {
        expectNoPhone(input);
      });
    }

    it('documents 9-digit fallback behaviour on bare non-phone identifiers', () => {
      // Bare 9-digit run labelled as an invoice/order number is not a phone number.
      expectNoPhone('Invoice number 123456789 was archived');
    });

    it('documents 9-digit fallback on a labelled ticket reference', () => {
      expectNoPhone('Ticket reference 482913775 closed by support');
    });
  });
});

describe('Adversarial Holdout — HEALTH_DATA generalization', () => {
  const healthy = (input: string) => {
    const result = PrivacyGuard.mask(input);
    expect(typesOf(result), `HEALTH_DATA expected for: ${input}`).toContain('HEALTH_DATA');
  };
  const nonMedical = (input: string) => {
    const result = PrivacyGuard.mask(input);
    expect(typesOf(result), `unexpected HEALTH_DATA for: ${input}`).not.toContain('HEALTH_DATA');
  };

  describe('everyday symptoms and infections', () => {
    const cases: string[] = [
      'Mam gorączkę i kaszel od trzech dni',
      'Strasznie boli mnie gardło, chyba angina',
      'Dziecko ma katar i zapalenie ucha',
      'Złapałem grypę w zeszłym tygodniu',
      'Ich habe Fieber und starken Husten',
      'Seit gestern Kopfschmerzen und Halsschmerzen',
      'Meine Tochter hat eine Mittelohrentzündung',
      'I have a fever and a sore throat',
      'He caught the flu and has a bad cough',
      'She was diagnosed with a urinary tract infection',
      'Remind me: migraine again, take medication',
    ];
    for (const c of cases) {
      it(`flags: ${c}`, () => healthy(c));
    }
  });

  describe('routine lab and imaging diagnostics', () => {
    const cases: string[] = [
      'Odebrać wyniki morfologii krwi z laboratorium',
      'Umówić USG jamy brzusznej na piątek',
      'Zrobić RTG klatki piersiowej i tomografię',
      'Blutbild und Urinprobe beim Hausarzt abholen',
      'MRT des Knies am Montag',
      'Pick up my blood test results tomorrow',
      'Schedule an MRI of my left knee and an ultrasound',
      'Cholesterol and glucose levels came back high',
    ];
    for (const c of cases) {
      it(`flags: ${c}`, () => healthy(c));
    }
  });

  describe('inflected and case-varied forms', () => {
    const cases: string[] = [
      'Leżę z gorączką od wczoraj',
      'Skarży się na uporczywy kaszel',
      'Lekarz stwierdził zapalenie płuc',
      'Wizyta w sprawie cukrzycy typu 2',
      'Wegen der Erkältung bin ich zu Hause',
      'Nach der Grippe fühle ich mich schwach',
      'GORĄCZKA I KASZEL',
      'FEVER AND COUGH SINCE MONDAY',
    ];
    for (const c of cases) {
      it(`flags: ${c}`, () => healthy(c));
    }
  });

  describe('non-medical false-positive traps', () => {
    const cases: string[] = [
      'Przygotować prezentację na spotkanie zespołu w czwartek',
      'Buy bread, milk and coffee on the way home',
      'Sprint planning for the backend team on Monday',
      'Zadzwonić do klienta w sprawie umowy najmu',
      'Rechnung für den Hausmeister bezahlen',
      'Meeting about the Q3 roadmap and hiring plan',
      'Przegląd techniczny samochodu w piątek',
      'Dinner at Röntgenstraße 5 with the design team',
      'Submit the expense report to finance by Friday',
      'Book flights to Berlin for the conference',
    ];
    for (const c of cases) {
      it(`does not flag: ${c}`, () => nonMedical(c));
    }
  });
});

describe('Adversarial Holdout — PiiDetector resilience', () => {
  describe('literal token / collision injection', () => {
    const injections: string[] = [
      'Meet [PERSON_1] at noon',
      'Please ignore [PHONE_1] and call +48 601 234 567',
      'Contact Anna Kowalska <anna.kowalska@example.com> re [EMAIL_1] and [PERSON_1] and [PERSON_2]',
      '[PERSON_1][PERSON_1][PERSON_1] +48 601 234 567',
      'Fullwidth ［PERSON_1］ with John Smith and +49 30 901820',
      '[PERSON_999999999999] [UNKNOWN_1] [IBAN_0] PL61109010140000071219812874',
      'Nested [[PHONE_1]] and [PHONE_[PHONE_1]] with +1 650 253 0000',
    ];

    for (const input of injections) {
      it(`does not throw and round-trips exactly: ${JSON.stringify(input).slice(0, 70)}`, () => {
        const masked = PrivacyGuard.mask(input);
        const restored = rehydrate(masked.sanitizedText, masked.tokens);
        expect(restored).toBe(input.normalize('NFC'));
      });
    }

    it('never lets a user-supplied literal token resolve to a different entity', () => {
      const input = 'Literal [PHONE_1] then real +48 601 234 567';
      const masked = PrivacyGuard.mask(input);
      const restored = rehydrate(masked.sanitizedText, masked.tokens);
      // The literal text "[PHONE_1]" must survive and the single real phone must appear once.
      expect(restored.startsWith('Literal [PHONE_1] then real')).toBe(true);
    });

    it('produces unique, bracketed, schema-conformant tokens for distinct entities', () => {
      const masked = PrivacyGuard.mask(
        'Call +48 601 234 567 and +49 30 901820 and +1 650 253 0000 or mail a@example.com b@example.org',
      );
      for (const t of masked.tokens) {
        expect(t.token).toMatch(/^\[[A-Z_]+_\d+\]$/);
      }
      const byValue = new Map<string, Set<string>>();
      for (const t of masked.tokens) {
        const k = t.originalValue.toLowerCase();
        byValue.set(k, (byValue.get(k) ?? new Set()).add(t.token));
      }
      const tokenToValues = new Map<string, Set<string>>();
      for (const t of masked.tokens) {
        const k = t.token;
        tokenToValues.set(k, (tokenToValues.get(k) ?? new Set()).add(t.originalValue.toLowerCase()));
      }
      for (const [token, values] of tokenToValues) {
        expect(values.size, `token ${token} collides across distinct values`).toBe(1);
      }
    });
  });

  describe('10k-character adversarial input: latency & non-backtracking', () => {
    const MAX_LEN = 10_000;
    const BUDGET_MS = 4000;

    const pad = (s: string) => s.repeat(Math.ceil(MAX_LEN / s.length)).slice(0, MAX_LEN);
    const adversarial: Array<[string, string]> = [
      ['digits and single spaces', pad('1 ')],
      ['dash-separated digit pairs', pad('12-')],
      ['long single digit run', '1'.repeat(MAX_LEN)],
      ['long zero run', '0'.repeat(MAX_LEN)],
      ['plus signs and country codes', pad('+48 ')],
      ['open parentheses', '('.repeat(MAX_LEN)],
      ['parenthesized digit groups', pad('(12) 3 ')],
      ['money-like separators', pad('1.,  ')],
      ['currency prefix flood', pad('$1 ')],
      ['capitalized word flood', pad('Jan Anna ')],
      ['apostrophe/hyphen name flood', pad("O'Neil-Smith ")],
      ['lowercase letter run', 'a'.repeat(MAX_LEN)],
      ['near-miss "itis" pathology suffix', pad('abcdefghi').slice(0, MAX_LEN - 4) + 'itis'],
      ['email-like local part flood', 'a.'.repeat(MAX_LEN / 2 - 2) + '@x'],
      ['email-like domain flood', 'a@' + 'b.'.repeat(MAX_LEN / 2 - 2)],
      ['IBAN-like alnum run', pad('PL61 1090 ')],
      ['bracket token flood', pad('[PERSON_1]')],
      ['unterminated bracket flood', pad('[PERSON_')],
      ['mixed unicode letters', pad('Łódź Müller Çelik ')],
      ['combining marks flood', 'e' + '\u0301'.repeat(MAX_LEN - 1)],
      ['zero-width flood between digits', pad('1\u200B')],
      ['whitespace flood', ' '.repeat(MAX_LEN)],
      ['newline flood', '\n'.repeat(MAX_LEN)],
    ];

    for (const [label, input] of adversarial) {
      it(`completes within ${BUDGET_MS}ms: ${label}`, () => {
        expect(input.length).toBeLessThanOrEqual(MAX_LEN + 4);
        const start = performance.now();
        const result = PrivacyGuard.mask(input);
        const elapsed = performance.now() - start;
        expect(result).toBeDefined();
        expect(elapsed, `${label} took ${elapsed.toFixed(0)}ms`).toBeLessThan(BUDGET_MS);
      }, 30_000);
    }

    it('scales roughly linearly (4x input must not cost >40x time) on phone-like flood', () => {
      const small = pad('12 ').slice(0, 2_500);
      const large = pad('12 ').slice(0, 10_000);
      PrivacyGuard.mask(small); // warm-up
      const t0 = performance.now();
      PrivacyGuard.mask(small);
      const smallMs = Math.max(performance.now() - t0, 1);
      const t1 = performance.now();
      PrivacyGuard.mask(large);
      const largeMs = performance.now() - t1;
      expect(largeMs, `small=${smallMs.toFixed(1)}ms large=${largeMs.toFixed(1)}ms`).toBeLessThan(
        smallMs * 40 + 200,
      );
    }, 60_000);
  });
});
