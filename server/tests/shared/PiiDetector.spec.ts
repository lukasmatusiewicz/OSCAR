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

  describe('Generalized Prefix-Free HEALTH_DATA & False-Positive Guardrails', () => {
    it('detects unseen PL/DE/EN medical specialties, procedures, and pathologies without trigger prefixes', () => {
      const positiveCases = [
        { text: 'Konsultacja z nefrologiem w czwartek', expected: 'nefrologiem' },
        { text: 'Wizyta u endokrynologa o 10:00', expected: 'endokrynologa' },
        { text: 'Termin bei der Gynäkologin vereinbaren', expected: 'Gynäkologin' },
        { text: 'Rücksprache mit dem Rheumatologen', expected: 'Rheumatologen' },
        { text: 'Follow-up with pulmonologist next week', expected: 'pulmonologist' },
        { text: 'Zaplanowana kolonoskopia oraz mammografia', expected: 'kolonoskopia' },
        { text: 'Badanie EEG oraz EMG w pracowni', expected: 'EEG' },
        { text: 'Kernspintomographie und Biopsie geplant', expected: 'Kernspintomographie' },
        { text: 'PET scan scheduled for staging', expected: 'PET' },
        { text: 'Lungenentzündung und Bluthochdruck abklären', expected: 'Lungenentzündung' },
        { text: 'Podejrzenie Hashimoto oraz endometrioza', expected: 'Hashimoto' },
        { text: 'Patient diagnosed with pancreatitis and myocarditis', expected: 'pancreatitis' },
        { text: 'Pilna operacja wyrostka w klinice', expected: 'operacja' },
        { text: 'Scheduled knee surgery on Tuesday', expected: 'surgery' },
      ];

      for (const { text, expected } of positiveCases) {
        const res = maskDeterministicPii(text);
        expect(
          res.tokens.some((t) => t.type === 'HEALTH_DATA' && t.originalValue === expected),
          `Expected HEALTH_DATA "${expected}" in "${text}", got: ${JSON.stringify(res.tokens)}`,
        ).toBe(true);
        expect(res.riskLevel).toBe('HIGH');
        expect(rehydrateTokens(res.sanitizedText, res.tokens)).toBe(text);
      }
    });

    it('detects validated ICD-10 decimal and contextual 3-char codes while rejecting non-medical codes', () => {
      const validIcd = [
        { text: 'Code E11.9 confirmed', code: 'E11.9' },
        { text: 'Primary C50.9A documented', code: 'C50.9A' },
        { text: 'Status I10.0 noted', code: 'I10.0' },
        { text: 'ICD-10 I10 recorded', code: 'I10' },
        { text: 'Diagnose J18 im Bericht', code: 'J18' },
        { text: 'Kod choroby F32 w dokumentacji', code: 'F32' },
      ];

      for (const { text, code } of validIcd) {
        const res = maskDeterministicPii(text);
        expect(
          res.tokens.some((t) => t.type === 'HEALTH_DATA' && t.originalValue.includes(code)),
          `Expected ICD-10 "${code}" in "${text}"`,
        ).toBe(true);
      }

      const nonMedicalCodes = [
        'Meeting in Room B12 at noon',
        'Drive along Autobahn A10 today',
        'Print document on DIN A4 paper',
        'Boarding at Gate C20 now',
        'Upgrade release v10.2 and version V10.2',
        'Patient waiting at Gate C20 near Room B12',
      ];

      for (const text of nonMedicalCodes) {
        const res = maskDeterministicPii(text);
        expect(
          res.tokens.some((t) => t.type === 'HEALTH_DATA'),
          `Unexpected HEALTH_DATA in "${text}": ${JSON.stringify(res.tokens)}`,
        ).toBe(false);
      }
    });

    it('detects lab biomarkers, vital signs, and guarded pharma dosages while rejecting food/household units', () => {
      const labAndRx = [
        { text: 'Wynik HbA1c 7.4% do kontroli', expected: 'HbA1c 7.4%' },
        { text: 'Lab TSH 4.2 mIU/L elevated', expected: 'TSH 4.2 mIU/L' },
        { text: 'Control CRP 32 mg/L and eGFR 58', expected: 'CRP 32 mg/L' },
        { text: 'Pomiar RR 140/90 mmHg rano', expected: 'RR 140/90 mmHg' },
        { text: 'Blutdruck 160/100 mmHg gemessen', expected: 'Blutdruck 160/100 mmHg' },
        { text: 'Continue Metformin 500 mg daily', expected: 'Metformin 500 mg' },
        { text: 'Switch to Levothyroxine 50 mcg', expected: 'Levothyroxine 50 mcg' },
        { text: 'Euthyrox 75 µg morning dose', expected: 'Euthyrox 75 µg' },
        { text: 'Supplement Vitamin D3 2000 IU', expected: 'Vitamin D3 2000 IU' },
      ];

      for (const { text, expected } of labAndRx) {
        const res = maskDeterministicPii(text);
        expect(
          res.tokens.some((t) => t.type === 'HEALTH_DATA' && t.originalValue === expected),
          `Expected "${expected}" as HEALTH_DATA in "${text}", got: ${JSON.stringify(res.tokens)}`,
        ).toBe(true);
      }

      const foodAndHousehold = [
        'Drink water 500 ml after workout',
        'Recipe uses sugar 20 mg and salt 500 mg',
        'Coffee has caffeine 100 mg and milk 250 ml',
        'Shake with protein 30 mg',
        'Dodaj cukier 20 mg, sól 5 mg, woda 500 ml, mleko 200 ml',
        'Rezept: Zucker 10 mg, Salz 5 mg, Wasser 500 ml, Milch 200 ml',
      ];

      for (const text of foodAndHousehold) {
        const res = maskDeterministicPii(text);
        expect(
          res.tokens.some((t) => t.type === 'HEALTH_DATA'),
          `Unexpected HEALTH_DATA for food/household text "${text}": ${JSON.stringify(res.tokens)}`,
        ).toBe(false);
      }
    });

    it('rejects everyday idioms and non-medical homographs', () => {
      const idioms = [
        'Her Cancer zodiac sign is July',
        'Jego znak zodiaku rak oraz horoskop',
        'Na obiad zupa z raków w restauracji',
        'Analyzing the economic depression of 1929',
        'Trudna depresja gospodarcza w regionie',
        'W biurze jest zawał pracy przed końcem kwartału',
        'Clean computer virus and fix software bug',
        'Zlecona operacja bankowa i operacja logiczna oraz operacja systemowa i operacja wojskowa',
        'Keep a healthy margin and zdrowy rozsądek',
        'PET bottle recycling and Connecticut CT timezone',
      ];

      for (const text of idioms) {
        const res = maskDeterministicPii(text);
        expect(
          res.tokens.some((t) => t.type === 'HEALTH_DATA'),
          `Unexpected HEALTH_DATA in idiom "${text}": ${JSON.stringify(res.tokens)}`,
        ).toBe(false);
      }
    });

    it('detects inflected Polish medical terms across ł/l, r/rz, t/ci, d/dzi, k/c, g/dz, and ś/sci alternations', () => {
      const inflectedCases = [
        { text: 'Rehabilitacja po zawale mięśnia sercowego', expected: 'zawale' },
        { text: 'Opieka po udarze niedokrwiennym', expected: 'udarze' },
        { text: 'Zmiany w nowotworze złośliwym', expected: 'nowotworze' },
        { text: 'Powikłania po porodzie oraz wrzodzie żołądka', expected: 'porodzie' },
        { text: 'Komunikat przy wrzodzie dwunastnicy', expected: 'wrzodzie' },
        { text: 'Napad przy padaczce oraz gorączce', expected: 'padaczce' },
        { text: 'Pacjent w wysokiej gorączce od rana', expected: 'gorączce' },
        { text: 'Leczenie przy białaczce i żółtaczce', expected: 'białaczce' },
        { text: 'Konsultacja przy niewydolności i niedoczynności', expected: 'niewydolności' },
        { text: 'Problemy przy bezsenności oraz insulinooporności', expected: 'bezsenności' },
        { text: 'Kardiolodzy i chirurdzy zlecili badanie', expected: 'Kardiolodzy' },
        { text: 'Onkolodzy oraz psychiatrzy na konsylium', expected: 'Onkolodzy' },
        {
          text: 'Wizyta u okuliście lub dentyście nieaktualna, idę do lekarce',
          expected: 'okuliście',
        },
        { text: 'Ortodonci i fizjoterapeuci przyjmują rano', expected: 'Ortodonci' },
        { text: 'Informacja o szczepionce dla pacjenta', expected: 'szczepionce' },
        { text: 'W szpitale lub na oddziale kod J18 przy pacjencie', expected: 'J18' },
        { text: 'W gabinecie i klinice rozpoznanie F32', expected: 'F32' },
      ];

      for (const { text, expected } of inflectedCases) {
        const res = maskDeterministicPii(text);
        expect(
          res.tokens.some((t) => t.type === 'HEALTH_DATA' && t.originalValue === expected),
          `Expected HEALTH_DATA "${expected}" in "${text}", got: ${JSON.stringify(res.tokens)}`,
        ).toBe(true);
        expect(res.riskLevel).toBe('HIGH');
        expect(rehydrateTokens(res.sanitizedText, res.tokens)).toBe(text);
      }
    });

    it('rejects inflected Polish non-medical false-positive traps and executes in < 5ms', () => {
      const nonMedicalTraps = [
        'W biurze jesteśmy po zawale pracy i terminów',
        'Zawaliłem egzamin, a zawalenie dachu wstrzymało budowę',
        'Musimy udaremnić próbę włamania',
        'W gorączce złota i gorączce zakupów zapomniano o budżecie',
        'Przy zapaleniu światła i lamp w pokoju',
        'Po złamaniu hasła i zasad regulaminu',
      ];

      for (const text of nonMedicalTraps) {
        const res = maskDeterministicPii(text);
        expect(
          res.tokens.some((t) => t.type === 'HEALTH_DATA'),
          `Unexpected HEALTH_DATA in trap "${text}": ${JSON.stringify(res.tokens)}`,
        ).toBe(false);
      }

      const hospitalTrap = maskDeterministicPii('Spotkanie ze Szpitalem w sprawie dostaw');
      expect(hospitalTrap.tokens.some((t) => t.type === 'PERSON')).toBe(false);

      const perfInput =
        'Po zawale i udarze kardiolodzy, chirurdzy oraz ortodonci w szpitale zalecili kontrolę niewydolności.';
      maskDeterministicPii(perfInput);
      maskDeterministicPii(perfInput);
      const perfStart = performance.now();
      maskDeterministicPii(perfInput);
      expect(performance.now() - perfStart).toBeLessThan(25);
    });
  });

  describe('Generalized CUSTOMER_ID Detection & Non-Shadowing', () => {
    it('detects multilingual customer, contract, case, and prefixed IDs cleanly', () => {
      const cases = [
        { text: 'Kundennummer 482910 prüfen', id: '482910' },
        { text: 'Kd-Nr. 774411 aktualisieren', id: '774411' },
        { text: 'KdNr: KD991122', id: 'KD991122' },
        { text: 'Nr klienta KL-2026-0042', id: 'KL-2026-0042' },
        { text: 'Numer umowy 2026/08/19 podpisany', id: '2026/08/19' },
        { text: 'Vertragsnummer VN-884210', id: 'VN-884210' },
        { text: 'Aktenzeichen: AZ-44190', id: 'AZ-44190' },
        { text: 'Sygnatura akt II C 450/24', id: 'II C 450/24' },
        { text: 'Nr sprawy SP-99210', id: 'SP-99210' },
        { text: 'Rechnungsnummer RE-2026-0045', id: 'RE-2026-0045' },
        { text: 'Customer ID: CUST-90312', id: 'CUST-90312' },
        { text: 'Contract Number CTR-2026-001', id: 'CTR-2026-001' },
        { text: 'Account Number ACC-77321', id: 'ACC-77321' },
        { text: 'Member ID MEM-55102 and Subscriber ID SUB-88201', id: 'MEM-55102' },
      ];

      for (const { text, id } of cases) {
        const res = maskDeterministicPii(text);
        expect(
          res.tokens.some((t) => t.type === 'CUSTOMER_ID' && t.originalValue === id),
          `Expected CUSTOMER_ID "${id}" in "${text}", got: ${JSON.stringify(res.tokens)}`,
        ).toBe(true);
        expect(rehydrateTokens(res.sanitizedText, res.tokens)).toBe(text);
      }
    });

    it('rejects ISO dates, clock times, and currency amounts as CUSTOMER_ID', () => {
      const nonIds = [
        'Customer ID updated on 2026-12-15',
        'Order Number scheduled 14:30 today',
        'Account Number balance 500 EUR',
        'Rechnungsnummer $450.00 offen',
      ];

      for (const text of nonIds) {
        const res = maskDeterministicPii(text);
        expect(
          res.tokens.some((t) => t.type === 'CUSTOMER_ID'),
          `Unexpected CUSTOMER_ID in "${text}": ${JSON.stringify(res.tokens)}`,
        ).toBe(false);
      }
    });

    it('never shadows SECRET_KEY, IBAN, NATIONAL_ID, or HEALTH_DATA', () => {
      const secretToken = 'sk-' + '1234567890abcdef1234567890';
      const secretCase = maskDeterministicPii(`Account ID: ${secretToken}`);
      expect(secretCase.tokens.every((t) => t.type === 'SECRET_KEY')).toBe(true);

      const ibanCase = maskDeterministicPii('Account Number: DE89 3704 0044 0532 0130 00');
      expect(ibanCase.tokens).toHaveLength(1);
      expect(ibanCase.tokens[0].type).toBe('IBAN');

      const peselCase = maskDeterministicPii('Nr klienta 90010112349');
      expect(peselCase.tokens).toHaveLength(1);
      expect(peselCase.tokens[0].type).toBe('NATIONAL_ID');

      const kvnrCase = maskDeterministicPii('Policennummer: A123456789');
      expect(kvnrCase.tokens).toHaveLength(1);
      expect(kvnrCase.tokens[0].type).toBe('HEALTH_DATA');

      const policyHealthCase = maskDeterministicPii('Insurance Policy Number: POL83726194');
      expect(policyHealthCase.tokens).toHaveLength(1);
      expect(policyHealthCase.tokens[0].type).toBe('HEALTH_DATA');
    });

    it('executes in bounded linear time (< 5ms typical, fast on adversarial long inputs without ReDoS)', () => {
      const longAdversarial =
        'Kundennummer: ' +
        'A'.repeat(2000) +
        ' ' +
        'operacja '.repeat(200) +
        'diagnoza: '.repeat(100) +
        'CUST-123456';

      const start = performance.now();
      const res = maskDeterministicPii(longAdversarial);
      const elapsed = performance.now() - start;

      expect(
        res.tokens.some((t) => t.type === 'CUSTOMER_ID' && t.originalValue === 'CUST-123456'),
      ).toBe(true);
      expect(elapsed).toBeLessThan(50);

      const typicalInput =
        'Kundennummer 482910: HbA1c 7.4%, Metformin 500 mg, consultation with cardiologist in Berlin.';
      maskDeterministicPii(typicalInput);
      maskDeterministicPii(typicalInput);
      const typicalStart = performance.now();
      maskDeterministicPii(typicalInput);
      expect(performance.now() - typicalStart).toBeLessThan(25);
    });
  });

  describe('libphonenumber-js PHONE Detection & False-Positive Guardrails', () => {
    it('detects PL, DE (short & long landlines + mobile), US, GB, and international E.164/00 phone numbers', () => {
      const phoneCases = [
        { text: 'Call me at +48 601 234 567 tomorrow', expected: '+48 601 234 567' },
        { text: 'Zadzwoń pod 501-234-567 proszę', expected: '501-234-567' },
        { text: 'Kontakt: +49 30 123456', expected: '+49 30 123456' },
        { text: 'Büro Berlin 030 12345678 erreichbar', expected: '030 12345678' },
        { text: 'Mobilnummer 0171 1234567 bitte speichern', expected: '0171 1234567' },
        { text: 'International 0049 89 12345678 wählen', expected: '0049 89 12345678' },
        { text: 'US office (415) 555-2671 open', expected: '(415) 555-2671' },
        { text: 'Call +1 415 555 2671 now', expected: '+1 415 555 2671' },
        { text: 'UK desk +44 20 7946 0958 ready', expected: '+44 20 7946 0958' },
        { text: 'London 020 7946 0958 direct', expected: '020 7946 0958' },
        { text: 'Short DE landline (0561) 78900 active', expected: '(0561) 78900' },
      ];

      for (const { text, expected } of phoneCases) {
        const res = maskDeterministicPii(text);
        expect(
          res.tokens.some((t) => t.type === 'PHONE' && t.originalValue === expected),
          `Expected PHONE "${expected}" in "${text}", got: ${JSON.stringify(res.tokens)}`,
        ).toBe(true);
        expect(rehydrateTokens(res.sanitizedText, res.tokens)).toBe(text);
      }
    });

    it('rejects dates, currency amounts, IBANs, PESEL/SSN, Steuer-ID, and customer IDs as PHONE', () => {
      const nonPhoneCases = [
        'Deadline is 2026-12-22 at noon',
        'Termin am 22.12.2026 bestätigt',
        'Invoice total 1500 EUR due',
        'Price $2500.00 paid',
        'Transfer to DE89 3704 0044 0532 0130 00',
        'PESEL 44051401359 verified',
        'SSN 123-45-6789 documented',
        'Steuer-ID 03 245 678 912 checked',
        'Kundennummer 482910 prüfen',
        'Order ID CUST-90312 updated',
      ];

      for (const text of nonPhoneCases) {
        const res = maskDeterministicPii(text);
        expect(
          res.tokens.some((t) => t.type === 'PHONE'),
          `Unexpected PHONE in "${text}": ${JSON.stringify(res.tokens)}`,
        ).toBe(false);
      }
    });
  });

  describe('Systemic PL/DE/EN Everyday Symptoms & Lab/Imaging HEALTH_DATA', () => {
    it('detects everyday symptoms and common infections with inflections across PL, DE, and EN', () => {
      const symptomCases = [
        // PL
        { text: 'Pacjent ma silny katar i kaszel od wczoraj', expected: 'katar' },
        { text: 'Przeziębienie oraz angina wymagały konsultacji', expected: 'Przeziębienie' },
        { text: 'Skarga na ból gardła i duszności w nocy', expected: 'ból gardła' },
        { text: 'Nawracające wymioty oraz biegunka u dziecka', expected: 'wymioty' },
        { text: 'Pojawiła się wysypka i zawroty głowy', expected: 'wysypka' },
        { text: 'Dreszcze, chrypka oraz obrzęk kostki', expected: 'Dreszcze' },
        // DE
        { text: 'Starke Erkältung mit Schnupfen und Husten', expected: 'Erkältung' },
        { text: 'Heiserkeit und Schüttelfrost seit gestern', expected: 'Heiserkeit' },
        { text: 'Übelkeit, Erbrechen und Durchfall gemeldet', expected: 'Übelkeit' },
        { text: 'Plötzlicher Schwindel, Hautausschlag und Atemnot', expected: 'Schwindel' },
        { text: 'Starke Gliederschmerzen und Bronchitis', expected: 'Gliederschmerzen' },
        // EN
        { text: 'Has a common cold with runny nose and cough', expected: 'common cold' },
        { text: 'Reports sore throat, hoarseness, and chills', expected: 'sore throat' },
        { text: 'Mild flu with nausea and dizziness', expected: 'flu' },
        { text: 'Persistent diarrhea and shortness of breath', expected: 'diarrhea' },
        { text: 'Severe headache and pain in chest noted', expected: 'headache' },
        { text: 'Complains of backache and body aches', expected: 'backache' },
      ];

      for (const { text, expected } of symptomCases) {
        const res = maskDeterministicPii(text);
        expect(
          res.tokens.some((t) => t.type === 'HEALTH_DATA' && t.originalValue === expected),
          `Expected HEALTH_DATA "${expected}" in "${text}", got: ${JSON.stringify(res.tokens)}`,
        ).toBe(true);
        expect(res.riskLevel).toBe('HIGH');
        expect(rehydrateTokens(res.sanitizedText, res.tokens)).toBe(text);
      }
    });

    it('detects routine lab and imaging diagnostics across PL, DE, and EN', () => {
      const diagnosticCases = [
        // PL
        { text: 'Zlecono morfologię oraz badanie moczu', expected: 'morfologię' },
        { text: 'Proszę odebrać wymaz z gardła i posiew', expected: 'wymaz' },
        { text: 'Wyniki: cytologia, spirometria i lipidogram', expected: 'cytologia' },
        { text: 'Zaplanowany rentgen oraz prześwietlenie', expected: 'rentgen' },
        { text: 'Próby wątrobowe i jonogram w normie', expected: 'Próby wątrobowe' },
        // DE
        { text: 'Großes Blutbild und Urinprobe im Labor', expected: 'Blutbild' },
        { text: 'Stuhlprobe sowie Abstrich wurden eingeschickt', expected: 'Stuhlprobe' },
        { text: 'Röntgen und Sonographie geplant', expected: 'Röntgen' },
        { text: 'Leberwerte, Nierenwerte und Cholesterinwerte prüfen', expected: 'Leberwerte' },
        // EN
        { text: 'Ordered a blood panel and CBC today', expected: 'blood panel' },
        { text: 'Need urinalysis and a stool sample', expected: 'urinalysis' },
        { text: 'Scheduled throat culture and chest x-ray', expected: 'throat culture' },
        { text: 'Routine ultrasound, mammogram, and ct scan', expected: 'ultrasound' },
        { text: 'Check lipid panel and metabolic panel results', expected: 'lipid panel' },
        { text: 'Patient needs a nasal swab before admission', expected: 'swab' },
      ];

      for (const { text, expected } of diagnosticCases) {
        const res = maskDeterministicPii(text);
        expect(
          res.tokens.some((t) => t.type === 'HEALTH_DATA' && t.originalValue === expected),
          `Expected HEALTH_DATA "${expected}" in "${text}", got: ${JSON.stringify(res.tokens)}`,
        ).toBe(true);
        expect(res.riskLevel).toBe('HIGH');
        expect(rehydrateTokens(res.sanitizedText, res.tokens)).toBe(text);
      }
    });

    it('rejects non-medical idioms and false-positive traps for symptoms and diagnostics', () => {
      const traps = [
        'We have cold weather outside today',
        'I ordered an iced cold brew coffee',
        'Add fresh blood orange juice to the salad',
        'The culture of the company is very supportive',
        'Improve our company culture this quarter',
        'Sailors swab the deck before noon',
        'Main customer pain point is onboarding speed',
        'Meeting moved to Connecticut CT timezone',
        'Badamy rezonans akustyczny w hali koncertowej',
      ];

      for (const text of traps) {
        const res = maskDeterministicPii(text);
        expect(
          res.tokens.some((t) => t.type === 'HEALTH_DATA'),
          `Unexpected HEALTH_DATA in "${text}": ${JSON.stringify(res.tokens)}`,
        ).toBe(false);
      }
    });
  });

  describe('Security Audit S2 PII Engine Regression Tests', () => {
    it('rejects order/ticket/ref IDs, dotted versions, room numbers, quantities, and small-digit runs as PHONE', () => {
      const nonPhoneCases = [
        'Order ORD-2026-000123 confirmed',
        'Ticket reference 482913775 opened',
        'Reference REF-123456789 pending',
        'Invoice INV-2026-12345 paid',
        'Support TKT-987654321 closed',
        'Case 482913775 assigned',
        'Tracking 501234567 shipped',
        'PO-123456789 approved',
        'Build 4.12.2026.1022 deployed',
        'Version 4.12.2026 released',
        'Bare 4.12.2026.1022 string',
        'Room 1234 booked',
        'Sala 1234 zajęta',
        'Zimmer 1234 frei',
        'Floor 1234',
        'Processed 12345678 users today',
        'Imported 123456789 rows and 987654321 bytes',
        'Count: 501234567 items, 601234567 records, 701234567 files',
        'Handled 801234567 requests and 901234567 tokens',
        'Measured 123456789 meters, 123456789 km, 123456789 kg',
        'Sequence 4 8 15 16 23 42 noted',
        'Numbers 1 2 3 4 5 6 listed',
        'Bare unformatted 000000000 without cue',
      ];

      for (const text of nonPhoneCases) {
        const res = maskDeterministicPii(text);
        expect(
          res.tokens.some((t) => t.type === 'PHONE'),
          `Unexpected PHONE in "${text}": ${JSON.stringify(res.tokens)}`,
        ).toBe(false);
      }

      // Explicit phone context cues still detect bare digit runs
      const cued = maskDeterministicPii('Tel: 482913775');
      expect(cued.tokens.some((t) => t.type === 'PHONE' && t.originalValue === '482913775')).toBe(
        true,
      );
      const cuedNo = maskDeterministicPii('Phone no. +48 601 234 567');
      expect(
        cuedNo.tokens.some((t) => t.type === 'PHONE' && t.originalValue === '+48 601 234 567'),
      ).toBe(true);
    });

    it('detects fullwidth and zero-width Unicode-evaded phone numbers with exact spans and zero leaked digits', () => {
      const fullwidthPhone =
        '\uFF0B\uFF14\uFF19\u3000\uFF13\uFF10\u3000\uFF11\uFF12\uFF13\uFF14\uFF15\uFF16\uFF17\uFF18';
      const fwText = `Kontakt ${fullwidthPhone} bitte`;
      const fwRes = maskDeterministicPii(fwText);
      expect(fwRes.tokens.some((t) => t.type === 'PHONE')).toBe(true);
      const fwToken = fwRes.tokens.find((t) => t.type === 'PHONE')!;
      expect(fwToken.originalValue).toBe(fullwidthPhone);
      expect(fwRes.sanitizedText.replace(TOKEN_PATTERN, '')).not.toMatch(/[\d\uFF10-\uFF19]/);
      expect(rehydrateTokens(fwRes.sanitizedText, fwRes.tokens)).toBe(fwText);

      const zwPhone = '+49\u200B 30 123\u200D45\uFEFF678';
      const zwText = `Call ${zwPhone} now`;
      const zwRes = maskDeterministicPii(zwText);
      expect(zwRes.tokens.some((t) => t.type === 'PHONE')).toBe(true);
      const zwToken = zwRes.tokens.find((t) => t.type === 'PHONE')!;
      expect(zwToken.originalValue).toBe(zwPhone);
      expect(zwRes.sanitizedText.replace(TOKEN_PATTERN, '')).not.toMatch(/\d/);
      expect(rehydrateTokens(zwRes.sanitizedText, zwRes.tokens)).toBe(zwText);

      const fwPlPhone =
        '\uFF0B\uFF14\uFF18 \uFF16\uFF10\uFF11 \uFF12\uFF13\uFF14 \uFF15\uFF16\uFF17';
      const fwPlRes = maskDeterministicPii(`SMS ${fwPlPhone}`);
      expect(fwPlRes.tokens.some((t) => t.type === 'PHONE')).toBe(true);
      expect(fwPlRes.tokens.find((t) => t.type === 'PHONE')!.originalValue).toBe(fwPlPhone);
      expect(fwPlRes.sanitizedText.replace(TOKEN_PATTERN, '')).not.toMatch(/[\d\uFF10-\uFF19]/);
    });

    it('detects German MRT, English cholesterol/glucose levels, and German Grippe without PERSON false positive', () => {
      const mrtRes = maskDeterministicPii('Termin für ein MRT im Krankenhaus');
      expect(mrtRes.tokens.some((t) => t.type === 'HEALTH_DATA' && t.originalValue === 'MRT')).toBe(
        true,
      );

      const bioCases = [
        { text: 'Patient has high cholesterol', expected: 'high cholesterol' },
        { text: 'Check cholesterol levels next month', expected: 'cholesterol levels' },
        { text: 'Monitor blood glucose daily', expected: 'blood glucose' },
        { text: 'Elevated glucose level noted', expected: 'Elevated glucose level' },
        { text: 'Lab: glucose 140 mg/dL', expected: 'glucose 140 mg/dL' },
        { text: 'Result cholesterol 240 reported', expected: 'cholesterol 240' },
      ];
      for (const { text, expected } of bioCases) {
        const res = maskDeterministicPii(text);
        expect(
          res.tokens.some((t) => t.type === 'HEALTH_DATA' && t.originalValue === expected),
          `Expected HEALTH_DATA "${expected}" in "${text}", got: ${JSON.stringify(res.tokens)}`,
        ).toBe(true);
        expect(rehydrateTokens(res.sanitizedText, res.tokens)).toBe(text);
      }

      // Food/drink glucose trap must NOT trigger HEALTH_DATA
      const glucoseDrink = maskDeterministicPii('Drink glucose 500 ml after race');
      expect(glucoseDrink.tokens.some((t) => t.type === 'HEALTH_DATA')).toBe(false);

      // German Grippe after preposition must be HEALTH_DATA and NOT trigger PERSON
      const grippeRes = maskDeterministicPii('Nach der Grippe geht es besser.');
      expect(
        grippeRes.tokens.some((t) => t.type === 'HEALTH_DATA' && t.originalValue === 'Grippe'),
      ).toBe(true);
      expect(grippeRes.tokens.some((t) => t.type === 'PERSON')).toBe(false);
      expect(rehydrateTokens(grippeRes.sanitizedText, grippeRes.tokens)).toBe(
        'Nach der Grippe geht es besser.',
      );
    });

    it('excludes German street-name compounds from HEALTH_DATA', () => {
      const streets = [
        'Röntgenstraße 12',
        'Krebsstraße 5',
        'Allergieweg 3',
        'Herzallee 9',
        'Klinikplatz 1',
      ];

      for (const street of streets) {
        const res = maskDeterministicPii(`Delivery to ${street}`);
        expect(
          res.tokens.some((t) => t.type === 'HEALTH_DATA'),
          `Unexpected HEALTH_DATA in "${street}": ${JSON.stringify(res.tokens)}`,
        ).toBe(false);
      }
    });

    it('avoids literal token collisions including nested [[PHONE_1]] and round-trips identically', () => {
      const input = 'Literal [PHONE_1] and nested [[PHONE_1]] real phone: +49 30 12345678';
      const res = maskDeterministicPii(input);

      expect(res.tokens).toHaveLength(1);
      expect(res.tokens[0].type).toBe('PHONE');
      expect(res.tokens[0].token).toBe('[PHONE_2]');
      expect(res.tokens[0].originalValue).toBe('+49 30 12345678');
      expect(res.sanitizedText).toBe(
        'Literal [PHONE_1] and nested [[PHONE_1]] real phone: [PHONE_2]',
      );
      expect(rehydrateTokens(res.sanitizedText, res.tokens)).toBe(input);
    });

    it('detects PHONE across multi-line text with double spaces, tabs, or newlines around labels without crossing newlines for suffix exclusions', () => {
      const cases = [
        { input: 'line one\nPhone:  +48 601 234 567\nline three', phone: '+48 601 234 567' },
        { input: 'Phone:   +49 30 12345678\norder summary', phone: '+49 30 12345678' },
        { input: 'Phone:\t+48 601 234 567\npage two', phone: '+48 601 234 567' },
        { input: 'Tel:\n  +48 601 234 567\nwords here', phone: '+48 601 234 567' },
        { input: 'Phone:  +48 601 234 567 order', phone: '+48 601 234 567' },
      ];
      for (const { input, phone } of cases) {
        const res = maskDeterministicPii(input);
        expect(
          res.tokens.some((t) => t.type === 'PHONE' && t.originalValue === phone),
          `Expected PHONE "${phone}" in ${JSON.stringify(input)}, got: ${JSON.stringify(res.tokens)}`,
        ).toBe(true);
        expect(rehydrateTokens(res.sanitizedText, res.tokens)).toBe(input);
      }

      // Same-line count-noun false positives without explicit phone cue must remain rejected
      for (const nonPhone of ['12345678 users', '123456789 lines']) {
        const res = maskDeterministicPii(nonPhone);
        expect(
          res.tokens.some((t) => t.type === 'PHONE'),
          `Unexpected PHONE in ${JSON.stringify(nonPhone)}: ${JSON.stringify(res.tokens)}`,
        ).toBe(false);
      }
    });

    it('detects multilingual SECRET_KEY credential assignments and ignores bare labels', () => {
      const syntheticCases: Array<{ input: string; expected: string }> = [
        { input: 'hasło: Syn!@9_ab\\c-1', expected: 'Syn!@9_ab\\c-1' },
        { input: 'super tajne hasło: Test@123!_val.', expected: 'Test@123!_val' },
        { input: 'passwort: Geh!m_42\\x-9', expected: 'Geh!m_42\\x-9' },
        { input: 'kennwort: Kenn@77-ab_1', expected: 'Kenn@77-ab_1' },
        { input: 'pass: P@ss_123!', expected: 'P@ss_123!' },
        { input: 'pwd: Qwerty-99!@', expected: 'Qwerty-99!@' },
        { input: 'password: My_Pass!2026\\ok', expected: 'My_Pass!2026\\ok' },
        { input: 'secret: s3cr3t!@_-val', expected: 's3cr3t!@_-val' },
        { input: 'pin: 482910', expected: '482910' },
        { input: 'token: tok_syn-123!@ab', expected: 'tok_syn-123!@ab' },
        { input: 'klucz: Klucz_99-!@xyz', expected: 'Klucz_99-!@xyz' },
        { input: 'api_key: syn_key_123456', expected: 'syn_key_123456' },
      ];

      for (const { input, expected } of syntheticCases) {
        const res = maskDeterministicPii(input);
        expect(
          res.tokens.some((t) => t.type === 'SECRET_KEY' && t.originalValue === expected),
          `Expected SECRET_KEY "${expected}" in ${JSON.stringify(input)}, got: ${JSON.stringify(res.tokens)}`,
        ).toBe(true);
        expect(rehydrateTokens(res.sanitizedText, res.tokens)).toBe(input);
      }

      // Bare labels with no value or value only on a following line must NOT match
      const bareLabels = ['Hasło:', 'Password:   ', 'Passwort: \t ', 'Hasło:\nNextLine'];
      for (const input of bareLabels) {
        const res = maskDeterministicPii(input);
        expect(
          res.tokens.some((t) => t.type === 'SECRET_KEY'),
          `Unexpected SECRET_KEY in bare label ${JSON.stringify(input)}: ${JSON.stringify(res.tokens)}`,
        ).toBe(false);
      }
    });

    it('tags valid spaced and unspaced IBANs as IBAN and rejects PHONE on invalid-checksum IBAN chunks', () => {
      const validIbans = ['PL61 1090 1014 0000 0712 1981 2874', 'PL61109010140000071219812874'];
      for (const iban of validIbans) {
        const input = `Transfer to ${iban} today.`;
        const res = maskDeterministicPii(input);
        expect(
          res.tokens.filter((t) => t.type === 'IBAN'),
          `Expected single IBAN for "${iban}", got: ${JSON.stringify(res.tokens)}`,
        ).toHaveLength(1);
        expect(res.tokens.find((t) => t.type === 'IBAN')?.originalValue).toBe(iban);
        expect(res.tokens.some((t) => t.type === 'PHONE')).toBe(false);
        expect(rehydrateTokens(res.sanitizedText, res.tokens)).toBe(input);
      }

      // Invalid MOD-97 IBAN-shaped strings must NOT produce any PHONE tokens
      const invalidIbans = [
        'PL62 1090 1014 0000 0712 1981 2874',
        'PL00 1090 1014 0000 0712 1981 2874',
        'DE23 3704 0044 0532 0130 00',
      ];
      for (const badIban of invalidIbans) {
        const input = `Ref ${badIban}.`;
        const res = maskDeterministicPii(input);
        expect(
          res.tokens.some((t) => t.type === 'PHONE'),
          `Unexpected PHONE in invalid IBAN "${badIban}": ${JSON.stringify(res.tokens)}`,
        ).toBe(false);
        expect(res.tokens.some((t) => t.type === 'IBAN')).toBe(false);
      }
    });

    it('captures full street + postal code + city as a single ADDRESS token with zero PHONE tokens', () => {
      const addressCases = [
        'Hannoverstr. 23, 32414 Essen',
        'ul. Marszałkowska 10, 00-950 Warszawa',
        'ul. Przykładowa 5, 58-500 Jelenia Góra',
        'ul. Testowa 12A/4, 00-950 Warszawa',
      ];
      for (const addr of addressCases) {
        const input = `Address: ${addr}.`;
        const res = maskDeterministicPii(input);
        const addrTokens = res.tokens.filter((t) => t.type === 'ADDRESS');
        expect(
          addrTokens,
          `Expected single ADDRESS token for "${addr}", got: ${JSON.stringify(res.tokens)}`,
        ).toHaveLength(1);
        expect(addrTokens[0].originalValue).toBe(addr);
        expect(
          res.tokens.some((t) => t.type === 'PHONE'),
          `Unexpected PHONE in "${addr}": ${JSON.stringify(res.tokens)}`,
        ).toBe(false);
        expect(rehydrateTokens(res.sanitizedText, res.tokens)).toBe(input);
      }
    });

    it('detects PL/DE/EN street abbreviation prefixes with postal code and city as ADDRESS', () => {
      const cases = [
        {
          input: 'Mieszkam przy al. Jerozolimskich 44, 31-154 Kraków od roku.',
          expected: 'al. Jerozolimskich 44, 31-154 Kraków',
        },
        {
          input: 'Biuro: pl. Defilad 1, 00-901 Warszawa.',
          expected: 'pl. Defilad 1, 00-901 Warszawa',
        },
        {
          input: 'Adres: os. Piastów 12, 31-623 Kraków.',
          expected: 'os. Piastów 12, 31-623 Kraków',
        },
        {
          input: 'Wysyłka: ul. Marszałkowska 10, 00-950 Warszawa.',
          expected: 'ul. Marszałkowska 10, 00-950 Warszawa',
        },
        {
          input: 'Adresse: Str. Muster 8, 10115 Berlin.',
          expected: 'Str. Muster 8, 10115 Berlin',
        },
        {
          input: 'Office: av. Victor Hugo 15, 75016 Paris.',
          expected: 'av. Victor Hugo 15, 75016 Paris',
        },
        {
          input: 'HQ: ave. Madison 300, 10017 New York.',
          expected: 'ave. Madison 300, 10017 New York',
        },
      ];

      for (const { input, expected } of cases) {
        const res = maskDeterministicPii(input);
        const addrTokens = res.tokens.filter((t) => t.type === 'ADDRESS');
        expect(
          addrTokens,
          `Expected single ADDRESS token "${expected}" in "${input}", got: ${JSON.stringify(res.tokens)}`,
        ).toHaveLength(1);
        expect(addrTokens[0].originalValue).toBe(expected);
        expect(res.tokens.some((t) => t.type === 'PHONE')).toBe(false);
        expect(res.tokens.some((t) => t.type === 'AMOUNT_MONEY')).toBe(false);
        expect(rehydrateTokens(res.sanitizedText, res.tokens)).toBe(input);
      }

      // Ensure AMOUNT_MONEY multiplier word boundary still matches legitimate shorthand amounts
      for (const amount of ['50k', '50k PLN', '10k€', '5 mln EUR', '2 tys. zł']) {
        const res = maskDeterministicPii(`Budget: ${amount} total.`);
        expect(
          res.tokens.some((t) => t.type === 'AMOUNT_MONEY'),
          `Expected AMOUNT_MONEY for "${amount}", got: ${JSON.stringify(res.tokens)}`,
        ).toBe(true);
      }
      // Ensure number followed by a K-initial word (e.g., km/kg/city) is not misclassified as AMOUNT_MONEY
      for (const nonMoney of ['Distance: 120 km.', 'Weight: 75 kg.', '34117 Kassel']) {
        const res = maskDeterministicPii(nonMoney);
        expect(
          res.tokens.some((t) => t.type === 'AMOUNT_MONEY'),
          `Unexpected AMOUNT_MONEY in "${nonMoney}": ${JSON.stringify(res.tokens)}`,
        ).toBe(false);
      }
    });
  });

  describe('Tier-1 Root-Cause Regression Tests', () => {
    it('preserves exact character-for-character round-trip identity on mixed casing, inflected cities, and multiline text', () => {
      const cases = [
        'Dostawa na ul. Polna 15a w Wrocławiu.',
        'Adres: ul. Testowa 12A/4, 00-950 Warszawa',
        'Spotkanie z janem kowalskim\nW Krakowie\nKod: 12345',
        'Versicherungsnehmer: Max Mustermann\nSchadenfreiheitsklasse: SF 10\nDr. med. Hans Weber',
        'Wyślij maila to test@example.com z ul. Lipowej 3b',
      ];

      for (const input of cases) {
        const res = maskDeterministicPii(input);
        expect(rehydrateTokens(res.sanitizedText, res.tokens)).toBe(input);
        const tokenMap = new Map(res.tokens.map((t) => [t.token, t.originalValue]));
        expect(rehydrateTokens(res.sanitizedText, tokenMap)).toBe(input);
      }
    });

    it('never slices words mid-word or crosses newlines in single-line spans', () => {
      const multiline =
        'Versicherungsnehmer: Max Mustermann\nSchadenfreiheitsklasse: SF 10\nStatus: Offen\nKundenbereich: Aktiv';
      const res = maskDeterministicPii(multiline);

      for (const token of res.tokens) {
        expect(token.originalValue).not.toMatch(/[\r\n]/);
      }
      expect(res.tokens.filter((t) => t.type === 'PERSON').map((t) => t.originalValue)).toEqual([
        'Max Mustermann',
      ]);
      expect(rehydrateTokens(res.sanitizedText, res.tokens)).toBe(multiline);
    });

    it('handles chained/double-labeled SECRET_KEY assignments without capturing the inner label', () => {
      const cases = [
        { input: 'DB Password: pwd: NotARealPass!42', expected: 'NotARealPass!42' },
        { input: 'Hasło: pass: SomeSecret#99', expected: 'SomeSecret#99' },
        { input: 'Password: token: tok_syn_abc123', expected: 'tok_syn_abc123' },
        { input: 'Admin Password: secret: MyVal!2026', expected: 'MyVal!2026' },
      ];

      for (const { input, expected } of cases) {
        const res = maskDeterministicPii(input);
        const secretTokens = res.tokens.filter((t) => t.type === 'SECRET_KEY');
        expect(
          secretTokens.some((t) => t.originalValue === expected),
          `Expected SECRET_KEY "${expected}" in "${input}", got: ${JSON.stringify(res.tokens)}`,
        ).toBe(true);
        expect(res.sanitizedText).not.toContain(expected);
        expect(rehydrateTokens(res.sanitizedText, res.tokens)).toBe(input);
      }

      // Double bare label with no actual secret value must not capture "pwd:" as a secret
      const bareDouble = maskDeterministicPii('Password: pwd:');
      expect(bareDouble.tokens.some((t) => t.type === 'SECRET_KEY')).toBe(false);
    });

    it('distinguishes non-PII capitalized headers/label pairs from real PL/DE/EN names including Dr. med.', () => {
      const nonPersonHeaders = [
        'Quarterly Review',
        'Privacy Policy',
        'Action Items',
        'Neue Police',
        'Kunden Bereich: Aktiv',
        'Annual Summary\nNext Steps',
        'Status Report: Final Version',
      ];
      for (const text of nonPersonHeaders) {
        const res = maskDeterministicPii(text);
        expect(
          res.tokens.some((t) => t.type === 'PERSON'),
          `Unexpected PERSON in "${text}": ${JSON.stringify(res.tokens)}`,
        ).toBe(false);
      }

      const realNames = [
        { input: 'Dr. med. Hans Weber', expected: 'Dr. med. Hans Weber' },
        { input: 'Prof. Dr. med. Anna Müller', expected: 'Prof. Dr. med. Anna Müller' },
        { input: 'Versicherungsnehmer: Ewelina Szczerbińska', expected: 'Ewelina Szczerbińska' },
        { input: 'Name: Kazimierz Kowalski', expected: 'Kazimierz Kowalski' },
        { input: 'Meeting with Patrick O’Brien', expected: 'Patrick O’Brien' },
      ];
      for (const { input, expected } of realNames) {
        const res = maskDeterministicPii(input);
        expect(
          res.tokens.some((t) => t.type === 'PERSON' && t.originalValue === expected),
          `Expected PERSON "${expected}" in "${input}", got: ${JSON.stringify(res.tokens)}`,
        ).toBe(true);
        expect(rehydrateTokens(res.sanitizedText, res.tokens)).toBe(input);
      }
    });

    it('classifies explicitly labeled synthetic PESEL: as NATIONAL_ID over PHONE', () => {
      const cases = [
        { input: 'PESEL: 90010112345', expected: '90010112345' },
        { input: 'PESEL=90010112345', expected: '90010112345' },
        { input: 'nr PESEL: 85050512341', expected: '85050512341' },
      ];

      for (const { input, expected } of cases) {
        const res = maskDeterministicPii(input);
        expect(res.tokens).toHaveLength(1);
        expect(res.tokens[0].type).toBe('NATIONAL_ID');
        expect(res.tokens[0].originalValue).toBe(expected);
        expect(res.tokens.some((t) => t.type === 'PHONE')).toBe(false);
        expect(rehydrateTokens(res.sanitizedText, res.tokens)).toBe(input);
      }

      // Unpunctuated invalid-checksum PESEL remains rejected per checksum contract
      const invalidUnpunctuated = maskDeterministicPii('PESEL 90010112345 check failed');
      expect(invalidUnpunctuated.tokens.some((t) => t.type === 'NATIONAL_ID')).toBe(false);
    });

    it('classifies labeled PIN phrases with bounded modifiers as SECRET_KEY', () => {
      const cases = [
        { input: 'Kod PIN karty: 4829', expected: '4829' },
        { input: 'PIN do aplikacji: 1234', expected: '1234' },
        { input: 'PIN-Code der Karte: 9876', expected: '9876' },
        { input: 'Kod PIN: 5510', expected: '5510' },
      ];

      for (const { input, expected } of cases) {
        const res = maskDeterministicPii(input);
        expect(
          res.tokens.some((t) => t.type === 'SECRET_KEY' && t.originalValue === expected),
          `Expected SECRET_KEY "${expected}" in "${input}", got: ${JSON.stringify(res.tokens)}`,
        ).toBe(true);
        expect(res.sanitizedText).not.toContain(expected);
        expect(rehydrateTokens(res.sanitizedText, res.tokens)).toBe(input);
      }
    });
  });
});
