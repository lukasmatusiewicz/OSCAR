export interface PiiCorpusDoc {
  id: string;
  name: string;
  text: string;
  mustNotLeak: readonly string[];
  expectZeroPerson?: boolean;
  expectZeroPhone?: boolean;
}

/**
 * 100% synthetic 10-document multilingual PII test corpus (DE / PL / EN).
 * All names, emails (@example.*), addresses, phone numbers, IBANs, VINs, plates,
 * policy/customer IDs, passwords, PINs, and API keys are fictitious placeholders.
 */
export const PII_CORPUS_10: readonly PiiCorpusDoc[] = [
  {
    id: 'doc-01-de-car-insurance',
    name: 'DE Car Insurance Policy',
    text: [
      'KFZ-Versicherungspolice',
      'Versicherungsnehmer: Lukas Beispiel',
      'Geburtsdatum: 14.05.1984',
      'Adresse: Beispielstraße 42, 10115 Berlin',
      'Telefon: +49 30 5550192',
      'E-Mail: lukas.beispiel@example.de',
      'Versicherungsnummer: VNR-88421903',
      'Kennzeichen: B-EX 4092',
      'FIN/VIN: WVWZZZ1JZ3W000001',
      'HSN/TSN: 0603/BGU',
      'Jahresbeitrag: 742,50 EUR',
    ].join('\n'),
    mustNotLeak: [
      'lukas.beispiel@example.de',
      '+49 30 5550192',
      'WVWZZZ1JZ3W000001',
      'VNR-88421903',
      '14.05.1984',
      'B-EX 4092',
    ],
  },
  {
    id: 'doc-02-pl-accounting-hr',
    name: 'PL Accounting / HR Email',
    text: [
      'Temat: Rozliczenie delegacji — z maila to wygląda na pilne',
      'Nadawca: Finance Department <finance@example.pl>',
      'Pracownik: Anna Przykładowa',
      'Data ur.: 03.11.1990',
      'Adres: ul. Kwiatowa 15/4, 00-100 Warszawa',
      'Nr rej.: WX 1234A',
      'Polisa: POL-55019283',
      'Telefon: +48 501 234 567',
      'Kwota do zwrotu: 1850 PLN',
    ].join('\n'),
    mustNotLeak: [
      'finance@example.pl',
      '+48 501 234 567',
      '03.11.1990',
      'POL-55019283',
    ],
  },
  {
    id: 'doc-03-en-saas-contract',
    name: 'EN SaaS / IT Contract',
    text: [
      'MASTER SUBSCRIPTION AGREEMENT',
      'Client: Northwind Example LLC',
      'Representative: Jordan Mercer',
      'Address: 742 Evergreen Terrace, Suite 400, Springfield, IL 62704',
      'Email: legal.ops@example.com',
      'Phone: +1 312 555 0147',
      'Contract ID: CTR-2026-00941',
      'Annual Fee: 12000 USD',
    ].join('\n'),
    mustNotLeak: [
      'legal.ops@example.com',
      '+1 312 555 0147',
      'CTR-2026-00941',
      'Jordan Mercer',
    ],
  },
  {
    id: 'doc-04-de-medical-certificate',
    name: 'DE Medical Certificate',
    text: [
      'Ärztliche Bescheinigung',
      'Patient: M. Müller',
      'Geburtsdatum: 22.08.1979',
      'Versichertennummer: A123456789',
      'Anschrift: Schloßstraße 19, 80331 München',
      'Diagnose: akute Bronchitis',
      'Kontakt: praxis@example.de',
    ].join('\n'),
    mustNotLeak: ['praxis@example.de', '22.08.1979', 'A123456789'],
  },
  {
    id: 'doc-05-pl-casual-lowercase',
    name: 'PL Casual Lowercase Chat',
    text: [
      'hej marek, wpadniesz jutro do biura na spotkanie?',
      'zostawiłem dokumenty u ani na biurku i potem idziemy na kawę.',
      'jak coś to napisz na marek.test@example.pl albo zadzwoń 500 600 700.',
    ].join('\n'),
    mustNotLeak: ['marek.test@example.pl', '500 600 700'],
  },
  {
    id: 'doc-06-de-rental-agreement',
    name: 'DE Rental Agreement',
    text: [
      'Mietvertrag Wohnraum',
      'Mieter: Sabine Musterfrau',
      'Geburtsdatum: 09.02.1988',
      'Wohnanschrift: Birkenweg 7, 20095 Hamburg',
      'Alternative: Sonnenallee 104, 12045 Berlin',
      'Telefon: +49 40 5550188',
      'IBAN: DE89370400440532013000',
      'Warmmiete: 1350 EUR',
    ].join('\n'),
    mustNotLeak: [
      'DE89370400440532013000',
      '+49 40 5550188',
      '09.02.1988',
      'Sabine Musterfrau',
    ],
  },
  {
    id: 'doc-07-en-incident-secrets',
    name: 'EN Incident Report (Secrets & PIN)',
    text: [
      'SECURITY INCIDENT REPORT',
      'Reported By: Taylor Vance',
      'Contact: t.vance@example.org',
      'Temporary password: FakePassword!2026',
      'Access PIN: 482910',
      'Exposed API key: sk-proj-fake0000111122223333444455',
      'Ticket ID: INC-774102',
    ].join('\n'),
    mustNotLeak: [
      't.vance@example.org',
      'FakePassword!2026',
      '482910',
      'sk-proj-fake0000111122223333444455',
      'Taylor Vance',
    ],
  },
  {
    id: 'doc-08-pl-medical-visit',
    name: 'PL Medical Visit Summary',
    text: [
      'Podsumowanie wizyty lekarskiej',
      'Pacjent: K. Nowak',
      'Data urodzenia: 17.04.1992',
      'PESEL: 44051401359',
      'Rozpoznanie: nadciśnienie tętnicze',
      'Zalecenia: kontrola ciśnienia oraz konsultacja za 4 tygodnie.',
      'Rejestracja: rejestracja@example.pl',
    ].join('\n'),
    mustNotLeak: ['44051401359', '17.04.1992', 'rejestracja@example.pl'],
  },
  {
    id: 'doc-09-trilingual-travel-expense',
    name: 'Trilingual Travel / Expense Note',
    text: [
      'Travel Expense Summary / Reisekostenabrechnung / Rozliczenie',
      'Traveler: Elena Lindqvist',
      'Route: Warsaw -> Berlin -> Chicago',
      'Hotel: 210 W Lake St, Apt 5B, Chicago, IL 60606',
      'Dates: 2026-09-12 to 2026-09-16',
      'Costs: 420 EUR, 890 PLN, 610 USD',
      'Email: elena.lindqvist@example.net',
    ].join('\n'),
    mustNotLeak: ['elena.lindqvist@example.net', 'Elena Lindqvist'],
  },
  {
    id: 'doc-10-non-pii-control',
    name: 'Pure Non-PII Control Document',
    text: [
      'System Architecture Checklist',
      'Quarterly maintenance includes rotating automated build caches, verifying dependency audit reports, and running unit tests across all workspaces.',
      'Target latency stays under two seconds for cached requests, and all static assets ship with strict content security headers.',
    ].join('\n'),
    mustNotLeak: [],
    expectZeroPerson: true,
    expectZeroPhone: true,
  },
];
