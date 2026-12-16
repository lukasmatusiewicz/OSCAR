import { afterEach, describe, expect, it } from 'vitest';
import {
  PrivacyGuard,
  TOKEN_PATTERN,
  isValidIban,
  isValidPesel,
  isValidSsn,
  rehydrate,
} from '../server/src/privacy/PrivacyGuard.js';
import { SanitizationResultSchema, normalizePersonToNominative } from '@oscar/shared';

describe('Adversarial Holdout — PrivacyGuard & Linguistic Normalization', () => {
  afterEach(() => {
    PrivacyGuard.setPipeline(undefined);
  });

  describe('Zero-width & format character (\\p{Cf}) evasion resistance', () => {
    it('detects and masks phone, IBAN, PESEL, and email obfuscated with ZWSP, ZWNJ, ZWJ, and BOM', () => {
      const zwsp = '\u200B';
      const zwnj = '\u200C';
      const zwj = '\u200D';
      const bom = '\uFEFF';

      const obfuscatedPhone = `601${zwsp}234${zwnj}567`;
      const obfuscatedIban = `PL61${zwsp}1090${zwnj}1014${zwj}0000${bom}071219812874`;
      const obfuscatedPesel = `9001${zwsp}011${zwnj}2349`;
      const obfuscatedEmail = `ali${zwsp}ce.no${zwnj}wak@ex${zwj}ample${bom}.com`;

      const input = [
        `Call ${obfuscatedPhone}`,
        `transfer to ${obfuscatedIban}`,
        `PESEL ${obfuscatedPesel}`,
        `mail ${obfuscatedEmail}`,
      ].join(', ');

      const result = PrivacyGuard.mask(input);
      const parsed = SanitizationResultSchema.parse(result);

      expect(parsed.tokenCount).toBeGreaterThanOrEqual(4);
      expect(parsed.riskLevel).toBe('HIGH');

      const types = new Set(parsed.tokens.map((t) => t.type));
      expect(types.has('PHONE')).toBe(true);
      expect(types.has('IBAN')).toBe(true);
      expect(types.has('NATIONAL_ID')).toBe(true);
      expect(types.has('EMAIL')).toBe(true);

      expect(parsed.sanitizedText).not.toContain('601');
      expect(parsed.sanitizedText).not.toContain('234');
      expect(parsed.sanitizedText).not.toContain('567');
      expect(parsed.sanitizedText).not.toContain('PL61');
      expect(parsed.sanitizedText).not.toContain('071219812874');
      expect(parsed.sanitizedText).not.toContain('9001');
      expect(parsed.sanitizedText).not.toContain('2349');
      expect(parsed.sanitizedText).not.toContain('example');
      expect(parsed.sanitizedText).not.toContain(obfuscatedPhone);
      expect(parsed.sanitizedText).not.toContain(obfuscatedIban);
      expect(parsed.sanitizedText).not.toContain(obfuscatedPesel);
      expect(parsed.sanitizedText).not.toContain(obfuscatedEmail);
    });

    it('falls back cleanly in maskAsync when pipeline fails and still prevents \\p{Cf} leakage', async () => {
      PrivacyGuard.setPipeline(async () => {
        throw new Error('Simulated local NER failure');
      });

      const obfuscatedIban = 'DE89\u200B3704\u200C0044\u200D0532\uFEFF013000';
      const result = await PrivacyGuard.maskAsync(`Wire funds to ${obfuscatedIban} today`);
      const parsed = SanitizationResultSchema.parse(result);

      expect(parsed.tokens.some((t) => t.type === 'IBAN')).toBe(true);
      expect(parsed.sanitizedText).not.toContain('DE89');
      expect(parsed.sanitizedText).not.toContain('3704');
      expect(parsed.sanitizedText).toContain('[IBAN_1]');
    });
  });

  describe('Unicode NFKC compatibility, fullwidth ASCII, NBSP, and NFD diacritic evasion', () => {
    it('masks fullwidth ASCII digits/letters and NBSP-separated PII without leaving raw fragments', () => {
      const nbsp = '\u00A0';
      // Fullwidth digits: ６０１ NBSP ２３４ NBSP ５６７
      const fullwidthPhone = `\uFF16\uFF10\uFF11${nbsp}\uFF12\uFF13\uFF14${nbsp}\uFF15\uFF16\uFF17`;
      // Fullwidth PESEL: ９００１０１１２３４９
      const fullwidthPesel = '\uFF19\uFF10\uFF10\uFF11\uFF10\uFF11\uFF11\uFF12\uFF13\uFF14\uFF19';
      // Fullwidth email: ｊａｎ＠ｅｘａｍｐｌｅ．ｃｏｍ
      const fullwidthEmail =
        '\uFF4A\uFF41\uFF4E\uFF20\uFF45\uFF58\uFF41\uFF4D\uFF50\uFF4C\uFF45\uFF0E\uFF43\uFF4F\uFF4D';
      // Fullwidth + NBSP IBAN: ＤＥ８９ NBSP ３７０４ NBSP ００４４ NBSP ０５３２ NBSP ０１３０ NBSP ００
      const fullwidthIban = [
        '\uFF24\uFF25\uFF18\uFF19',
        '\uFF13\uFF17\uFF10\uFF14',
        '\uFF10\uFF10\uFF14\uFF14',
        '\uFF10\uFF15\uFF13\uFF12',
        '\uFF10\uFF11\uFF13\uFF10',
        '\uFF10\uFF10',
      ].join(nbsp);

      const input = `Tel: ${fullwidthPhone}; PESEL: ${fullwidthPesel}; Email: ${fullwidthEmail}; IBAN: ${fullwidthIban}`;
      const result = PrivacyGuard.mask(input);
      const parsed = SanitizationResultSchema.parse(result);

      expect(parsed.tokens.some((t) => t.type === 'PHONE')).toBe(true);
      expect(parsed.tokens.some((t) => t.type === 'NATIONAL_ID')).toBe(true);
      expect(parsed.tokens.some((t) => t.type === 'EMAIL')).toBe(true);
      expect(parsed.tokens.some((t) => t.type === 'IBAN')).toBe(true);

      expect(parsed.sanitizedText).not.toContain(fullwidthPhone);
      expect(parsed.sanitizedText).not.toContain(fullwidthPesel);
      expect(parsed.sanitizedText).not.toContain(fullwidthEmail);
      expect(parsed.sanitizedText).not.toContain(fullwidthIban);

      const matchedTokens = parsed.sanitizedText.match(TOKEN_PATTERN) ?? [];
      expect(matchedTokens.length).toBe(4);
      for (const tok of matchedTokens) {
        expect(tok).toMatch(/^\[[A-Z_]+_\d+\]$/);
      }
    });

    it('detects NFD decomposed diacritics (a\\u0301, o\\u0301, u\\u0308) in names and locations', () => {
      const nfdText =
        'Spotkanie z Toma\u0301s\u0301em Mu\u0308llerem oraz Jo\u0301zefem Nowakiem w Krako\u0301w';
      const result = PrivacyGuard.mask(nfdText);
      const parsed = SanitizationResultSchema.parse(result);

      expect(parsed.tokens.some((t) => t.type === 'PERSON')).toBe(true);
      expect(parsed.tokens.some((t) => t.type === 'ADDRESS')).toBe(true);

      expect(parsed.sanitizedText).not.toContain('Müllerem');
      expect(parsed.sanitizedText).not.toContain('Mu\u0308llerem');
      expect(parsed.sanitizedText).not.toContain('Józefem');
      expect(parsed.sanitizedText).not.toContain('Jo\u0301zefem');
      expect(parsed.sanitizedText).not.toContain('Nowakiem');
      expect(parsed.sanitizedText).not.toContain('Kraków');
      expect(parsed.sanitizedText).not.toContain('Krako\u0301w');
    });
  });

  describe('Multi-part & hyphenated PL/DE/EN names', () => {
    it('captures full declined Polish hyphenated names, lemmatizes to nominative, and rehydrates intact', () => {
      const input =
        'Spotkanie z Anną Nowak-Kowalską oraz dr. Januszem Kowalskim-Wiśniewskim';
      const result = PrivacyGuard.mask(input);
      const parsed = SanitizationResultSchema.parse(result);

      const personTokens = parsed.tokens.filter((t) => t.type === 'PERSON');
      expect(personTokens).toHaveLength(2);
      expect(personTokens[0].originalValue).toBe('Anną Nowak-Kowalską');
      expect(personTokens[1].originalValue).toBe('dr. Januszem Kowalskim-Wiśniewskim');

      expect(parsed.sanitizedText).not.toContain('Nowak');
      expect(parsed.sanitizedText).not.toContain('Kowalską');
      expect(parsed.sanitizedText).not.toContain('Wiśniewskim');

      expect(normalizePersonToNominative(personTokens[0].originalValue)).toBe(
        'Anna Nowak-Kowalska',
      );
      expect(normalizePersonToNominative(personTokens[1].originalValue)).toBe(
        'Dr. Janusz Kowalski-Wiśniewski',
      );

      const rehydratedText = rehydrate(parsed.sanitizedText, parsed.tokens);
      expect(rehydratedText).toContain('Nowak-Kowalską');
      expect(rehydratedText).toContain('Kowalskim-Wiśniewskim');

      const rehydratedTask = rehydrate(
        {
          contactPerson: personTokens[1].token,
          summary: `Follow up with ${personTokens[0].token} and ${personTokens[1].token}`,
        },
        parsed.tokens,
      );
      expect(rehydratedTask.contactPerson).toBe('Dr. Janusz Kowalski-Wiśniewski');
      expect(rehydratedTask.summary).toContain('Nowak-Kowalską');
      expect(rehydratedTask.summary).toContain('Kowalskim-Wiśniewskim');
    });

    it('captures German compound honorifics & hyphenated surname alongside city address', () => {
      const input =
        'Termin mit Herrn Prof. Dr. Hans-Jürgen Müller-Lüdenscheidt in München';
      const result = PrivacyGuard.mask(input);
      const parsed = SanitizationResultSchema.parse(result);

      const personToken = parsed.tokens.find((t) => t.type === 'PERSON');
      const addressToken = parsed.tokens.find((t) => t.type === 'ADDRESS');

      expect(personToken).toBeDefined();
      expect(personToken?.originalValue).toBe('Herrn Prof. Dr. Hans-Jürgen Müller-Lüdenscheidt');
      expect(addressToken).toBeDefined();
      expect(addressToken?.originalValue).toBe('München');
      expect(parsed.sanitizedText).not.toContain('Hans-Jürgen');
      expect(parsed.sanitizedText).not.toContain('Müller-Lüdenscheidt');
      expect(parsed.sanitizedText).not.toContain('München');
    });

    it('captures English hyphenated and multi-part name with email address', () => {
      const input = 'Call with Dr. Alice-Marie St. Clair at john.smith@example.com';
      const result = PrivacyGuard.mask(input);
      const parsed = SanitizationResultSchema.parse(result);

      const personToken = parsed.tokens.find((t) => t.type === 'PERSON');
      const emailToken = parsed.tokens.find((t) => t.type === 'EMAIL');

      expect(emailToken?.originalValue).toBe('john.smith@example.com');
      expect(personToken).toBeDefined();
      expect(personToken?.originalValue).toBe('Dr. Alice-Marie St. Clair');
      expect(parsed.sanitizedText).not.toContain('Alice-Marie');
      expect(parsed.sanitizedText).not.toContain('Clair');
      expect(parsed.sanitizedText).not.toContain('john.smith@example.com');

      const withoutHon = PrivacyGuard.mask('Sync with Alice-Marie St. Clair tomorrow');
      expect(withoutHon.tokens.find((t) => t.type === 'PERSON')?.originalValue).toBe(
        'Alice-Marie St. Clair',
      );
      expect(withoutHon.sanitizedText).not.toContain('Clair');

      const streetNotPerson = PrivacyGuard.mask('Deliver parcel to Main St. before noon');
      expect(streetNotPerson.tokens.some((t) => t.type === 'PERSON')).toBe(false);
    });
  });

  describe('IBAN ISO 13616 MOD-97 & national ID checksum falsification', () => {
    it('accepts valid PL, DE, CH, and GB IBANs across contiguous, space, hyphen, and lowercase formats', () => {
      const validIbans = [
        'PL61109010140000071219812874',
        'PL61 1090 1014 0000 0712 1981 2874',
        'pl61-1090-1014-0000-0712-1981-2874',
        'DE89370400440532013000',
        'DE89 3704 0044 0532 0130 00',
        'de89-3704-0044-0532-0130-00',
        'CH93 0076 2011 6238 5295 7',
        'ch93-0076-2011-6238-5295-7',
        'GB29 NWBK 6016 1331 9268 19',
        'gb29nwbk60161331926819',
      ];

      for (const iban of validIbans) {
        expect(isValidIban(iban)).toBe(true);
        const res = PrivacyGuard.mask(`Settlement account: ${iban}`);
        const parsed = SanitizationResultSchema.parse(res);
        expect(parsed.tokens).toHaveLength(1);
        expect(parsed.tokens[0].type).toBe('IBAN');
        expect(parsed.tokens[0].token).toBe('[IBAN_1]');
        expect(parsed.sanitizedText).toBe('Settlement account: [IBAN_1]');
      }
    });

    it('rejects single-digit corrupted IBANs and does not emit IBAN tokens', () => {
      const corruptedIbans = ['PL60109010140000071219812874', 'DE88370400440532013000'];

      for (const badIban of corruptedIbans) {
        expect(isValidIban(badIban)).toBe(false);
        const res = PrivacyGuard.mask(`Invalid account ref ${badIban} rejected`);
        expect(res.tokens.some((t) => t.type === 'IBAN')).toBe(false);
      }
    });

    it('rejects invalid PESEL checksums and invalid US SSN ranges', () => {
      const invalidPesels = ['90010112340', '44051401358'];
      for (const badPesel of invalidPesels) {
        expect(isValidPesel(badPesel)).toBe(false);
        const res = PrivacyGuard.mask(`PESEL ${badPesel} check failed`);
        expect(res.tokens.some((t) => t.type === 'NATIONAL_ID')).toBe(false);
      }

      const invalidSsns = ['000-12-3456', '666-12-3456', '900-12-3456', '123-00-4567', '123-45-0000'];
      for (const badSsn of invalidSsns) {
        expect(isValidSsn(badSsn)).toBe(false);
        const res = PrivacyGuard.mask(`Invalid SSN ${badSsn}`);
        expect(res.tokens.some((t) => t.type === 'NATIONAL_ID')).toBe(false);
      }
    });
  });

  describe('Runtime-constructed secret & credential masking', () => {
    it('masks OpenAI, GitHub PAT, AWS, Slack, Bearer JWT, and key/value assignments as HIGH-risk SECRET_KEY', () => {
      const openAiKey = ['sk', 'a1b2c3d4e5f60718293a4b5c6d7e8f90'].join('-');
      const githubPat = ['ghp', '1234567890abcdefghijklmnopqrstuvwxyz'].join('_');
      const awsKey = ['AKIA', '1234567890ABCDEF'].join('');
      const slackToken = ['xoxb', '123456789012', '1234567890abcdef'].join('-');
      const jwtValue = [
        'eyJhbGciOiJIUzI1NiJ9',
        'eyJzdWIiOiJ1c2VyMTIzIn0',
        'signaturePart0123456789',
      ].join('.');
      const bearerJwt = ['Bearer ', jwtValue].join('');
      const apiKeyValue = 'vaultTokenAlpha98765';
      const passwordValue = 'passPhraseBeta4321';
      const apiKeyAssign = [['api', 'key'].join('_'), `"${apiKeyValue}"`].join('=');
      const passwordAssign = [['pass', 'word'].join(''), passwordValue].join('=');

      const cases = [
        { text: `Use ${openAiKey} for tests`, secretFragments: [openAiKey, 'a1b2c3d4e5f60718293a4b5c6d7e8f90'] },
        { text: `Token ${githubPat} revoked`, secretFragments: [githubPat, '1234567890abcdefghijklmnopqrstuvwxyz'] },
        { text: `IAM ${awsKey} rotated`, secretFragments: [awsKey, '1234567890ABCDEF'] },
        { text: `Bot ${slackToken} disabled`, secretFragments: [slackToken, '1234567890abcdef'] },
        { text: `Header ${bearerJwt} attached`, secretFragments: [bearerJwt, jwtValue, 'signaturePart0123456789'] },
        { text: `Config ${apiKeyAssign} loaded`, secretFragments: [apiKeyValue] },
        { text: `Login ${passwordAssign} checked`, secretFragments: [passwordValue] },
      ];

      for (const { text, secretFragments } of cases) {
        const res = PrivacyGuard.mask(text);
        const parsed = SanitizationResultSchema.parse(res);

        expect(parsed.riskLevel).toBe('HIGH');
        expect(parsed.tokens.some((t) => t.type === 'SECRET_KEY')).toBe(true);
        for (const fragment of secretFragments) {
          expect(parsed.sanitizedText).not.toContain(fragment);
        }
      }
    });
  });
});

describe('Adversarial Holdout — HEALTH_DATA & CUSTOMER_ID (spec-derived, black-box)', () => {
  const ZWSP = '\u200B';
  const ZWNJ = '\u200C';
  const BOM = '\uFEFF';

  const types = (text: string) => PrivacyGuard.mask(text).tokens.map((t) => t.type);
  const hasType = (text: string, type: string) => types(text).includes(type as never);

  describe('Prefix-free HEALTH_DATA on unseen PL/DE/EN clinical terms', () => {
    const positives: Array<[string, string]> = [
      ['PL specialty', 'Wizyta u laryngologa w przyszłym tygodniu'],
      ['PL specialty 2', 'Umów konsultację z reumatologiem'],
      ['PL specialty 3', 'Zapisz się do okulisty i gastrologa'],
      ['PL pathology', 'Mam skierowanie z powodu padaczki'],
      ['PL pathology 2', 'Kontrola po zawale serca'],
      ['PL procedure', 'Badanie USG jamy brzusznej'],
      ['PL procedure 2', 'Zaplanuj kolonoskopię na wtorek'],
      ['DE specialty', 'Termin beim Neurologen am Montag'],
      ['DE specialty 2', 'Überweisung zum Kardiologen'],
      ['DE pathology', 'Er leidet an Bluthochdruck'],
      ['DE pathology 2', 'Verdacht auf Lungenentzündung'],
      ['DE procedure', 'MRI Untersuchung nächste Woche'],
      ['EN specialty', 'Book an appointment with a dermatologist'],
      ['EN specialty 2', 'Follow up with the oncologist'],
      ['EN pathology', 'Patient was diagnosed with leukemia'],
      ['EN pathology 2', 'History of pneumonia and asthma'],
      ['EN procedure', 'Schedule a biopsy and an EKG'],
      ['Lab biomarker', 'HbA1c 7.4 % at last check'],
      ['Vital sign', 'RR 140/90 mmHg this morning'],
      ['Medication dose', 'Take Metformin 500 mg twice daily'],
      ['ICD-10 decimal', 'Code E11.9 recorded'],
      ['ICD-10 contextual', 'ICD-10 J45 noted in the file'],
      ['KVNR', 'Insurance holder A123456789 registered'],
    ];

    it.each(positives)('masks %s as HEALTH_DATA with HIGH risk', (_label, text) => {
      const parsed = SanitizationResultSchema.parse(PrivacyGuard.mask(text));
      expect(parsed.tokens.some((t) => t.type === 'HEALTH_DATA')).toBe(true);
      expect(parsed.riskLevel).toBe('HIGH');
      expect(parsed.sanitizedText).toMatch(/\[HEALTH_DATA_\d+\]/);
    });

    it('removes the clinical term text from the sanitized output', () => {
      const res = PrivacyGuard.mask('Umów konsultację z reumatologiem');
      const health = res.tokens.filter((t) => t.type === 'HEALTH_DATA');
      expect(health.length).toBeGreaterThan(0);
      expect(res.sanitizedText.toLowerCase()).not.toContain('reumatolog');
    });

    it('detects health terms obfuscated with zero-width / BOM characters', () => {
      const cases = [
        `Wizyta u on${ZWSP}kolo${ZWNJ}ga`,
        `Termin beim Kar${ZWSP}dio${BOM}logen`,
        `Diagnosed with dia${ZWSP}be${ZWNJ}tes`,
        `Schedule a bi${ZWSP}opsy`,
        `Code E${ZWSP}11.${ZWNJ}9 recorded`,
      ];
      for (const text of cases) {
        const res = PrivacyGuard.mask(text);
        expect(res.tokens.some((t) => t.type === 'HEALTH_DATA')).toBe(true);
        expect(res.sanitizedText).toContain('[HEALTH_DATA_');
      }
    });

    it('detects fullwidth (NFKC-equivalent) health terms and codes', () => {
      const fullwidthIcd = '\uFF25\uFF11\uFF11\uFF0E\uFF19'; // Ｅ１１．９
      const res1 = PrivacyGuard.mask(`Code ${fullwidthIcd} recorded`);
      expect(res1.tokens.some((t) => t.type === 'HEALTH_DATA')).toBe(true);
      expect(res1.sanitizedText).not.toContain(fullwidthIcd);

      const fullwidthWord = '\uFF44\uFF49\uFF41\uFF42\uFF45\uFF54\uFF45\uFF53'; // ｄｉａｂｅｔｅｓ
      const res2 = PrivacyGuard.mask(`History of ${fullwidthWord}`);
      expect(res2.tokens.some((t) => t.type === 'HEALTH_DATA')).toBe(true);
      expect(res2.sanitizedText).not.toContain(fullwidthWord);
    });

    it('rehydrates health tokens back to the exact original text (roundtrip)', () => {
      const text = 'Termin beim Neurologen, Code E11.9, HbA1c 7.4 % und USG';
      const res = PrivacyGuard.mask(text);
      expect(res.tokens.some((t) => t.type === 'HEALTH_DATA')).toBe(true);
      expect(rehydrate(res.sanitizedText, res.tokens)).toBe(text);
    });
  });

  describe('ICD-10 validation and false-positive traps', () => {
    it('masks standalone decimal ICD-10 codes', () => {
      for (const code of ['E11.9', 'I10.0', 'C50.9', 'J45.2']) {
        const res = PrivacyGuard.mask(`Entry ${code} filed`);
        expect(res.tokens.some((t) => t.type === 'HEALTH_DATA')).toBe(true);
        expect(res.sanitizedText).not.toContain(code);
      }
    });

    it('masks 3-character ICD-10 codes only with clinical context', () => {
      for (const text of [
        'Diagnose I10 bestätigt',
        'diagnoza E11 potwierdzona',
        'Befund K35 liegt vor',
        'ICD-10 C50 documented',
      ]) {
        expect(hasType(text, 'HEALTH_DATA')).toBe(true);
      }
      expect(hasType('Ticket reference I10 closed', 'HEALTH_DATA')).toBe(false);
    });

    it('does not tag non-medical alphanumeric codes as HEALTH_DATA', () => {
      const traps = [
        'Drive on Autobahn A10 to the venue',
        'Meet in Room B12 at noon',
        'Print on DIN A4 paper',
        'Upgrade to v10.2 of the tool',
        'Bring paper to Room B12 near Autobahn A10',
      ];
      for (const text of traps) {
        const res = PrivacyGuard.mask(text);
        expect(res.tokens.some((t) => t.type === 'HEALTH_DATA')).toBe(false);
        expect(res.sanitizedText).toBe(text);
      }
    });

    it('does not tag everyday non-medical idioms as HEALTH_DATA', () => {
      const idioms = [
        'My Cancer zodiac sign is the crab',
        'Znak zodiaku rak pasuje do horoskopu',
        'Ugotuj zupa z raków na obiad',
        'The economic depression hurt exports',
        'Depresja gospodarcza trwa od lat',
        'Zawał pracy w biurze',
        'Remove the computer virus from the laptop',
        'Fix the software bug in the login form',
        'Operacja bankowa zakończona',
        'We keep a healthy margin on sales',
        'Zdrowy rozsądek podpowiada ostrożność',
        'Add 2 mg of salt is silly, use 5 ml of water',
        'Wymieszaj cukier 20 mg z mlekiem',
      ];
      for (const text of idioms) {
        const res = PrivacyGuard.mask(text);
        expect(
          res.tokens.some((t) => t.type === 'HEALTH_DATA'),
          `false positive: ${text}`,
        ).toBe(false);
      }
    });
  });

  describe('CUSTOMER_ID multilingual identifiers', () => {
    const cases: Array<[string, string, string]> = [
      ['Kundennummer', 'Bitte Kundennummer 482910 prüfen', '482910'],
      ['Kd-Nr.', 'Kd-Nr. 77120934 aktualisieren', '77120934'],
      ['Nr klienta', 'Sprawdź Nr klienta 5530021', '5530021'],
      ['Numer klienta', 'Numer klienta 9081726 w systemie', '9081726'],
      ['Vertragsnummer', 'Vertragsnummer 55120387 kündigen', '55120387'],
      ['Numer umowy', 'Numer umowy 2026/08/19 do archiwum', '2026/08/19'],
      ['Nr umowy', 'Nr umowy 4471230 wygasa', '4471230'],
      ['Policennummer', 'Policennummer 33019287 ändern', '33019287'],
      ['Aktenzeichen', 'Aktenzeichen 4012938 ablegen', '4012938'],
      ['Nr sprawy', 'Nr sprawy 8821734 zamknąć', '8821734'],
      ['Mitgliedsnummer', 'Mitgliedsnummer 6610293 erneuern', '6610293'],
      ['Auftragsnummer', 'Auftragsnummer 2210948 prüfen', '2210948'],
      ['Rechnungsnummer', 'Rechnungsnummer 9920183 begleichen', '9920183'],
      ['Customer ID', 'Update Customer ID 8830021 today', '8830021'],
      ['Contract Number', 'Renew Contract Number 7710294', '7710294'],
      ['Case ID', 'Escalate Case ID 6620183 now', '6620183'],
      ['Account Number', 'Verify Account Number 5510293 please', '5510293'],
      ['Member ID', 'Lookup Member ID 4410928 later', '4410928'],
    ];

    it.each(cases)('masks %s identifiers as CUSTOMER_ID (MEDIUM)', (_label, text, id) => {
      const parsed = SanitizationResultSchema.parse(PrivacyGuard.mask(text));
      expect(parsed.tokens.some((t) => t.type === 'CUSTOMER_ID')).toBe(true);
      expect(parsed.sanitizedText).not.toContain(id);
      expect(parsed.sanitizedText).toContain('[CUSTOMER_ID_1]');
      expect(parsed.riskLevel).toBe('MEDIUM');
    });

    it('masks structured prefixed codes', () => {
      for (const code of [
        'KD-482910',
        'CUST-90312',
        'VN-2026-4412',
        'AZ-44190',
        'CTR-7781203',
        'ACC-5520391',
      ]) {
        const parsed = SanitizationResultSchema.parse(PrivacyGuard.mask(`Ref ${code} open`));
        expect(parsed.tokens.some((t) => t.type === 'CUSTOMER_ID')).toBe(true);
        expect(parsed.sanitizedText).not.toContain(code);
        expect(parsed.riskLevel).toBe('MEDIUM');
      }
    });

    it('masks identifiers obfuscated with zero-width characters', () => {
      const text = `Kunden${ZWSP}nummer 48${ZWNJ}29${BOM}10 prüfen und CUST${ZWSP}-90${ZWNJ}312`;
      const res = PrivacyGuard.mask(text);
      expect(res.tokens.filter((t) => t.type === 'CUSTOMER_ID').length).toBeGreaterThanOrEqual(2);
      expect(res.sanitizedText).not.toContain('482910');
      expect(res.sanitizedText).not.toContain('90312');
    });

    it('roundtrips CUSTOMER_ID text via rehydrate and deduplicates repeats', () => {
      const text = 'Kundennummer 482910 prüfen, dann CUST-90312 und erneut Kundennummer 482910';
      const res = PrivacyGuard.mask(text);
      expect(res.tokens.every((t) => t.type === 'CUSTOMER_ID')).toBe(true);
      expect(res.tokens.length).toBeGreaterThanOrEqual(3);
      expect(rehydrate(res.sanitizedText, res.tokens)).toBe(text);

      const uniqueTokens = new Set(res.tokens.map((t) => t.token));
      expect(uniqueTokens.size).toBeLessThan(res.tokens.length);
    });

    it('rehydrates CUSTOMER_ID tokens inside structured task metadata', () => {
      const res = PrivacyGuard.mask('Nr klienta 5530021 oraz Aktenzeichen 4012938');
      const [first, second] = res.tokens.filter((t) => t.type === 'CUSTOMER_ID');
      expect(first).toBeDefined();
      expect(second).toBeDefined();
      const task = rehydrate(
        { title: `Zadzwoń w sprawie ${first.token}`, summary: `Akta ${second.token}` },
        res.tokens,
      );
      expect(task.title).toContain(first.originalValue);
      expect(task.summary).toContain(second.originalValue);
      expect(task.title).not.toMatch(TOKEN_PATTERN);
    });
  });

  describe('Priority hierarchy and boundary traps', () => {
    it('keeps health-insurance contexts as HEALTH_DATA, not CUSTOMER_ID', () => {
      const texts = [
        'polisa 83726194',
        'Numer polisa ubezpieczenie 83726194 zdrowotnego',
        'Krankenkasse Versicherung Nummer 83726194',
        'health insurance policy 83726194 renewal',
        'recepta 83726194 do realizacji',
      ];
      for (const text of texts) {
        const res = PrivacyGuard.mask(text);
        expect(res.tokens.some((t) => t.type === 'HEALTH_DATA'), text).toBe(true);
        expect(res.tokens.some((t) => t.type === 'CUSTOMER_ID'), text).toBe(false);
        expect(res.sanitizedText).not.toContain('83726194');
      }
    });

    it('does not let CUSTOMER_ID shadow IBAN', () => {
      const res = PrivacyGuard.mask('Kundennummer 482910 Konto DE89 3704 0044 0532 0130 00');
      expect(res.tokens.some((t) => t.type === 'IBAN')).toBe(true);
      expect(res.tokens.some((t) => t.type === 'CUSTOMER_ID')).toBe(true);
      expect(res.sanitizedText).not.toContain('0532');
      expect(res.tokens.find((t) => t.type === 'IBAN')?.originalValue).toContain('DE89');
    });

    it('does not let CUSTOMER_ID shadow a valid PESEL / NATIONAL_ID', () => {
      const res = PrivacyGuard.mask('Nr klienta 5530021 PESEL 90010112349');
      expect(res.tokens.some((t) => t.type === 'NATIONAL_ID')).toBe(true);
      expect(res.tokens.find((t) => t.type === 'NATIONAL_ID')?.originalValue).toContain(
        '90010112349',
      );
      expect(res.sanitizedText).not.toContain('90010112349');
    });

    it('does not let CUSTOMER_ID shadow SECRET_KEY assignments', () => {
      const secret = ['vault', 'Token', 'Gamma', '77120'].join('');
      const text = `Customer ID 8830021 ${['api', 'key'].join('_')}=${secret}`;
      const res = PrivacyGuard.mask(text);
      expect(res.tokens.some((t) => t.type === 'SECRET_KEY')).toBe(true);
      expect(res.sanitizedText).not.toContain(secret);
      expect(res.riskLevel).toBe('HIGH');
    });

    it('does not let CUSTOMER_ID shadow HEALTH_DATA codes in the same text', () => {
      const res = PrivacyGuard.mask('Kundennummer 482910, Diagnose I10, KVNR A123456789');
      const kinds = new Set(res.tokens.map((t) => t.type));
      expect(kinds.has('CUSTOMER_ID')).toBe(true);
      expect(kinds.has('HEALTH_DATA')).toBe(true);
      expect(res.riskLevel).toBe('HIGH');
      expect(res.sanitizedText).not.toContain('A123456789');
    });

    it('does not tag ISO dates, clock times, or currency amounts as CUSTOMER_ID', () => {
      const texts = [
        'Meeting on 2026-08-19 at 14:30',
        'Deadline 2027-01-05 09:15',
        'Pay 1500 EUR by Friday',
        'Budget $450.00 approved',
        'Kosten 25 tys. PLN geplant',
        'Call at 08:00 or 17:45 sharp',
      ];
      for (const text of texts) {
        const res = PrivacyGuard.mask(text);
        expect(res.tokens.some((t) => t.type === 'CUSTOMER_ID'), text).toBe(false);
      }
    });

    it('does not tag a trigger-less alphanumeric string as CUSTOMER_ID', () => {
      const res = PrivacyGuard.mask('The weather in spring was lovely and long');
      expect(res.tokens).toHaveLength(0);
      expect(res.riskLevel).toBe('NONE');
    });
  });

  describe('Synthetic-fixture hygiene', () => {
    it('uses only example.com mailboxes alongside the new categories', () => {
      const text = 'Mail alice.newman@example.com re Kundennummer 482910 and Diagnose I10';
      const res = PrivacyGuard.mask(text);
      const kinds = new Set(res.tokens.map((t) => t.type));
      expect(kinds.has('EMAIL')).toBe(true);
      expect(kinds.has('CUSTOMER_ID')).toBe(true);
      expect(kinds.has('HEALTH_DATA')).toBe(true);
      expect(res.sanitizedText).not.toContain('example.com');
      expect(rehydrate(res.sanitizedText, res.tokens)).toBe(text);
    });
  });
});
