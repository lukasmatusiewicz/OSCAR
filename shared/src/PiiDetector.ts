import { findPhoneNumbersInText, type CountryCode } from 'libphonenumber-js';
import type { PIITokenMap, PIIType, RiskLevel, SanitizationResult } from './contracts.js';
import {
  FEMININE_GENITIVE_FIRST_NAMES,
  MASCULINE_GENITIVE_FIRST_NAMES,
  MOBILE_E_NAMES,
  normalizeAddressCasing,
  normalizePersonToNominative,
} from './LinguisticNormalizer.js';
import { TEMPORAL_STOP_WORDS } from './TemporalResolver.js';

export interface RawMatch {
  type: PIIType;
  value: string;
  startIndex: number;
  endIndex: number;
}

export const CATEGORY_PRIORITY: Record<PIIType, number> = {
  SECRET_KEY: 1,
  IBAN: 2,
  NATIONAL_ID: 3,
  HEALTH_DATA: 4,
  CUSTOMER_ID: 5,
  EMAIL: 6,
  PHONE: 7,
  AMOUNT_MONEY: 8,
  PERSON: 9,
  ADDRESS: 10,
};

/**
 * Authoritative Token Pattern covering all 10 GDPR categories
 */
export const TOKEN_PATTERN =
  /\[(?:SECRET_KEY|IBAN|EMAIL|PHONE|AMOUNT_MONEY|PERSON|ADDRESS|HEALTH_DATA|NATIONAL_ID|CUSTOMER_ID)_\d+\]/g;

export const INTERNATIONAL_CITIES = [
  'New York',
  'Kassel',
  'Berlin',
  'Paris',
  'Warsaw',
  'Warszawa',
  'Warszawie',
  'London',
  'Londynie',
  'Zurich',
  'Zürich',
  'Tokyo',
  'Tokio',
  'Vienna',
  'Wien',
  'Wiedniu',
  'Rome',
  'Roma',
  'Rzymie',
  'Madrid',
  'Madrycie',
  'Krakow',
  'Kraków',
  'Krakowie',
  'Wrocław',
  'Wrocławiu',
  'Munich',
  'München',
  'Monachium',
  'Hamburg',
  'Frankfurt',
  'Geneva',
  'Genewa',
  'Brussels',
  'Bruksela',
  'Brukseli',
  'Amsterdam',
  'Poznań',
  'Poznaniu',
  'Gdańsk',
  'Gdańsku',
];

const EXCLUDED_NAME_WORDS = new Set([
  ...TEMPORAL_STOP_WORDS,
  'new',
  'york',
  'kassel',
  'berlin',
  'paris',
  'warsaw',
  'warszawa',
  'warszawie',
  'london',
  'londynie',
  'zurich',
  'zürich',
  'tokyo',
  'tokio',
  'vienna',
  'wien',
  'wiedniu',
  'rome',
  'roma',
  'rzymie',
  'madrid',
  'madrycie',
  'krakow',
  'kraków',
  'krakowie',
  'wrocław',
  'wrocławiu',
  'munich',
  'münchen',
  'monachium',
  'hamburg',
  'frankfurt',
  'geneva',
  'genewa',
  'brussels',
  'bruksela',
  'brukseli',
  'amsterdam',
  'poznań',
  'poznaniu',
  'gdańsk',
  'gdańsku',
  'street',
  'st',
  'road',
  'rd',
  'avenue',
  'ave',
  'boulevard',
  'blvd',
  'drive',
  'dr',
  'ulica',
  'aleja',
  'plac',
  'rue',
  'chemin',
  'straße',
  'strasse',
  'weg',
  'platz',
  'gasse',
  'herrn',
  'herr',
  'frau',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
  'the',
  'this',
  'that',
  'these',
  'those',
  'our',
  'your',
  'their',
  'his',
  'her',
  'its',
  'prime',
  'residence',
  'office',
  'store',
  'branch',
  'hotel',
  'building',
  'department',
  'dept',
  'division',
  'ministry',
  'unit',
  'agency',
  'committee',
  'board',
  'bureau',
  'council',
  'commission',
  'authority',
  'administration',
  'section',
  'directorate',
  'secretariat',
  'faculty',
  'institute',
  'foundation',
  'association',
  'chamber',
  'tribunal',
  'court',
  'parliament',
  'senate',
  'academy',
  'university',
  'college',
  'school',
  'center',
  'centre',
  'headquarters',
  'hq',
  'abteilung',
  'bereich',
  'ministerium',
  'amt',
  'behörde',
  'stelle',
  'referat',
  'dezernat',
  'ausschuss',
  'vorstand',
  'rat',
  'kommission',
  'verwaltung',
  'direktion',
  'institut',
  'stiftung',
  'verein',
  'verband',
  'kammer',
  'gericht',
  'fakultät',
  'akademie',
  'universität',
  'schule',
  'zentrum',
  'zentrale',
  'dział',
  'departament',
  'wydział',
  'ministerstwo',
  'urząd',
  'biuro',
  'jednostka',
  'agencja',
  'komisja',
  'komitet',
  'rada',
  'zarząd',
  'dyrekcja',
  'sekcja',
  'oddział',
  'instytut',
  'fundacja',
  'stowarzyszenie',
  'izba',
  'sąd',
  'akademia',
  'uniwersytet',
  'szkoła',
  'centrum',
  'centrala',
  // Legal-entity / corporate designators
  'corp',
  'corporation',
  'inc',
  'incorporated',
  'ltd',
  'limited',
  'llc',
  'llp',
  'lp',
  'plc',
  'gmbh',
  'ag',
  'kg',
  'ohg',
  'ug',
  'mbh',
  'sarl',
  'sas',
  'srl',
  'bv',
  'nv',
  'oy',
  'ab',
  'aps',
  'pty',
  'kgaa',
  'deliver',
  'visit',
  'package',
  'schedule',
  'call',
  'meet',
  'meeting',
  'contact',
  'send',
  'review',
  'create',
  'update',
  'delete',
  'check',
  'follow',
  'customer',
  'client',
  'contract',
  'account',
  'member',
  'subscriber',
  'order',
  'invoice',
  'case',
  'policy',
  'reference',
  'sygnatura',
  'akt',
  'umowy',
  'umowa',
  'klienta',
  'klient',
  'sprawy',
  'sprawa',
  'zamówienia',
  'faktury',
  'rachunku',
  'kundennummer',
  'vertragsnummer',
  'policennummer',
  'versicherungsscheinnummer',
  'aktenzeichen',
  'vorgangsnummer',
  'geschäftszeichen',
  'mitgliedsnummer',
  'auftragsnummer',
  'rechnungsnummer',
  'kontonummer',
  'bestellnummer',
  'fallnummer',
  'mandantennummer',
  'referenznummer',
  'diagnose',
  'diagnoza',
  'rozpoznanie',
  'recepta',
  'rezept',
  'befund',
  'überweisung',
  'skierowanie',
  'medikament',
  'medication',
  'diagnosis',
  'prescription',
  'referral',
  'patient',
  'pacjent',
  'doctor',
  'arzt',
  'klinik',
  'hospital',
  'szpital',
  'szpitala',
  'szpitalu',
  'szpitalem',
  'szpitale',
  'szpitali',
  'krankenhaus',
  'krankenkasse',
  'versicherung',
  'room',
  'sala',
  'pokój',
  'zimmer',
  'gate',
  'autobahn',
  'din',
  'cancer',
  'zodiac',
  'sign',
  'depression',
  'depresja',
  'diabetes',
  'cukrzyca',
  'hypertension',
  'nadciśnienie',
  'operation',
  'operacja',
  'surgery',
  'therapie',
  'terapia',
  'spotkanie',
  'rozmowa',
  'zadanie',
  'notatka',
  'telefon',
  'kontakt',
  'grippe',
  'nach',
  'przekaż',
  'numer',
  'nummer',
  'number',
  'la',
  'le',
  'les',
  'du',
  'des',
  'un',
  'une',
  'facture',
  // Pronouns and reflexive / non-name prepositional idioms
  'sobą',
  'mną',
  'tobą',
  'nim',
  'nią',
  'nami',
  'wami',
  'nimi',
  'siebie',
  'razu',
  'czasu',
  'powodu',
  'tego',
  'tamtego',
  'każdym',
  'wszystkim',
  'mir',
  'dir',
  'ihm',
  'ihr',
  'uns',
  'euch',
  'ihnen',
  'sich',
  'moi',
  'toi',
  'lui',
  'elle',
  'nous',
  'vous',
  'eux',
  'soi',
  'me',
  'you',
  'him',
  'us',
  'them',
  'to',
  'ze',
  'na',
  'po',
  'do',
  'od',
  'za',
  'pod',
  'nad',
  'przy',
  'bez',
  'oraz',
  'lub',
  'czy',
  'ale',
  'że',
  'jak',
  'nie',
  'tak',
  'ten',
  'ta',
  'te',
  'tej',
  'tym',
  'mail',
  'maila',
  'mailem',
  'mailu',
  'email',
  'emaila',
  'emailem',
  'wiadomość',
  'wiadomości',
  'link',
  'linka',
  'plik',
  'pliku',
  'raport',
  'raportu',
  'in',
  'on',
  'at',
  'by',
  'of',
  'or',
  'is',
  'it',
  'as',
  'an',
  'be',
  'if',
  'so',
  'no',
  'zu',
  'um',
  'ab',
  'aus',
  'bei',
  'vor',
  'mit',
  'von',
  'und',
  'oder',
  'aber',
  'das',
  'der',
  'die',
  'den',
  'dem',
  'ein',
  'eine',
  'myself',
  'yourself',
  // Common food, drink, and object items
  'mlekiem',
  'mleko',
  'cukrem',
  'cukier',
  'chlebem',
  'chleb',
  'masłem',
  'masło',
  'herbatą',
  'herbata',
  'kawą',
  'kawa',
  'cytryną',
  'cytryna',
  'wodą',
  'woda',
  'serem',
  'ser',
  'lodem',
  'lód',
  'solą',
  'sól',
  'pieprzem',
  'pieprz',
  'miodem',
  'miód',
  'obiadem',
  'obiad',
  'kolacją',
  'kolacja',
  'śniadaniem',
  'śniadanie',
  'piwem',
  'piwo',
  'winem',
  'wino',
  'sokiem',
  'sok',
  'ciastem',
  'ciasto',
  'deserem',
  'deser',
  'autem',
  'auto',
  'samochodem',
  'samochód',
  'pociągiem',
  'pociąg',
  'rowerem',
  'rower',
  'taksówką',
  'taksówka',
  'samolotem',
  'samolot',
  'autobusem',
  'autobus',
  'kartą',
  'karta',
  'gotówką',
  'gotówka',
  'pieniędzmi',
  'pieniądze',
  'dokumentem',
  'dokument',
  'umową',
  'umowa',
  'prezentem',
  'prezent',
  'uśmiechem',
  'uśmiech',
  'sprawą',
  'sprawa',
  'firmą',
  'firma',
  'zespołem',
  'zespół',
  'grupą',
  'grupa',
  'pracą',
  'praca',
  'szkołą',
  'szkoła',
  'pomocą',
  'pomoc',
  'chęcią',
  'chęć',
  'uwagą',
  'uwaga',
  'okazją',
  'okazja',
  'chwilą',
  'chwila',
  'plastikiem',
  'plastik',
  'drewnem',
  'drewno',
  'metalem',
  'metal',
  'papierem',
  'papier',
  'milk',
  'sugar',
  'bread',
  'butter',
  'tea',
  'coffee',
  'lemon',
  'water',
  'cheese',
  'ice',
  'beer',
  'wine',
  'car',
  'train',
  'bus',
  'card',
  'cash',
  'money',
  'milch',
  'zucker',
  'brot',
  'tee',
  'kaffee',
  'zitrone',
  'wasser',
  'käse',
  'eis',
  'bier',
  'wein',
  'zug',
  'karte',
  'geld',
  'lait',
  'sucre',
  'pain',
  'beurre',
  'thé',
  'café',
  'citron',
  'eau',
  'fromage',
  'glace',
  'bière',
  'vin',
  'voiture',
  'argent',
]);

export const KNOWN_SINGLE_NAMES = new Set([
  'frank',
  'john',
  'hans',
  'anna',
  'mark',
  'james',
  'robert',
  'michael',
  'william',
  'david',
  'richard',
  'joseph',
  'thomas',
  'charles',
  'christopher',
  'daniel',
  'matthew',
  'anthony',
  'donald',
  'paul',
  'george',
  'steven',
  'edward',
  'brian',
  'ronald',
  'kevin',
  'jason',
  'jeffrey',
  'mary',
  'patricia',
  'jennifer',
  'linda',
  'elizabeth',
  'barbara',
  'susan',
  'jessica',
  'sarah',
  'karen',
  'nancy',
  'lisa',
  'betty',
  'margaret',
  'sandra',
  'ashley',
  'kimberly',
  'emily',
  'donna',
  'michelle',
  'carol',
  'amanda',
  'melissa',
  'deborah',
  'stephanie',
  'rebecca',
  'sharon',
  'laura',
  'cynthia',
  'kathleen',
  'amy',
  'angela',
  'shirley',
  'emma',
  'olivia',
  'ava',
  'isabella',
  'sophia',
  'charlotte',
  'mia',
  'amelia',
  'harper',
  'evelyn',
  'abigail',
  'alex',
  'peter',
  'simon',
  'lucas',
  'jack',
  'sam',
  'ben',
  'tom',
  'tim',
  'dan',
  'max',
  'leo',
  'felix',
  'markus',
  'marcus',
  'klaus',
  'stefan',
  'jürgen',
  'wolfgang',
  'dieter',
  'helmut',
  'werner',
  'gerhard',
  'manfred',
  'heinz',
  'kurt',
  'ulrich',
  'monika',
  'ursula',
  'renate',
  'helga',
  'gisela',
  'ingrid',
  'birgit',
  'sabine',
  'petra',
  'andreas',
  'jean',
  'pierre',
  'michel',
  'alain',
  'philippe',
  'bernard',
  'christian',
  'claude',
  'françois',
  'luc',
  'marc',
  'marie',
  'monique',
  'catherine',
  'françoise',
  'isabelle',
  'sylvie',
  'martine',
  'claire',
  'sophie',
  'jan',
  'piotr',
  'paweł',
  'michał',
  'adam',
  'tomasz',
  'krzysztof',
  'marcin',
  'grzegorz',
  'wojciech',
  'marek',
  'łukasz',
  'mateusz',
  'jakub',
  'bartek',
  'tomek',
  'wojtek',
  'jacek',
  'kamil',
  'filip',
  'szymon',
  'aleksander',
  'kacper',
  'radek',
  'rysiek',
  'stasiek',
  'krzysiek',
  'maciek',
  'franek',
  'beata',
  'ewa',
  'marta',
  'katarzyna',
  'agnieszka',
  'magda',
  'magdalena',
  'joanna',
  'natalia',
  'karolina',
  'zofia',
  'dorota',
  'alicja',
  'paulina',
  'justyna',
  'izabela',
  'julia',
  'weronika',
  'patrycja',
  'dominika',
  'kinga',
  'sylwia',
  'kamila',
  'ola',
  'kasia',
  'basia',
  'gosia',
  'ania',
  'asia',
  'zuzanna',
  'maja',
  'oliwia',
  'lena',
  'wiktoria',
  'gabriela',
  'antonina',
  'pola',
  'klaudia',
  'iga',
  'helena',
  'aleksandra',
]);

const MEDICAL_SPECIALTY_ROOTS =
  'kardi|cardi|onk|onc|neur|dermat|endokryn|endokrin|endocrin|ginek|gynäk|gynec|ur|hemat|hämat|haemat|pulmon|pulm|pneum|reumat|rheumat|nefr|nephr|gastroenter|gastr|hepat|oftalm|ophthalm|otolaryng|laryng|alerg|allerg|diabet|geront|neonat|andr|prokt|proct|fleb|phleb|anestezj|anästhesi|anesthesi|radi|pat|path|histopat|histopath|immun|wirus|vir|bakteri|bacteri|mikrobi|microbi|toksyk|toxik|toxic|seksu|sex|epidemi|farmak|pharmak|pharmac|embri|embry|angi|audi|traumat|balne|wener|vener|trych|trich|transplant|stomat|periodont|parodont|sen|somn|psych|alg';

const MEDICAL_SPECIALTY_CORE = `(?:(?:${MEDICAL_SPECIALTY_ROOTS})olo(?:g\\p{L}*|dz\\p{L}*)|(?:ped|pädi|paedi|psych|ger|bar|pod|fon|phon|phys|fysj)iatr\\p{L}*|(?:neuro|kardio|cardio|orto|ortho|onk|onc|plastyczn|plastic|naczyniow|vascular|dziecięc|pediatric|paediatric|szczękow|maxillofacial|viszeral|gefäß|unfall|kinder|herz|thorax)?chirur(?:g\\p{L}*|dz\\p{L}*)|surgeon\\p{L}*|surger(?:y|ies)|surgical\\p{L}*|(?:fizjo|physio|psycho|ergo|radio|chemo|chemio|immuno|hormono|kinezy|hipo|neuro|strahlen)?(?:therap(?:eut|ist|y|ie|ies)|terap(?:eu(?:t\\p{L}*|ci\\p{L}*)|(?:i[aąęię]|ii|yj)\\p{L}*))|ortoped\\p{L}*|orthop(?:ae|ä|e)d\\p{L}*|ortodon(?:t\\p{L}*|ci\\p{L}*)|orthodont\\p{L}*|kieferorthopäd\\p{L}*|okuli(?:st\\p{L}*|ści\\p{L}*)|augenärzt\\p{L}*|augenarzt\\p{L}*|optometr\\p{L}*|denty(?:st\\p{L}*|ści\\p{L}*)|zahnärzt\\p{L}*|zahnarzt\\p{L}*|dentist\\p{L}*|(?:haus|kinder|frauen|haut|hno-?|fach|chef|ober|not|zahn|augen)ärzt\\p{L}*|(?:haus|kinder|frauen|haut|hno-?|fach|chef|ober|not|zahn|augen)arzt\\p{L}*|lekarz\\p{L}*|lekar(?:k\\p{L}*|ce)|lekarsk\\p{L}*|interni(?:st\\p{L}*|ści\\p{L}*)|physician\\p{L}*|allergist\\p{L}*|anästhesist\\p{L}*|anesthetist\\p{L}*|anaesthetist\\p{L}*|położn\\p{L}*|hebamme\\p{L}*|midwi(?:fe|ves)|pielęgniar\\p{L}*|krankenschwester\\p{L}*|krankenpfleg\\p{L}*|neuropat\\p{L}*|neuropath\\p{L}*|kardiopat\\p{L}*|cardiopath\\p{L}*|kardiomiopat\\p{L}*|cardiomyopath\\p{L}*|retinopat\\p{L}*|retinopath\\p{L}*|nefropat\\p{L}*|nephropath\\p{L}*|osteopat\\p{L}*|osteopath\\p{L}*|homeopat\\p{L}*|homeopath\\p{L}*|miopat\\p{L}*|myopath\\p{L}*|patomorfolo(?:g\\p{L}*|dz\\p{L}*))`;

const MEDICAL_SPECIALTY_REGEX = new RegExp(`^${MEDICAL_SPECIALTY_CORE}$`, 'iu');

/**
 * Validates whether a single captured word after a preposition qualifies as a legitimate person name.
 * Prevents non-name common nouns (e.g. "mlekiem", "chlebem", "sobą") from being masked as PERSON.
 */
export function isValidSingleName(word: string): boolean {
  const lower = word.toLowerCase().trim();
  if (lower.length < 2) return false;
  if (EXCLUDED_NAME_WORDS.has(lower)) return false;
  if (TEMPORAL_STOP_WORDS.has(lower)) return false;
  if (MEDICAL_SPECIALTY_REGEX.test(lower)) return false;
  if (INTERNATIONAL_CITIES.some((c) => c.toLowerCase() === lower)) return false;

  // 1. In known name inflection dictionaries (keys or values)
  if (
    lower in MOBILE_E_NAMES ||
    lower in MASCULINE_GENITIVE_FIRST_NAMES ||
    lower in FEMININE_GENITIVE_FIRST_NAMES
  ) {
    return true;
  }

  // 2. Ends in standard Slavic/Germanic name inflection suffixes (like -kiem, -iem, -em, -ą)
  if (
    (/(?:kiem|iem|em)$/iu.test(lower) && lower.length >= 4) ||
    (lower.endsWith('ą') && lower.length >= 3)
  ) {
    return true;
  }

  // 3. Matches known single names
  if (KNOWN_SINGLE_NAMES.has(lower)) {
    return true;
  }

  return false;
}

const NAME_PARTICLES = new Set([
  'de',
  'la',
  'le',
  'du',
  'des',
  'da',
  'das',
  'do',
  'dos',
  'di',
  'del',
  'della',
  'los',
  'las',
  'van',
  'von',
  'der',
  'den',
  'ten',
  'ter',
  'zu',
  'zum',
  'zur',
]);

function filterNonParticleWords(candidateWords: string[]): string[] {
  return candidateWords
    .filter((rawWord, idx) => !(idx < candidateWords.length - 1 && /^(?:st|ste)\.$/i.test(rawWord)))
    .map((w) => w.toLowerCase().replace(/[.,]/g, ''))
    .filter((w) => !NAME_PARTICLES.has(w));
}

/**
 * Folds any Unicode decimal digit (\p{Nd}) to ASCII '0'-'9'.
 */
function foldUnicodeDigit(ch: string): string {
  const cp = ch.codePointAt(0);
  if (cp === undefined || (cp >= 0x30 && cp <= 0x39)) return ch;
  if (!/\p{Nd}/u.test(ch)) return ch;
  let offset = 0;
  while (offset < 9 && /\p{Nd}/u.test(String.fromCodePoint(cp - offset - 1))) {
    offset++;
  }
  return String(offset);
}

/**
 * Normalizes text for deterministic matching:
 * - Strips zero-width / format characters (\p{Cf}, e.g., \u200B)
 * - Applies NFKC normalization (e.g., fullwidth digits, NBSP -> space)
 * - Folds remaining Unicode decimal digits (\p{Nd}) to ASCII '0'-'9'
 * Maintains exact character offset maps back to the original NFC string.
 */
export function normalizeForMatching(text: string): {
  normalized: string;
  mapStart: number[];
  mapEnd: number[];
} {
  const normChars: string[] = [];
  const mapStart: number[] = [];
  const mapEnd: number[] = [];

  for (let i = 0; i < text.length;) {
    const cp = text.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    const charLen = ch.length;

    if (!/^\p{Cf}$/u.test(ch)) {
      const nfkc = ch.normalize('NFKC');
      for (const sub of nfkc) {
        const folded = foldUnicodeDigit(sub);
        for (let k = 0; k < folded.length; k++) {
          normChars.push(folded[k]);
          mapStart.push(i);
          mapEnd.push(i + charLen);
        }
      }
    }

    i += charLen;
  }

  return {
    normalized: normChars.join(''),
    mapStart,
    mapEnd,
  };
}

/**
 * Validates IBAN using ISO 13616 MOD-97 checksum after stripping spaces/hyphens.
 */
export function isValidIban(iban: string): boolean {
  const clean = iban.replace(/[\s-]+/g, '').toUpperCase();
  if (clean.length < 15 || clean.length > 34) return false;
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(clean)) return false;

  const rearranged = clean.slice(4) + clean.slice(0, 4);
  let remainder = 0;
  for (let i = 0; i < rearranged.length; i++) {
    const code = rearranged.charCodeAt(i);
    if (code >= 48 && code <= 57) {
      remainder = (remainder * 10 + (code - 48)) % 97;
    } else if (code >= 65 && code <= 90) {
      remainder = (remainder * 100 + (code - 55)) % 97;
    } else {
      return false;
    }
  }
  return remainder === 1;
}

/**
 * Validates Polish PESEL checksum using statutory weights [1, 3, 7, 9, 1, 3, 7, 9, 1, 3].
 * Supports optional spaces between digit groups.
 */
export function isValidPesel(pesel: string): boolean {
  const clean = pesel.replace(/\s+/g, '');
  if (!/^\d{11}$/.test(clean)) return false;
  const weights = [1, 3, 7, 9, 1, 3, 7, 9, 1, 3];
  const digits = clean.split('').map(Number);
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    sum += weights[i] * digits[i];
  }
  const control = (10 - (sum % 10)) % 10;
  return control === digits[10];
}

/**
 * Validates German Steuer-ID / Steueridentifikationsnummer.
 */
export function isGermanSteuerId(val: string, text: string, index: number): boolean {
  if (index > 0 && text[index - 1] === '+') return false;
  if (/^\d{2}\s\d{3}\s\d{3}\s\d{3}$/.test(val)) return true;

  const clean = val.replace(/\s+/g, '');
  if (!/^\d{11}$/.test(clean)) return false;

  const windowStart = Math.max(0, index - 30);
  const windowEnd = Math.min(text.length, index + val.length + 30);
  const context = text.substring(windowStart, windowEnd).toLowerCase();
  const taxTrigger =
    /\b(?:steuer[- ]?id|steueridentifikationsnummer|idnr|steuernummer|finanzamt|tax\s+id|tin)\b/i;
  if (taxTrigger.test(context)) return true;

  // Structural check: in first 10 digits, exactly one digit appears 2 or 3 times, others unique
  if (clean[0] !== '0') {
    const first10 = clean.slice(0, 10);
    const counts: Record<string, number> = {};
    for (const ch of first10) {
      counts[ch] = (counts[ch] || 0) + 1;
    }
    const repeated = Object.values(counts).filter((c) => c > 1);
    if (repeated.length === 1 && (repeated[0] === 2 || repeated[0] === 3)) {
      return true;
    }
  }

  return false;
}

/**
 * Validates US Social Security Number (SSN).
 */
export function isValidSsn(ssn: string): boolean {
  const match = ssn.match(/^(\d{3})-(\d{2})-(\d{4})$/);
  if (!match) return false;
  const area = parseInt(match[1], 10);
  const group = parseInt(match[2], 10);
  const serial = parseInt(match[3], 10);
  if (area === 0 || area === 666 || area >= 900) return false;
  if (group === 0) return false;
  if (serial === 0) return false;
  return true;
}

function titleCasePersonToken(value: string): string {
  return value
    .split(' ')
    .map((word, index) => {
      if (index > 0 && NAME_PARTICLES.has(word.toLowerCase()) && word === word.toLowerCase()) {
        return word;
      }
      return word
        .split('-')
        .map((part) => (part.length > 0 ? part.charAt(0).toUpperCase() + part.slice(1) : part))
        .join('-');
    })
    .join(' ');
}

/**
 * Recursively re-hydrates tokens in a parsed JSON structure using atomic single-pass regex replacement.
 * Applies Unicode NFKC normalization on token keys before lookup while preserving non-token text intact.
 * Accepts either an ephemeral Map<string, string> or an array of PIITokenMap records (e.g. from SanitizationResult.tokens).
 *
 * @param target Data structure returned from AI inference or string
 * @param tokenMapOrTokens Map linking token string (e.g. "[PERSON_1]") to cleartext original value OR array of PIITokenMap records
 */
function rehydrateValue<T>(target: T, tokenMap: Map<string, string>, preserveExact: boolean): T {
  // Base case 1: String primitive — atomic single-pass substitution
  if (typeof target === 'string') {
    const pattern = new RegExp(TOKEN_PATTERN.source, TOKEN_PATTERN.flags);
    return target.replace(pattern, (match) => {
      const cleartext = tokenMap.get(match.normalize('NFKC'));
      if (cleartext === undefined) {
        return match;
      }
      if (preserveExact) {
        return cleartext;
      }
      if (match.startsWith('[PERSON_')) {
        return titleCasePersonToken(cleartext);
      }
      if (match.startsWith('[ADDRESS_')) {
        return normalizeAddressCasing(cleartext);
      }
      return cleartext;
    }) as unknown as T;
  }

  // Base case 2: Array elements — recursive mapping
  if (Array.isArray(target)) {
    return target.map((item) => rehydrateValue(item, tokenMap, preserveExact)) as unknown as T;
  }

  // Base case 3: Nested object structures — recursive property walk
  if (target !== null && typeof target === 'object') {
    if (target instanceof Date) {
      return target;
    }
    const clone: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(target)) {
      const rehydratedValue = rehydrateValue(value, tokenMap, preserveExact);
      if (key === 'contactPerson' && typeof rehydratedValue === 'string') {
        clone[key] = normalizePersonToNominative(rehydratedValue);
      } else {
        clone[key] = rehydratedValue;
      }
    }
    return clone as unknown as T;
  }

  // Base case 4: Non-string primitives (numbers, booleans, null, undefined)
  return target;
}

export function rehydrateTokens<T>(
  target: T,
  tokenMapOrTokens: Map<string, string> | PIITokenMap[],
): T {
  const rawEntries: Array<[string, string]> = Array.isArray(tokenMapOrTokens)
    ? tokenMapOrTokens.map((t) => [t.token.normalize('NFKC'), t.originalValue])
    : Array.from(tokenMapOrTokens.entries()).map(([k, v]) => [k.normalize('NFKC'), v]);
  const tokenMap = new Map<string, string>(rawEntries);
  const preserveExact = typeof target === 'string';
  return rehydrateValue(target, tokenMap, preserveExact);
}

/**
 * Priority-weighted overlap resolution:
 * Sorts matches primarily by priority ascending (1: SECRET_KEY before 9: ADDRESS),
 * secondarily by startIndex ascending, tertiarily by span length descending.
 * Iterates through candidates and greedily accepts candidate spans that do not
 * intersect any already-accepted span.
 */
export function resolveOverlaps(matches: RawMatch[]): RawMatch[] {
  if (matches.length <= 1) return matches;

  const candidates = [...matches].sort((a, b) => {
    const prioDiff = CATEGORY_PRIORITY[a.type] - CATEGORY_PRIORITY[b.type];
    if (prioDiff !== 0) return prioDiff;
    if (a.startIndex !== b.startIndex) return a.startIndex - b.startIndex;
    return b.endIndex - b.startIndex - (a.endIndex - a.startIndex);
  });

  const accepted: RawMatch[] = [];

  for (const candidate of candidates) {
    const hasOverlap = accepted.some(
      (acc) => candidate.startIndex < acc.endIndex && candidate.endIndex > acc.startIndex,
    );

    if (!hasOverlap) {
      accepted.push(candidate);
    }
  }

  return accepted.sort((a, b) => a.startIndex - b.startIndex);
}

/**
 * Calculates privacy risk level based on token count and category sensitivity.
 * Inclusion of SECRET_KEY, IBAN, NATIONAL_ID, or HEALTH_DATA immediately escalates risk to HIGH.
 */
export function calculateRisk(count: number, types: PIIType[]): RiskLevel {
  if (count === 0) return 'NONE';
  if (
    types.includes('SECRET_KEY') ||
    types.includes('IBAN') ||
    types.includes('NATIONAL_ID') ||
    types.includes('HEALTH_DATA') ||
    count >= 3
  ) {
    return 'HIGH';
  }
  if (
    count === 2 ||
    types.includes('CUSTOMER_ID') ||
    types.includes('AMOUNT_MONEY') ||
    types.includes('ADDRESS')
  ) {
    return 'MEDIUM';
  }
  return 'LOW';
}

const NON_PHARMA_DOSAGE_WORDS = new Set([
  // English food, drink, household, container, preposition, verb
  'sugar',
  'salt',
  'caffeine',
  'protein',
  'water',
  'milk',
  'coffee',
  'tea',
  'juice',
  'oil',
  'butter',
  'cream',
  'flour',
  'honey',
  'vinegar',
  'wine',
  'beer',
  'alcohol',
  'ethanol',
  'soda',
  'cola',
  'lemonade',
  'broth',
  'soup',
  'sauce',
  'yogurt',
  'kefir',
  'syrup',
  'sodium',
  'potassium',
  'fiber',
  'fat',
  'carbs',
  'carbohydrates',
  'calories',
  'glucose',
  'fructose',
  'sucrose',
  'lactose',
  'dose',
  'dosage',
  'serving',
  'cup',
  'bottle',
  'glass',
  'jar',
  'can',
  'pack',
  'packet',
  'bag',
  'box',
  'drop',
  'drops',
  'spoon',
  'teaspoon',
  'tablespoon',
  'add',
  'pour',
  'drink',
  'take',
  'give',
  'use',
  'contains',
  'about',
  'around',
  'over',
  'under',
  'approx',
  'only',
  'just',
  'max',
  'min',
  'per',
  'with',
  'without',
  'from',
  'into',
  'onto',
  'for',
  'and',
  'the',
  'this',
  'that',
  'some',
  'more',
  'less',
  'each',
  'every',
  'paint',
  'ink',
  'fuel',
  'gasoline',
  'petrol',
  'diesel',
  'coolant',
  'bleach',
  'detergent',
  'soap',
  'shampoo',
  'conditioner',
  'lotion',
  'perfume',
  'cologne',
  'glue',
  'resin',
  'epoxy',
  'acid',
  'solvent',
  'sample',
  'solution',
  'volume',
  'capacity',
  'liquid',
  'fluid',
  'weight',
  'mass',
  'amount',
  'total',
  'daily',
  'limit',
  'exceeds',
  'espresso',
  'latte',
  'cappuccino',
  'smoothie',
  'cocktail',
  'whiskey',
  'vodka',
  'rum',
  'gin',
  'tequila',
  'brandy',
  'champagne',
  'cider',
  // Polish food, drink, household, container, preposition, verb
  'cukier',
  'cukru',
  'sól',
  'soli',
  'kofeina',
  'kofeiny',
  'kofeinę',
  'białko',
  'białka',
  'woda',
  'wody',
  'wodę',
  'mleko',
  'mleka',
  'kawa',
  'kawy',
  'kawę',
  'herbata',
  'herbaty',
  'herbatę',
  'sok',
  'soku',
  'olej',
  'oleju',
  'oliwa',
  'oliwy',
  'masło',
  'masła',
  'śmietana',
  'śmietany',
  'mąka',
  'mąki',
  'miód',
  'miodu',
  'ocet',
  'octu',
  'wino',
  'wina',
  'piwo',
  'piwa',
  'alkohol',
  'alkoholu',
  'syrop',
  'syropu',
  'sód',
  'sodu',
  'błonnik',
  'tłuszcz',
  'tłuszczu',
  'węglowodany',
  'kalorie',
  'butelka',
  'butelki',
  'szklanka',
  'szklanki',
  'kubek',
  'kubka',
  'łyżka',
  'łyżki',
  'łyżeczka',
  'łyżeczki',
  'porcja',
  'porcji',
  'dawka',
  'dawki',
  'około',
  'ponad',
  'maksymalnie',
  'zawiera',
  'dodać',
  'wypić',
  'wlać',
  'brać',
  'wziąć',
  'podać',
  'bez',
  'dla',
  'farba',
  'farby',
  'tusz',
  'tuszu',
  'paliwo',
  'paliwa',
  'benzyna',
  'benzyny',
  'wybielacz',
  'mydło',
  'mydła',
  'szampon',
  'szamponu',
  'klej',
  'kleju',
  'żywica',
  'kwas',
  'rozpuszczalnik',
  'próbka',
  'roztwór',
  'pojemność',
  'objętość',
  'płyn',
  'płynu',
  'ilość',
  // German food, drink, household, container, preposition, verb
  'zucker',
  'salz',
  'koffein',
  'eiweiß',
  'eiweiss',
  'wasser',
  'milch',
  'kaffee',
  'tee',
  'saft',
  'sahne',
  'mehl',
  'honig',
  'essig',
  'wein',
  'bier',
  'sirup',
  'natrium',
  'ballaststoffe',
  'fett',
  'kohlenhydrate',
  'kalorien',
  'flasche',
  'glas',
  'tasse',
  'löffel',
  'teelöffel',
  'esslöffel',
  'etwa',
  'über',
  'unter',
  'nur',
  'mit',
  'von',
  'pro',
  'ohne',
  'trinken',
  'nehmen',
  'geben',
  'hinzufügen',
  'enthält',
  'farbe',
  'tinte',
  'kraftstoff',
  'benzin',
  'bleichmittel',
  'waschmittel',
  'seife',
  'kleber',
  'harz',
  'säure',
  'lösungsmittel',
  'probe',
  'lösung',
  'volumen',
  'inhalt',
  'flüssigkeit',
  'menge',
]);

function isValidCalendarDate(dateStr: string): boolean {
  let year: number;
  let month: number;
  let day: number;
  const isoMatch = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    year = parseInt(isoMatch[1], 10);
    month = parseInt(isoMatch[2], 10);
    day = parseInt(isoMatch[3], 10);
  } else {
    const dmyMatch = dateStr.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/);
    if (!dmyMatch) return false;
    day = parseInt(dmyMatch[1], 10);
    month = parseInt(dmyMatch[2], 10);
    year = parseInt(dmyMatch[3], 10);
  }
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1) return false;
  const isLeapYear = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysInMonth = [31, isLeapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= daysInMonth[month - 1];
}

function isExcludedCustomerIdCandidate(
  candidate: string,
  normalizedText: string,
  valStart: number,
  valEnd: number,
): boolean {
  if (candidate.length < 3 || !/\d/.test(candidate)) return true;
  // Reject ISO dates YYYY-MM-DD
  if (/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/.test(candidate)) return true;
  // Reject clock times HH:MM or HH:MM:SS
  if (/^(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(candidate)) return true;

  // Reject currency values (preceded by currency symbol or followed by currency/multiplier)
  const beforeSlice = normalizedText.slice(Math.max(0, valStart - 4), valStart);
  if (/(?:[$€£¥]|zł)\s*$/iu.test(beforeSlice)) return true;

  const afterSlice = normalizedText.slice(valEnd, Math.min(normalizedText.length, valEnd + 16));
  if (
    /^\s*(?:[$€£¥%]|(?:PLN|EUR|USD|GBP|CHF|złotych|zł|euro|k|tys\.?|mln|mld)(?!\p{L}))/iu.test(
      afterSlice,
    )
  ) {
    return true;
  }

  return false;
}

/**
 * Match collection across Tier 1 (deterministic & checksums), Tier 2 (linguistic/regex NER),
 * and Tier 3 (contextual matchers).
 */
export function collectDeterministicMatches(text: string): RawMatch[] {
  const matches: RawMatch[] = [];
  const { normalized, mapStart, mapEnd } = normalizeForMatching(text);
  const U_LEFT = '(?<![\\p{L}\\p{N}])';
  const U_RIGHT = '(?![\\p{L}\\p{N}])';

  const toOrigSpan = (
    mStart: number,
    mEnd: number,
  ): { startIndex: number; endIndex: number; value: string } | null => {
    if (mEnd <= mStart || mStart < 0 || mEnd > normalized.length) return null;
    const startIndex = mapStart[mStart];
    const endIndex = mapEnd[mEnd - 1];
    return {
      startIndex,
      endIndex,
      value: text.slice(startIndex, endIndex),
    };
  };

  const pushMappedMatch = (type: PIIType, mStart: number, mEnd: number): void => {
    const span = toOrigSpan(mStart, mEnd);
    if (span) {
      matches.push({ type, ...span });
    }
  };

  // 1. SECRET_KEY (Priority 1)
  const secretKeyRegex =
    /(?<![\p{L}\p{N}])(?:bearer[ \t]+[a-z0-9_.-]{20,}|ghp_[a-z0-9]{20,}|ai[a-z0-9_-]{30,}|sk-[a-z0-9_-]{12,}|(?:AKIA|ASIA)[A-Z0-9]{16,}|xox[baprs]-[a-z0-9-]{10,}|eyJ[a-z0-9_-]+\.eyJ[a-z0-9_-]+\.[a-z0-9_-]+)(?![\p{L}\p{N}])/giu;
  for (const m of normalized.matchAll(secretKeyRegex)) {
    if (m.index !== undefined) {
      pushMappedMatch('SECRET_KEY', m.index, m.index + m[0].length);
    }
  }

  const secretModifiers =
    '(?:(?:super|tajne|prywatne|geheimes|geheim|moje|nowe|my|new|secret|private|db|api|admin|user|root|app|smtp|ssh|wifi|bank)[ \\t]+){0,2}';
  const secretLabels =
    '(?:hasło|haslo|passwort|kennwort|password|passwd|pass|pwd|secret|pin|token|klucz|api[_-]?key)';
  const bareLabelTailRegex = new RegExp(`^${secretLabels}[:=]$`, 'iu');
  const secretAssignmentRegex = new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${secretModifiers}${secretLabels}[ \\t]*[:=][ \\t]*){1,4}("[^"\\r\\n]+"|'[^'\\r\\n]+'|[^\\s,;]+(?<!\\.))`,
    'giu',
  );
  for (const m of normalized.matchAll(secretAssignmentRegex)) {
    if (m.index !== undefined && m[1] && !bareLabelTailRegex.test(m[1])) {
      const valStart = m.index + m[0].length - m[1].length;
      pushMappedMatch('SECRET_KEY', valStart, valStart + m[1].length);
    }
  }

  const pinAssignmentRegex =
    /(?<![\p{L}\p{N}])(?:(?:kod|code|der|die|das|mein|my|new|nowy)[ \t]+)?pin(?:[- ]?code)?(?:[ \t]+[^\r\n:;=,]{1,40})?[ \t]*[:=][ \t]*(\d{4,8})(?![\p{L}\p{N}])/giu;
  for (const m of normalized.matchAll(pinAssignmentRegex)) {
    if (m.index !== undefined && m[1]) {
      const valStart = m.index + m[0].length - m[1].length;
      pushMappedMatch('SECRET_KEY', valStart, valStart + m[1].length);
    }
  }

  // 2. IBAN (Priority 2, case-insensitive giu, MOD-97 validated, alphanumeric BBANs & hyphen/space separators)
  const ibanRegex =
    /(?<![\p{L}\p{N}])[a-z]{2}[0-9]{2}(?:[ -]?[a-z0-9]{4}){2,7}(?:[ -]?[a-z0-9]{1,4})?(?![\p{L}\p{N}])/giu;
  const ibanShapeSpans: Array<{ start: number; end: number }> = [];
  for (const m of normalized.matchAll(ibanRegex)) {
    if (m.index !== undefined) {
      const compact = m[0].replace(/[ -]/g, '');
      if (compact.length >= 15) {
        ibanShapeSpans.push({ start: m.index, end: m.index + m[0].length });
      }
      let candidate = m[0];
      let matchedIban: string | null = null;
      while (candidate.replace(/[ -]/g, '').length >= 15) {
        if (isValidIban(candidate)) {
          matchedIban = candidate;
          break;
        }
        const trimmed = candidate.replace(/[ -][a-z0-9]+$/iu, '');
        if (trimmed === candidate) break;
        candidate = trimmed;
      }
      if (matchedIban !== null) {
        pushMappedMatch('IBAN', m.index, m.index + matchedIban.length);
      }
    }
  }

  // 3. NATIONAL_ID (Priority 3)
  // 3a. Polish PESEL (11 digits or space-separated "44 05 14 01 359" with statutory checksum, or explicit "PESEL:" / "PESEL=" field label)
  const hasPeselLabelBefore = (idx: number): boolean => {
    const before = normalized.slice(Math.max(0, idx - 24), idx);
    return /(?<![\p{L}\p{N}])pesel(?:[ \t]*(?:nr\.?|no\.?|number|numer))?[ \t]*[:=][ \t]*$/iu.test(
      before,
    );
  };
  const peselRegex =
    /(?<![+\d(\p{L}])(?:\d{11}|\d{2}[ \t]\d{2}[ \t]\d{2}[ \t]\d{2}[ \t]\d{3})(?![\p{L}\p{N}])/gu;
  for (const m of normalized.matchAll(peselRegex)) {
    if (m.index !== undefined && (isValidPesel(m[0]) || hasPeselLabelBefore(m.index))) {
      pushMappedMatch('NATIONAL_ID', m.index, m.index + m[0].length);
    }
  }

  // 3b. German Steuer-ID (formatted 03 245 678 912 or unformatted near tax context)
  const steuerFormattedRegex =
    /(?<![+\d(\p{L}])\d{2}[ \t]\d{3}[ \t]\d{3}[ \t]\d{3}(?![\p{L}\p{N}])/gu;
  for (const m of normalized.matchAll(steuerFormattedRegex)) {
    if (m.index !== undefined) {
      pushMappedMatch('NATIONAL_ID', m.index, m.index + m[0].length);
    }
  }

  const steuerUnformattedRegex = /(?<![+\d(\p{L}])\d{11}(?![\p{L}\p{N}])/gu;
  for (const m of normalized.matchAll(steuerUnformattedRegex)) {
    if (m.index !== undefined) {
      const span = toOrigSpan(m.index, m.index + m[0].length);
      if (!span) continue;
      const alreadyMatched = matches.some(
        (existing) => span.startIndex < existing.endIndex && span.endIndex > existing.startIndex,
      );
      if (!alreadyMatched && isGermanSteuerId(m[0], normalized, m.index)) {
        matches.push({ type: 'NATIONAL_ID', ...span });
      }
    }
  }

  // 3c. US SSN (\d{3}-\d{2}-\d{4})
  const ssnRegex = /(?<![+\d(\p{L}])\d{3}-\d{2}-\d{4}(?![\p{L}\p{N}])/gu;
  for (const m of normalized.matchAll(ssnRegex)) {
    if (m.index !== undefined && isValidSsn(m[0])) {
      pushMappedMatch('NATIONAL_ID', m.index, m.index + m[0].length);
    }
  }

  // 3d. Labeled dates (DOB, travel, contract, medical, event; PL/DE/EN, same-line delimiter, never crossing \n)
  const labeledDateLabels = [
    'Geburtsdatum',
    'Data[ \\t]+urodzenia',
    'Data[ \\t]+ur\\.?',
    'Date[ \\t]+of[ \\t]+birth',
    'DOB',
    'Check-?In(?:[ \\t]+Date)?',
    'Check-?Out(?:[ \\t]+Date)?',
    'Mietbeginn',
    'Mietende',
    'Vertragsbeginn',
    'Vertragsende',
    'Effective[ \\t]+Date',
    'Untersuchungsdatum',
    'Termin(?:datum)?',
    'Departure(?:[ \\t]+Date)?',
    'Arrival(?:[ \\t]+Date)?',
    'Data',
    'Datum',
  ];
  const labeledDateRegex = new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${labeledDateLabels.join('|')})(?:[ \\t]*[:=][ \\t]*|[ \\t]+)(\\d{1,2}[./]\\d{1,2}[./]\\d{4}|\\d{4}-\\d{2}-\\d{2})(?![\\p{L}\\p{N}])`,
    'giu',
  );
  for (const m of normalized.matchAll(labeledDateRegex)) {
    if (m.index !== undefined && m[1] && isValidCalendarDate(m[1])) {
      const valStart = m.index + m[0].lastIndexOf(m[1]);
      pushMappedMatch('NATIONAL_ID', valStart, valStart + m[1].length);
    }
  }

  // 4. HEALTH_DATA (Priority 4)
  // 4a. German KVNR ([A-Z]\d{9})
  const kvnrRegex = /(?<![\p{L}\p{N}])[A-Z]\d{9}(?![\p{L}\p{N}])/gu;
  for (const m of normalized.matchAll(kvnrRegex)) {
    if (m.index !== undefined) {
      pushMappedMatch('HEALTH_DATA', m.index, m.index + m[0].length);
    }
  }

  // 4b. Medical terms, diagnoses, referrals, and prescriptions in context across PL, DE, EN, FR
  const medicalRegex =
    /(?<![\p{L}\p{N}])(?:diagnoza|rozpoznanie|recepta|skierowanie|leki|Diagnose|Rezept|Befund|Überweisung|Medikament|ordonnance|diagnosis|prescription|referral|medication)(?![\p{L}\p{N}])(?:[ \t]*[:-][ \t]*|[ \t]+(?:na|dla|für|pour|for)[ \t]+)[a-zA-Z0-9\p{L}\-+]+(?:[ \t]+[a-zA-Z0-9\p{L}\-+]+){0,4}/giu;
  const nonMedicalReferralTail =
    /^(?:referral)\s*(?:[:-]|for)\s*(?:bonus|fee|program|link|code|reward|partner|commission|job|position|candidate|interview|client|customer|account)\b/iu;
  const culinaryRecipeContext =
    /^rezept\b.*\b(?:zucker|salz|wasser|milch|mehl|butter|sahne|honig|essig|kaffee|tee|kuchen|suppe|zutaten)\b/iu;
  for (const m of normalized.matchAll(medicalRegex)) {
    if (
      m.index !== undefined &&
      !nonMedicalReferralTail.test(m[0]) &&
      !culinaryRecipeContext.test(m[0])
    ) {
      pushMappedMatch('HEALTH_DATA', m.index, m.index + m[0].length);
    }
  }

  // 4c. Validated ICD-10 diagnosis codes (decimal standalone + 3-char in clinical/ICD context)
  const nonMedicalCodePrefixRegex =
    /\b(?:room|sala|pok[oó]j|zimmer|raum|gate|bramka|platform|peron|gleis|autobahn|highway|route|droga|s-bahn|u-bahn|bus|tram|din|iso|form|formular|appendix|anhang|załącznik|table|tabela|fig|figure|rysunek|section|sekcja|part|część|floor|piętro|etage|building|budynek|gebäude|rack|port|slot|pin|version|ver|release|build|rev|model|type|typ|class|klasa|grade|level|stage|phase|faza|row|col|box|zone|strefa|sector|sektor|terminal|flight|lot|flug|train|pociąg|zug|track|tor|seat|miejsce|sitz|locker|szafka|schrank|aisle|alejka|gang|bay|dock|unit|server|node|hall|hala|stand|booth|block|blok|deck|berth|cabin|kabina|suite|shelf|półka|regal|desk|biurko|schreibtisch|b[üu]ro|office|biuro)\s*\.?\s*[:#-]?\s*$/iu;

  const icd10DecimalRegex = /(?<![\p{L}\p{N}.])[A-TV-Z]\d{2}\.\d{1,2}[A-Z]?(?![\p{L}\p{N}.])/gu;
  for (const m of normalized.matchAll(icd10DecimalRegex)) {
    if (m.index !== undefined) {
      const prefixSlice = normalized.slice(Math.max(0, m.index - 24), m.index);
      if (!nonMedicalCodePrefixRegex.test(prefixSlice)) {
        pushMappedMatch('HEALTH_DATA', m.index, m.index + m[0].length);
      }
    }
  }

  const icd10ShortContextRegex =
    /\b(?:icd[- ]?10|icd|diagnosis|diagnose|diagnoz\p{L}*|rozpoznani\p{L}*|befund|krankheit|chorob\p{L}*|epikryza|anamneza|wypis\p{L}*|symptome|objawy|kod(?:\s+choroby)?|patient|pacjen(?:t\p{L}*|ci\p{L}*)|arzt|lekarz\p{L}*|doktor\p{L}*|klini(?:k\p{L}*|c[ey]\p{L}*)|szpital\p{L}*|hospital|gabine(?:t\p{L}*|cie)|oddzia[łl]\p{L}*|doctor|medical|medyczn\p{L}*|klinicz\p{L}*|zdrowotn\p{L}*|therap\p{L}*|terap\p{L}*|rezept|recep(?:t\p{L}*|cie)|skierowani\p{L}*|überweisung|kvnr|kranken\p{L}*)\b/iu;
  const icd10ShortRegex = /(?<![\p{L}\p{N}.])[A-TV-Z]\d{2}(?![\p{L}\p{N}.])/gu;
  for (const m of normalized.matchAll(icd10ShortRegex)) {
    if (m.index !== undefined) {
      const prefixSlice = normalized.slice(Math.max(0, m.index - 24), m.index);
      if (nonMedicalCodePrefixRegex.test(prefixSlice)) continue;
      const windowText = normalized.slice(
        Math.max(0, m.index - 50),
        Math.min(normalized.length, m.index + m[0].length + 50),
      );
      if (icd10ShortContextRegex.test(windowText)) {
        pushMappedMatch('HEALTH_DATA', m.index, m.index + m[0].length);
      }
    }
  }

  const STREET_COMPOUND_SUFFIX_REGEX =
    /(?:straße|strasse|platz|allee|weg|gasse|ring|damm|ufer|chaussee)$/iu;

  // 4d. Prefix-free PL/DE/EN medical morphology (specialties, diagnostics/procedures, pathologies)
  const specialtyMorphRegex = new RegExp(`${U_LEFT}${MEDICAL_SPECIALTY_CORE}${U_RIGHT}`, 'giu');
  for (const m of normalized.matchAll(specialtyMorphRegex)) {
    if (m.index !== undefined) {
      if (STREET_COMPOUND_SUFFIX_REGEX.test(m[0])) continue;
      pushMappedMatch('HEALTH_DATA', m.index, m.index + m[0].length);
    }
  }

  const diagnosticAcronymRegex =
    /(?<![\p{L}\p{N}])(?:USG|RTG|EKG|ECG|EEG|EMG|MRI|MRT|CT|PET)(?![\p{L}\p{N}])/gu;
  for (const m of normalized.matchAll(diagnosticAcronymRegex)) {
    if (m.index !== undefined) {
      const windowText = normalized.slice(
        Math.max(0, m.index - 25),
        Math.min(normalized.length, m.index + m[0].length + 25),
      );
      if (
        m[0] === 'PET' &&
        /\b(?:bottle|flasche|butelk\p{L}*|recycl\p{L}*|plastic|plastik\p{L}*|dog|cat|animal|tier|zwierz\p{L}*)\b/iu.test(
          windowText,
        )
      ) {
        continue;
      }
      if (
        m[0] === 'CT' &&
        /\b(?:connecticut|central\s+time|cst|cdt|timezone)\b/iu.test(windowText)
      ) {
        continue;
      }
      pushMappedMatch('HEALTH_DATA', m.index, m.index + m[0].length);
    }
  }

  const procedureMorphRegex = new RegExp(
    `${U_LEFT}(?:biops\\p{L}*|endoskop\\p{L}*|endoscop\\p{L}*|kolonoskop\\p{L}*|colonoscop\\p{L}*|koloskop\\p{L}*|gastroskop\\p{L}*|gastroscop\\p{L}*|bronchoskop\\p{L}*|bronchoscop\\p{L}*|artroskop\\p{L}*|arthroscop\\p{L}*|laparoskop\\p{L}*|laparoscop\\p{L}*|cystoskop\\p{L}*|cystoscop\\p{L}*|mammograf\\p{L}*|mammograph\\p{L}*|mammogram\\p{L}*|tomograf\\p{L}*|tomograph\\p{L}*|scyntygraf\\p{L}*|scintigraph\\p{L}*|szintigraph\\p{L}*|angiograf\\p{L}*|angiograph\\p{L}*|koronarograf\\p{L}*|echokardiograf\\p{L}*|echocardiograph\\p{L}*|echocardiogram\\p{L}*|elektrokardiograf\\p{L}*|electrocardiograph\\p{L}*|elektrokardiogramm\\p{L}*|electrocardiogram\\p{L}*|rezonans\\p{L}*\\s+magnetyczn\\p{L}*|rezonans\\p{L}*|magnetic\\s+resonance|kernspintomograph\\p{L}*|magnetresonanztomograph\\p{L}*|ultrasonograf\\p{L}*|ultrasonograph\\p{L}*|ultraschall\\p{L}*|ultrasound\\p{L}*|sonograph\\p{L}*|sonogram\\p{L}*|radioterap\\p{L}*|radiotherap\\p{L}*|strahlentherap\\p{L}*|chemioterap\\p{L}*|chemotherap\\p{L}*|immunoterap\\p{L}*|immunotherap\\p{L}*|dializ\\p{L}*|dialys\\p{L}*|hospitaliz\\p{L}*|hospitalis\\p{L}*|szczepie[nń]\\p{L}*|szczepion(?:k\\p{L}*|ce)|impfung\\p{L}*|vaccinat\\p{L}*|transfuz\\p{L}*|transfus\\p{L}*|transplantac\\p{L}*|transplantation\\p{L}*|intubac\\p{L}*|intubat\\p{L}*|resekcj\\p{L}*|resektion\\p{L}*|resection|amputac\\p{L}*|amputat\\p{L}*|morfologi\\p{L}*|badani[aeu]\\s+krwi|badani[aeu]\\s+moczu|analiz[ay]\\s+moczu|wymaz\\p{L}*|posiew\\p{L}*|cytologi\\p{L}*|cytolog\\p{L}*|zytolog\\p{L}*|histopatologi\\p{L}*|histolog\\p{L}*|spirometri\\p{L}*|spirometr\\p{L}*|densytometri\\p{L}*|pr[oó]b[ay]\\s+w[aą]trobow\\p{L}*|lipidogram\\p{L}*|jonogram\\p{L}*|rentgen\\p{L}*|prze[sś]wietleni\\p{L}*|blutbild\\p{L}*|blutabnahme|blutuntersuchung\\p{L}*|bluttest\\p{L}*|urinprobe\\p{L}*|urintest\\p{L}*|urinuntersuchung\\p{L}*|stuhlprobe\\p{L}*|abstrich\\p{L}*|röntgen\\p{L}*|leberwerte\\p{L}*|nierenwerte\\p{L}*|cholesterinwerte\\p{L}*|blood\\s+test|blood\\s+panel|blood\\s+work|blood\\s+count|cbc|urinalys\\p{L}*|urine\\s+test|urine\\s+sample|stool\\s+sample|swab\\p{L}*|throat\\s+culture|blood\\s+culture|x-ray\\p{L}*|xray\\p{L}*|lipid\\s+panel|metabolic\\s+panel|liver\\s+panel|thyroid\\s+panel|ct\\s+scan|mri\\s+scan|pet\\s+scan)${U_RIGHT}`,
    'giu',
  );
  for (const m of normalized.matchAll(procedureMorphRegex)) {
    if (m.index !== undefined) {
      const valLower = m[0].toLowerCase();
      const windowText = normalized.slice(
        Math.max(0, m.index - 25),
        Math.min(normalized.length, m.index + m[0].length + 25),
      );
      if (
        valLower.startsWith('swab') &&
        /\b(?:deck|floor|ship|boat|galley|clean\p{L}*)\b/iu.test(windowText)
      ) {
        continue;
      }
      if (
        valLower.startsWith('rezonans') &&
        !valLower.includes('magnetyczn') &&
        /\b(?:akustyczn\p{L}*|elektryczn\p{L}*|mechaniczn\p{L}*|optyczn\p{L}*|harmoniczn\p{L}*|szumann?)\b/iu.test(
          windowText,
        )
      ) {
        continue;
      }
      if (STREET_COMPOUND_SUFFIX_REGEX.test(m[0])) {
        continue;
      }
      if (/^(?:PET|CT|MRI|MRT)\s+scan$/u.test(m[0])) {
        continue;
      }
      pushMappedMatch('HEALTH_DATA', m.index, m.index + m[0].length);
    }
  }

  const guardedOperationRegex = new RegExp(
    `${U_LEFT}(?:operacj\\p{L}*|operation)${U_RIGHT}`,
    'giu',
  );
  const nonMedicalOperationContext =
    /\b(?:bankow\p{L}*|wojskow\p{L}*|logiczn\p{L}*|systemow\p{L}*|finansow\p{L}*|matematycz\p{L}*|biznesow\p{L}*|handlow\p{L}*|komputerow\p{L}*|sieciow\p{L}*|policyjn\p{L}*|militarn\p{L}*|bojow\p{L}*|specjaln\p{L}*|bank\p{L}*|banking|military|logical|logic|system\p{L}*|financial|math\p{L}*|arithmetic|business|commercial|software|computer|database|file|disk|network|crud|deployment|rechen\p{L}*|geschäft\p{L}*|zahlungs\p{L}*|kredit\p{L}*|militär\p{L}*|mode\s+of|out\s+of|normal\s+operation|in\s+operation)\b/iu;
  for (const m of normalized.matchAll(guardedOperationRegex)) {
    if (m.index !== undefined) {
      const windowText = normalized.slice(
        Math.max(0, m.index - 40),
        Math.min(normalized.length, m.index + m[0].length + 40),
      );
      if (!nonMedicalOperationContext.test(windowText)) {
        pushMappedMatch('HEALTH_DATA', m.index, m.index + m[0].length);
      }
    }
  }

  const pathologyTerms = [
    // Polish pathologies
    'cukrzyc\\p{L}*',
    'nadciśnien\\p{L}*',
    'niedociśnien\\p{L}*',
    'nowotw\\p{L}*',
    'zapale[nń]\\p{L}*',
    'depresj\\p{L}*',
    'zawa(?:ł\\p{L}*|le)',
    'udar(?:u|owi|em|ze|y|ów|om|ami|ach|ow[aeyio]\\p{L}*)?',
    'astm\\p{L}*',
    'alergi\\p{L}*',
    'alergiczn\\p{L}*',
    'anemi\\p{L}*',
    'niedokrwisto[śs](?:ć|ci\\p{L}*)',
    'hashimoto',
    'endometrioz\\p{L}*',
    'osteoporoz\\p{L}*',
    'schizofreni\\p{L}*',
    'migren\\p{L}*',
    'artretyzm\\p{L}*',
    'reumatyzm\\p{L}*',
    'chorob\\p{L}*',
    'padacz(?:k\\p{L}*|ce)',
    'gruźlic\\p{L}*',
    'żółtacz(?:k\\p{L}*|ce)',
    'białacz(?:k\\p{L}*|ce)',
    'czernia(?:k\\p{L}*|c[ey]\\p{L}*)',
    'chłonia(?:k\\p{L}*|c[ey]\\p{L}*)',
    'szpicza(?:k\\p{L}*|c[ey]\\p{L}*)',
    'tarczyc\\p{L}*',
    'niedoczynno[śs](?:ć|ci\\p{L}*)',
    'nadczynno[śs](?:ć|ci\\p{L}*)',
    'insulinooporno[śs](?:ć|ci\\p{L}*)',
    'zakrzepic\\p{L}*',
    'arytmi\\p{L}*',
    'miażdżyc\\p{L}*',
    'niewydolno[śs](?:ć|ci\\p{L}*)',
    'wrz[oó]d\\p{L}*',
    'refluks\\p{L}*',
    'celiaki\\p{L}*',
    'łuszczyc\\p{L}*',
    'egzem\\p{L}*',
    'jaskr\\p{L}*',
    'zaćm\\p{L}*',
    'skolioz\\p{L}*',
    'dyskopati\\p{L}*',
    'rw(?:a|y|ie|ę|ą)\\s+kulszow\\p{L}*',
    'złama(?:ni\\p{L}*|ń)',
    'gorącz(?:k\\p{L}*|ce)',
    'infekcj\\p{L}*',
    'zakaże[nń]\\p{L}*',
    'seps\\p{L}*',
    'gryp\\p{L}*',
    'katar\\p{L}*',
    'kasz(?:el|l\\p{L}*)',
    'przeziębien\\p{L}*',
    'angin\\p{L}*',
    'oskrzel\\p{L}*',
    'zatok\\p{L}*',
    'migdałk\\p{L}*',
    'b[oó]l\\p{L}*\\s+(?:głowy|gardła|pleców|brzucha|ucha|zęba|klatki(?:\\s+piersiowej)?|stawów|mięśni|karku|kręgosłupa|kolana)',
    'duszno[sś](?:ć|ci\\p{L}*)',
    'wymiot\\p{L}*',
    'biegunk\\p{L}*',
    'nudno[sś](?:ć|ci\\p{L}*)',
    'wysypk\\p{L}*',
    'obrzęk\\p{L}*',
    'zawrot\\p{L}*\\s+głowy',
    'chrypk\\p{L}*',
    'dreszcz\\p{L}*',
    'bezsenno[śs](?:ć|ci\\p{L}*)',
    'autyzm\\p{L}*',
    'demencj\\p{L}*',
    'borelioz\\p{L}*',
    'stwardnien\\p{L}*\\s+rozsian\\p{L}*',
    'por[oó]d\\p{L}*',
    '(?:rak(?:a|u|owi|iem)?\\s+(?:płuc|piersi|jelit\\p{L}*|prostat\\p{L}*|trzustk\\p{L}*|żołądk\\p{L}*|skóry|szyjki|wątroby|ner(?:k\\p{L}*|ce)|tarczycy|pęcherza|mózgu|jajnik\\p{L}*|gardła|krtani|przełyku)|(?:zdiagnozowano|podejrzenie|leczeni[aeu]|operacj[aąęi]|przerzut\\p{L}*)\\s+raka?)',
    // German pathologies
    '\\p{L}*entzündung\\p{L}*',
    '\\p{L}*krebs\\p{L}*',
    'diabetes\\p{L}*',
    'bluthochdruck\\p{L}*',
    'hypertonie',
    'hypotonie',
    'herzinfarkt\\p{L}*',
    'myokardinfarkt\\p{L}*',
    'infarkt\\p{L}*',
    'schlaganfall\\p{L}*',
    'asthma\\p{L}*',
    'allergi\\p{L}*',
    'anämi\\p{L}*',
    'endometrios\\p{L}*',
    'osteoporos\\p{L}*',
    'schizophreni\\p{L}*',
    'migrän\\p{L}*',
    'rheumat\\p{L}*',
    'epileps\\p{L}*',
    'tuberkulos\\p{L}*',
    'hepatit\\p{L}*',
    'leukämi\\p{L}*',
    'melanom\\p{L}*',
    'lymphom\\p{L}*',
    'myelom\\p{L}*',
    'schilddrüs\\p{L}*',
    'hypothyreos\\p{L}*',
    'hyperthyreos\\p{L}*',
    'insulinresistenz',
    'thrombos\\p{L}*',
    'emboli\\p{L}*',
    'arrhythmi\\p{L}*',
    'vorhofflimmern',
    'arterioskleros\\p{L}*',
    'insuffizienz\\p{L}*',
    'geschwür\\p{L}*',
    'zöliakie',
    'psorias\\p{L}*',
    'schuppenflechte',
    'ekzem\\p{L}*',
    'glaukom\\p{L}*',
    'katarakt',
    'skolios\\p{L}*',
    'bandscheibenvorfall',
    'fraktur\\p{L}*',
    'fieber',
    'grippe\\p{L}*',
    'infekt\\p{L}*',
    'erkältung\\p{L}*',
    'schnupfen',
    'husten\\p{L}*',
    'heiserkeit',
    'bronchit\\p{L}*',
    'sinusit\\p{L}*',
    'mandelentzündung\\p{L}*',
    'angina',
    'schüttelfrost',
    'übelkeit',
    'erbrechen',
    'durchfall',
    'schwindel',
    'hautausschlag',
    'atemnot',
    'schlafstörung\\p{L}*',
    'demenz',
    'borrelios\\p{L}*',
    '(?:kopf|rücken|brust|bauch|magen|gelenk|zahn|hals|ohr|muskel|nerven|glieder)schmerz\\p{L}*',
    '(?:schlaf|ess|angst|panik|stoffwechsel|herzrhythmus|durchblutungs)störung\\p{L}*',
    'depression\\p{L}*',
    // English & Latin clinical pathologies / morphological -itis/-osis/-oma
    'pneumon\\p{L}*',
    'hypertension',
    'hypotension',
    'carcinoma\\p{L}*',
    'adenocarcinoma\\p{L}*',
    'sarcoma\\p{L}*',
    'sarkom\\p{L}*',
    'leukemia',
    'leukaemia',
    'melanoma',
    'lymphoma',
    'myeloma',
    'cancer',
    'arthritis',
    'osteoarthritis',
    'allergic',
    'anemia',
    'anaemia',
    'endometriosis',
    'osteoporosis',
    'schizophrenia',
    'migraine\\p{L}*',
    'epilepsy',
    'seizure\\p{L}*',
    'tuberculosis',
    'cirrhosis',
    'celiac',
    'psoriasis',
    'eczema',
    'glaucoma',
    'cataract',
    'scoliosis',
    'sciatica',
    'fracture',
    'fever\\p{L}*',
    'chills',
    'common\\s+cold',
    'runny\\s+nose',
    'nasal\\s+congestion',
    'rhinit\\p{L}*',
    'cough\\p{L}*',
    'sore\\s+throat',
    'hoarseness',
    'flu',
    'tonsillit\\p{L}*',
    'nausea',
    'vomit\\p{L}*',
    'diarrhe?a',
    'dizz\\p{L}*',
    'rash',
    'shortness\\s+of\\s+breath',
    'headache\\p{L}*',
    'backache\\p{L}*',
    'stomachache\\p{L}*',
    'earache\\p{L}*',
    'toothache\\p{L}*',
    'body\\s+aches?',
    'pain\\s+in\\s+(?:chest|back|abdomen|neck|knee|shoulder|throat|ear|head|stomach|joint\\p{L}*)',
    'infection\\p{L}*',
    'sepsis',
    'influenza',
    'insomnia',
    'autism',
    'dementia',
    'alzheimer\\p{L}*',
    'parkinson\\p{L}*',
    'multiple\\s+sclerosis',
    'atrial\\s+fibrillation',
    'myocardial\\s+infarction',
    'heart\\s+attack',
    'covid(?:-?19)?',
    'coronavirus',
    'koronawirus\\p{L}*',
    '\\p{L}{3,}(?:[bcdfghjklmnpqrstvwxz]|e|o)itis',
    'fibros\\p{L}*',
    'stenos\\p{L}*',
    'necros\\p{L}*',
    'nekros\\p{L}*',
    'sarcoidos\\p{L}*',
    'sarkoidos\\p{L}*',
    'mycos\\p{L}*',
    'mykos\\p{L}*',
    'arthros\\p{L}*',
    'artroz\\p{L}*',
    'gliom\\p{L}*',
    'meningiom\\p{L}*',
    'adenom\\p{L}*',
    'fibrom\\p{L}*',
    'lipom\\p{L}*',
    'hematom\\p{L}*',
    'hämatom\\p{L}*',
    '(?:had|suffered|after|prevent|risk\\s+of|ischemic|hemorrhagic|mini|mild|acute)\\s+(?:a\\s+)?stroke',
    'stroke\\s+(?:patient|unit|ward|recovery|rehab|symptoms|victim|survivor)',
  ];
  const pathologyRegex = new RegExp(`${U_LEFT}(?:${pathologyTerms.join('|')})${U_RIGHT}`, 'giu');
  for (const m of normalized.matchAll(pathologyRegex)) {
    if (m.index !== undefined) {
      const valLower = m[0].toLowerCase();
      const windowText = normalized.slice(
        Math.max(0, m.index - 45),
        Math.min(normalized.length, m.index + m[0].length + 45),
      );
      if (STREET_COMPOUND_SUFFIX_REGEX.test(m[0])) {
        continue;
      }
      if (
        (valLower.includes('cancer') || valLower.includes('krebs') || valLower.startsWith('rak')) &&
        /\b(?:zodiac|astrolog\p{L}*|horoscope|horoskop|sternzeichen|zodiak\p{L}*|constellation|star\s+sign|zupa|zup\p{L}*|rzeczny|flusskrebs|krebssuppe|krebsgang)\b/iu.test(
          windowText,
        )
      ) {
        continue;
      }
      if (
        valLower.startsWith('depres') &&
        /\b(?:economic|gospodarcz\p{L}*|ekonomiczn\p{L}*|great\s+depression|financial|market|rynk\p{L}*|wirtschaft\p{L}*|konjunktur\p{L}*|weather|pogod\p{L}*|niżow\p{L}*|barycz\p{L}*|tropical|terenu)\b/iu.test(
          windowText,
        )
      ) {
        continue;
      }
      if (
        /^zawa[łl]/iu.test(valLower) &&
        /\b(?:pracy|obowiązk\p{L}*|zadań|roboty|termin\p{L}*|maili)\b/iu.test(windowText)
      ) {
        continue;
      }
      if (
        /^zapale[nń]/iu.test(valLower) &&
        /\b(?:światła|lamp\p{L}*|ognia|papieros\p{L}*|świec\p{L}*|silnika|gazu|znicz\p{L}*)\b/iu.test(
          windowText,
        )
      ) {
        continue;
      }
      if (
        (/^złama(?:ni|ń)/iu.test(valLower) || valLower === 'fracture') &&
        /\b(?:prawa|hasła|haseł|hasł\p{L}*|zasad\p{L}*|regulamin\p{L}*|szyfr\p{L}*|kod\p{L}*|rekord\p{L}*|przepis\p{L}*|umow\p{L}*|password|law|rule|code|encryption)\b/iu.test(
          windowText,
        )
      ) {
        continue;
      }
      if (
        (/^gorącz(?:k|ce)/iu.test(valLower) ||
          valLower.startsWith('fever') ||
          valLower === 'fieber') &&
        /\b(?:złota|zakupów|sobotniej|gold\s+fever|cabin\s+fever|goldrausch|kaufrausch)\b/iu.test(
          windowText,
        )
      ) {
        continue;
      }
      if (
        (valLower.startsWith('infek') || valLower.startsWith('infect')) &&
        /\b(?:computer|komputer\p{L}*|software|malware|system|server|network|ransomware|trojan)\b/iu.test(
          windowText,
        )
      ) {
        continue;
      }
      pushMappedMatch('HEALTH_DATA', m.index, m.index + m[0].length);
    }
  }

  // 4e. Quantitative lab biomarkers & vital signs
  const hba1cEgfrRegex =
    /(?<![\p{L}\p{N}])(?:HbA1c|eGFR)(?:[ \t]*[:=]?[ \t]*(?:[<>≤≥][ \t]*)?\d+(?:[.,]\d+)?(?:[ \t]*(?:%|ml\/min(?:\/1\.73[ \t]*m2)?))?)?(?![\p{L}\p{N}])/gu;
  for (const m of normalized.matchAll(hba1cEgfrRegex)) {
    if (m.index !== undefined) {
      pushMappedMatch('HEALTH_DATA', m.index, m.index + m[0].length);
    }
  }

  const labAbbrevValueRegex =
    /(?<![\p{L}\p{N}])(?:TSH|CRP|PSA|INR|ALT|AST|GGT|LDH|LDL|HDL|VLDL|D-dimer|NT-proBNP|BNP)[ \t]*(?:[:=][ \t]*|[ \t]+)(?:[<>≤≥][ \t]*)?\d+(?:[.,]\d+)?(?:[ \t]*(?:%|mg\/dL|mg\/dl|mmol\/L|mmol\/l|mIU\/L|mIU\/l|µIU\/mL|uIU\/mL|U\/L|U\/l|ng\/mL|ng\/ml|pg\/mL|µg\/L|ug\/L|g\/dL|g\/L|mg\/L))?(?![\p{L}\p{N}])/gu;
  for (const m of normalized.matchAll(labAbbrevValueRegex)) {
    if (m.index !== undefined) {
      pushMappedMatch('HEALTH_DATA', m.index, m.index + m[0].length);
    }
  }

  const namedBiomarkerRegex =
    /(?<![\p{L}\p{N}])(?:ferritin|ferrytyn\p{L}*|hemoglobin\p{L}*|hämoglobin\p{L}*|creatinin\p{L}*|kreatynin\p{L}*|troponin\p{L}*|bilirubin\p{L}*|cholesterol\p{L}*|cholesterin\p{L}*|glucose|glukoz\p{L}*|glukos\p{L}*|trigliceryd\p{L}*|triglycerid\p{L}*|leukocyt\p{L}*|erytrocyt\p{L}*|thrombozyt\p{L}*)[ \t]*(?:[:=][ \t]*|[ \t]+)(?:[<>≤≥][ \t]*)?\d+(?:[.,]\d+)?(?:[ \t]*(?:%|mg\/dL|mg\/dl|mmol\/L|mmol\/l|mIU\/L|mIU\/l|µIU\/mL|uIU\/mL|U\/L|U\/l|ng\/mL|ng\/ml|pg\/mL|µg\/L|ug\/L|g\/dL|g\/L|mg\/L|G\/L|T\/L|K\/µL))?(?![\p{L}\p{N}])/giu;
  for (const m of normalized.matchAll(namedBiomarkerRegex)) {
    if (m.index !== undefined) {
      const mEnd = m.index + m[0].length;
      const valLower = m[0].toLowerCase();
      if (/^(?:glucos|glukos|glukoz)/.test(valLower)) {
        const afterBio = normalized.slice(mEnd, Math.min(normalized.length, mEnd + 8));
        if (/^[ \t]*(?:ml|l|g|kg|oz|cups?|tbsp|tsp)(?!\p{L})/iu.test(afterBio)) continue;
      }
      pushMappedMatch('HEALTH_DATA', m.index, mEnd);
    }
  }

  const qualitativeBiomarkerRegex =
    /(?<![\p{L}\p{N}])(?:(?:high|low|elevated|raised|reduced|normal|abnormal|total|ldl|hdl|fasting|blood|serum)[ \t]+(?:cholesterol|glucose)(?:[ \t]+(?:levels?|values?|readings?|tests?|panels?|checks?|screening|monitoring|intolerance|tolerance))?|(?:cholesterol|glucose)[ \t]+(?:levels?|values?|readings?|tests?|panels?|checks?|screening|monitoring|intolerance|tolerance))(?![\p{L}\p{N}])/giu;
  for (const m of normalized.matchAll(qualitativeBiomarkerRegex)) {
    if (m.index !== undefined) {
      pushMappedMatch('HEALTH_DATA', m.index, m.index + m[0].length);
    }
  }

  const clinicalUnitRegex =
    /(?<![\p{L}\p{N}])\d+(?:[.,]\d+)?[ \t]*(?:mg\/dL|mg\/dl|mmol\/L|mmol\/l|mIU\/L|mIU\/l|µIU\/mL|U\/L)(?![\p{L}\p{N}])/gu;
  for (const m of normalized.matchAll(clinicalUnitRegex)) {
    if (m.index !== undefined) {
      pushMappedMatch('HEALTH_DATA', m.index, m.index + m[0].length);
    }
  }

  const bloodPressureRegex =
    /(?<![\p{L}\p{N}])(?:(?:BP|RR|ciśnienie(?:[ \t]+krwi|[ \t]+tętnicze)?|blood[ \t]+pressure|Blutdruck)[ \t]*[:=]?[ \t]*\d{2,3}[ \t]*\/[ \t]*\d{2,3}(?:[ \t]*mm[ \t]*Hg)?|\d{2,3}[ \t]*\/[ \t]*\d{2,3}[ \t]*mm[ \t]*Hg)(?![\p{L}\p{N}])/giu;
  for (const m of normalized.matchAll(bloodPressureRegex)) {
    if (m.index !== undefined) {
      pushMappedMatch('HEALTH_DATA', m.index, m.index + m[0].length);
    }
  }

  // 4f. Guarded clinical pharmacology dosage patterns
  const pharmaDosageRegex =
    /(?<![\p{L}\p{N}])((?:vitamin|witamina)[ \t]+[a-z0-9]{1,3}|[\p{L}][\p{L}\d-]{2,30})[ \t]+(\d+(?:[.,]\d+)?)[ \t]*(mg|mcg|µg|ug|IU|ml)(?![\p{L}\p{N}/])/giu;
  for (const m of normalized.matchAll(pharmaDosageRegex)) {
    if (m.index !== undefined && m[1]) {
      const drugWord = m[1].trim().toLowerCase();
      if (NON_PHARMA_DOSAGE_WORDS.has(drugWord)) continue;
      if (EXCLUDED_NAME_WORDS.has(drugWord) || TEMPORAL_STOP_WORDS.has(drugWord)) continue;
      pushMappedMatch('HEALTH_DATA', m.index, m.index + m[0].length);
    }
  }

  // 5. CUSTOMER_ID (Priority 5)
  const customerIdLabels = [
    'Kundennummer',
    'Kunden-Nr\\.?',
    'Kd\\.?-?Nr\\.?',
    'Nr\\.?\\s+klienta',
    'Numer\\s+klienta',
    'Vertragsnummer',
    'Vertrags-Nr\\.?',
    'Numer\\s+umowy',
    'Nr\\.?\\s+umowy',
    'Policennummer',
    'Policen-Nr\\.?',
    'Versicherungsscheinnummer',
    'Versicherungsnummer',
    'Versicherungsnr\\.?',
    'Versichertennummer',
    'VNr\\.?',
    'Polisa',
    'Nr\\.?[ \\t]+polisy',
    'Numer[ \\t]+polisy',
    'Aktenzeichen',
    'Vorgangsnummer',
    'Geschäftszeichen',
    'Nr\\.?\\s+sprawy',
    'Numer\\s+sprawy',
    'Sygnatura\\s+akt',
    'Sygn\\.\\s+akt',
    'Mitgliedsnummer',
    'Auftragsnummer',
    'Rechnungsnummer',
    'Kontonummer',
    'Bestellnummer',
    'Fallnummer',
    'Mandantennummer',
    'Referenznummer',
    'Nr\\.?\\s+zamówienia',
    'Numer\\s+zamówienia',
    'Nr\\.?\\s+faktury',
    'Numer\\s+faktury',
    'Nr\\.?\\s+rachunku',
    'Numer\\s+rachunku',
    'Nr\\.?\\s+konta',
    'Numer\\s+konta',
    'Nr\\.?\\s+członkowski(?:ego)?',
    'Numer\\s+członkowski(?:ego)?',
    'Customer\\s+ID',
    'Customer\\s+No\\.?',
    'Customer\\s+Number',
    'Client\\s+ID',
    'Client\\s+No\\.?',
    'Client\\s+Number',
    'Contract\\s+Number',
    'Contract\\s+ID',
    'Contract\\s+No\\.?',
    'Case\\s+ID',
    'Case\\s+Number',
    'Case\\s+No\\.?',
    'Account\\s+Number',
    'Account\\s+ID',
    'Account\\s+No\\.?',
    'Member\\s+ID',
    'Member\\s+Number',
    'Member\\s+No\\.?',
    'Subscriber\\s+ID',
    'Subscriber\\s+Number',
    'Subscriber\\s+No\\.?',
    'Order\\s+ID',
    'Order\\s+Number',
    'Order\\s+No\\.?',
    'Invoice\\s+ID',
    'Invoice\\s+Number',
    'Invoice\\s+No\\.?',
    'Policy\\s+ID',
    'Policy\\s+Number',
    'Policy\\s+No\\.?',
    'Booking[ \\t]+Reference',
    'Reservation[ \\t]+Code',
    'PNR',
    'Buchungscode',
    'Reservierungsnummer',
    'Nr\\.?[ \\t]+rezerwacji',
    'Numer[ \\t]+rezerwacji',
    'Kod[ \\t]+rezerwacji',
  ];

  const customerLabelRegex = new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${customerIdLabels.join('|')})(?:[ \\t]*(?:is|ist|to|lautet)[ \\t]+|[ \\t]*(?:nr\\.?|no\\.?)[ \\t]*[:=#-]?[ \\t]*|[ \\t]*[:=#][ \\t]*|[ \\t]+-[ \\t]+|[ \\t]+)((?:(?:[IVX]{1,4}|\\d{1,3})[ \\t]+[A-Za-z]{1,4}[ \\t]+\\d+\\/\\d{2,4}|[A-Za-z0-9][A-Za-z0-9/_-]{1,29}))(?![\\p{L}\\p{N}])`,
    'giu',
  );
  for (const m of normalized.matchAll(customerLabelRegex)) {
    if (m.index !== undefined && m[1]) {
      const rawVal = m[1];
      const valOffset = m[0].lastIndexOf(rawVal);
      const valStart = m.index + valOffset;
      const trimmedVal = rawVal.replace(/[./_-]+$/, '');
      const valEnd = valStart + trimmedVal.length;
      if (!isExcludedCustomerIdCandidate(trimmedVal, normalized, valStart, valEnd)) {
        pushMappedMatch('CUSTOMER_ID', valStart, valEnd);
      }
    }
  }

  const prefixedCustomerIdRegex =
    /(?<![\p{L}\p{N}])(?:KD|CUST|VN|AZ|CTR|ACC)-\d[A-Z0-9-]{2,}(?![\p{L}\p{N}])/giu;
  for (const m of normalized.matchAll(prefixedCustomerIdRegex)) {
    if (m.index !== undefined) {
      const trimmed = m[0].replace(/-+$/, '');
      if (trimmed.length >= 5) {
        pushMappedMatch('CUSTOMER_ID', m.index, m.index + trimmed.length);
      }
    }
  }

  // 5a. Prefixed alphanumeric booking references (e.g., PNR-X7K9M2)
  const bookingRefPrefixRegex = /(?<![\p{L}\p{N}])PNR-[A-Z0-9]{4,12}(?![\p{L}\p{N}])/giu;
  for (const m of normalized.matchAll(bookingRefPrefixRegex)) {
    if (m.index !== undefined && /\d/.test(m[0])) {
      pushMappedMatch('CUSTOMER_ID', m.index, m.index + m[0].length);
    }
  }

  // 5b. Labeled VIN / FIN (ISO 3779 17-char code, same-line delimiter)
  const vinRegex =
    /(?<![\p{L}\p{N}])(?:VIN|FIN|Fahrzeug-Identifizierungs-?Nr\.?|Fahrzeug-Ident\.?-?Nr\.?|Fahrzeugidentifizierungsnummer)(?:[ \t]*[:=][ \t]*|[ \t]+)([A-HJ-NPR-Z0-9]{17})(?![\p{L}\p{N}])/giu;
  for (const m of normalized.matchAll(vinRegex)) {
    if (m.index !== undefined && m[1] && /\d/.test(m[1])) {
      const valStart = m.index + m[0].lastIndexOf(m[1]);
      pushMappedMatch('CUSTOMER_ID', valStart, valStart + m[1].length);
    }
  }

  // 5c. Labeled HSN/TSN (German vehicle type key, same-line delimiter)
  const hsnTsnRegex =
    /(?<![\p{L}\p{N}])(?:HSN[ \t]*\/[ \t]*TSN|Hersteller-\/?Typschlüssel-?Nr\.?)(?:[ \t]*[:=][ \t]*|[ \t]+)(\d{4}[ \t]*\/[ \t]*[A-Z0-9]{3})(?![\p{L}\p{N}])/giu;
  for (const m of normalized.matchAll(hsnTsnRegex)) {
    if (m.index !== undefined && m[1]) {
      const valStart = m.index + m[0].lastIndexOf(m[1]);
      pushMappedMatch('CUSTOMER_ID', valStart, valStart + m[1].length);
    }
  }

  // 5d. Labeled License Plate (PL/DE/EN, same-line delimiter, never crossing \n)
  const licensePlateRegex =
    /(?<![\p{L}\p{N}])(?:KFZ-Kennzeichen|Kennzeichen|Nr\.?[ \t]+rej\.?|Nr\.?[ \t]+rejestracyjny|Numer[ \t]+rejestracyjny|License[ \t]+plate)(?:[ \t]*[:=][ \t]*|[ \t]+)([A-Z0-9]{1,4}(?:-[A-Z0-9]{1,5}){0,2}(?:[ \t]+[A-Z0-9]{1,5}){0,2})(?![\p{L}\p{N}])/giu;
  for (const m of normalized.matchAll(licensePlateRegex)) {
    if (m.index !== undefined && m[1]) {
      let plateVal = m[1].trimEnd();
      while (plateVal.includes(' ') || plateVal.includes('\t')) {
        const tailMatch = plateVal.match(/([ \t]+)([A-Za-z0-9]+)$/);
        if (!tailMatch) break;
        const tailSeg = tailMatch[2];
        if (!/\d/.test(tailSeg) && !/^[A-Z]{1,3}$/.test(tailSeg)) {
          plateVal = plateVal.slice(0, plateVal.length - tailMatch[0].length);
        } else {
          break;
        }
      }
      if (/[A-Za-z]/.test(plateVal) && /\d/.test(plateVal) && plateVal.length >= 4) {
        const valStart = m.index + m[0].lastIndexOf(m[1]);
        pushMappedMatch('CUSTOMER_ID', valStart, valStart + plateVal.length);
      }
    }
  }

  // 5e. Valid IPv4 addresses (each octet 0-255, strict boundaries rejecting version strings and 5-octet decimals)
  const ipv4Octet = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
  const ipv4Regex = new RegExp(
    `(?<![\\p{L}\\p{N}.])${ipv4Octet}\\.${ipv4Octet}\\.${ipv4Octet}\\.${ipv4Octet}(?![\\p{L}\\p{N}]|\\.\\d)`,
    'gu',
  );
  for (const m of normalized.matchAll(ipv4Regex)) {
    if (m.index !== undefined) {
      pushMappedMatch('CUSTOMER_ID', m.index, m.index + m[0].length);
    }
  }

  // 5. EMAIL (Priority 5, Unicode-aware)
  // Negative lookbehind includes local-part punctuation (._%+-) to prevent O(n^2) rescanning on repeated '-' or '.'.
  const emailRegex =
    /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}(?![\p{L}\p{N}])/giu;
  for (const m of normalized.matchAll(emailRegex)) {
    if (m.index !== undefined) {
      pushMappedMatch('EMAIL', m.index, m.index + m[0].length);
    }
  }

  // 6. PHONE (Priority 7 — libphonenumber-js + guarded regex fallback)
  const hasPhoneCueBefore = (start: number): boolean => {
    const beforeCueSlice = normalized.slice(Math.max(0, start - 32), start);
    return /(?:^|[^\p{L}\p{N}])(?:tel\.?|telefon(?:nummer|nr\.?)?|phone(?:\s*(?:no\.?|nr\.?|number))?|mobile?|handy|fax|call|zadzwo[nń]|anrufen|sms|whatsapp)\s*[:#-]?\s*$/iu.test(
      beforeCueSlice,
    );
  };

  const nonPhonePrefixRegex =
    /(?:^|[^\p{L}\p{N}])(?:ord|ref|inv|tkt|sku|req|bug|ticket|order|reference|case|invoice|id|po|tracking|build|version|ver|release|room|sala|pok[oó]j|zimmer|floor|pi[eę]tro|etage|ext)(?:\s*(?:no|nr|number|num|id)\.?)?(?:-\d+)*\.?\s*[:#-]?\s*$/iu;

  const isExcludedPhoneCandidate = (candidate: string, start: number, end: number): boolean => {
    if (/[\r\n]/.test(candidate)) return true;
    const trimmed = candidate.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return true;
    if (/^\d{1,2}\.\d{1,2}\.\d{2,4}$/.test(trimmed)) return true;
    if (/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(trimmed)) return true;
    if (/^\d{2}-\d{3}$/.test(trimmed)) return true;
    if (ibanShapeSpans.some((span) => start < span.end && end > span.start)) return true;

    const hasExplicitPhoneCue = hasPhoneCueBefore(start) || /^\s*(?:\+|00)/.test(trimmed);

    // Reject flight numbers (1-4 digits preceded on the same line by a 2-letter uppercase airline IATA designator + horizontal space)
    if (!hasExplicitPhoneCue && /^\d{1,4}$/.test(trimmed)) {
      const beforeFlight = normalized.slice(Math.max(0, start - 16), start);
      if (/(?:^|[^\p{L}\p{N}])[A-Z]{2}[ \t]+$/u.test(beforeFlight)) {
        return true;
      }
    }

    // Reject postal-code candidates (PL XX-XXX overlap, US ZIP+4 after state code, or 4-5 digit EU/DE PLZ/house number)
    if (!hasExplicitPhoneCue) {
      if (/^\d{5}-\d{4}$/.test(trimmed)) {
        const beforeZip = normalized.slice(Math.max(0, start - 6), start);
        if (/(?:^|[\s,])[A-Z]{2}[ \t]+$/.test(beforeZip)) return true;
      }
      const postalWinStart = Math.max(0, start - 6);
      const postalWinEnd = Math.min(normalized.length, end + 6);
      const postalWindow = normalized.slice(postalWinStart, postalWinEnd);
      for (const pm of postalWindow.matchAll(/(?<!\d)\d{2}-\d{3}(?!\d)/g)) {
        if (pm.index !== undefined) {
          const pStart = postalWinStart + pm.index;
          const pEnd = pStart + pm[0].length;
          if (start < pEnd && end > pStart) return true;
        }
      }
      if (/^\d{4,5}$/.test(trimmed)) {
        const hasLeadingAddressCommaOrNumber = /(?:,\s*|\b\d+[a-zA-Z]?\s+)$/u.test(
          normalized.slice(Math.max(0, start - 16), start),
        );
        const hasTrailingCity = /^\s+\p{Lu}[\p{L}'-]+/u.test(
          normalized.slice(end, Math.min(normalized.length, end + 32)),
        );
        if (hasLeadingAddressCommaOrNumber && hasTrailingCity) return true;

        // Reject bare 4-5 digit house numbers preceding a capitalized street name + EN street suffix
        const afterHouseNumber = normalized.slice(end, Math.min(normalized.length, end + 64));
        if (
          /^[ \t]+\p{Lu}[\p{L}'-]+(?:[ \t]+\p{Lu}[\p{L}'-]+){0,2}[ \t]+(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Terrace|Way|Lane|Ln|Court|Ct|Place|Pl|Parkway|Pkwy|Circle|Cir)\.?(?!\p{L})/u.test(
            afterHouseNumber,
          )
        ) {
          return true;
        }
      }
    }

    // Dotted build/version strings (3+ dots / 4+ numeric segments, or 2+ dots with version context)
    let dotRunStart = start;
    while (dotRunStart > 0 && /[\d.]/.test(normalized[dotRunStart - 1])) dotRunStart--;
    let dotRunEnd = end;
    while (dotRunEnd < normalized.length && /[\d.]/.test(normalized[dotRunEnd])) dotRunEnd++;
    const dotRun = normalized.slice(dotRunStart, dotRunEnd).replace(/^\.+|\.+$/g, '');
    if (/^\d+(?:\.\d+){3,}$/.test(dotRun) && !hasExplicitPhoneCue) return true;

    const beforeSlice = normalized.slice(Math.max(0, start - 4), start);
    if (/(?:[$€£¥]|zł)\s*$/iu.test(beforeSlice)) return true;

    const beforeContext = normalized.slice(Math.max(0, start - 40), start);
    if (!hasExplicitPhoneCue) {
      if (nonPhonePrefixRegex.test(beforeContext)) return true;
      if (
        /^\d+(?:\.\d+){2,}$/.test(dotRun) &&
        /(?:^|[^\p{L}\p{N}])(?:build|version|ver|release|v)\.?[\s:#-]*$/iu.test(
          normalized.slice(Math.max(0, dotRunStart - 20), dotRunStart),
        )
      ) {
        return true;
      }
      // Reject segments embedded inside alphanumeric-hyphen IDs (e.g., ORD-2026-000123, REF-123456789)
      if (/(?:^|[^\p{L}\p{N}])[a-z]{2,6}(?:-\d+)*-$/iu.test(beforeContext)) return true;
    }

    const afterSlice = normalized.slice(end, Math.min(normalized.length, end + 24));
    if (
      /^[ \t]*(?:[$€£¥%]|(?:PLN|EUR|USD|GBP|CHF|złotych|zł|euro|dollars?)(?!\p{L}))/iu.test(
        afterSlice,
      )
    ) {
      return true;
    }
    if (
      !hasExplicitPhoneCue &&
      /^[ \t]*(?:users?|items?|bytes?|kb|mb|gb|tb|rows?|records?|files?|requests?|tokens?|views?|meters?|metres?|km|kg|mg|ml|cm|mm|px|ms|sec(?:onds?)?|min(?:utes?)?|hours?|days?|points?|pts|downloads?|clicks?|visits?|sessions?|errors?|lines?|words?|chars?|characters?|pages?|entries?|events?|messages?|orders?|tickets?|seats?|units?|percent)(?!\p{L})/iu.test(
        afterSlice,
      )
    ) {
      return true;
    }

    // Space-separated small-digit sequences (e.g., "4 8 15 16 23 42")
    if (!hasExplicitPhoneCue && /^\d+(?:\s+\d+){3,}$/.test(trimmed)) {
      const groups = trimmed.split(/\s+/);
      const smallGroups = groups.filter((g) => g.length <= 2).length;
      if (smallGroups / groups.length >= 0.75) {
        return true;
      }
    }

    return false;
  };

  const DEFAULT_PHONE_COUNTRIES: readonly CountryCode[] = ['PL', 'DE', 'US', 'GB'];
  const libPhoneHits = [
    ...findPhoneNumbersInText(normalized),
    ...DEFAULT_PHONE_COUNTRIES.flatMap((country) => findPhoneNumbersInText(normalized, country)),
  ];
  const validLibPhoneSpans: Array<{ start: number; end: number }> = [];
  for (const hit of libPhoneHits) {
    if (!hit.number.isValid()) continue;
    const rawSpan = normalized.slice(hit.startsAt, hit.endsAt);
    if (isExcludedPhoneCandidate(rawSpan, hit.startsAt, hit.endsAt)) continue;
    validLibPhoneSpans.push({ start: hit.startsAt, end: hit.endsAt });
    pushMappedMatch('PHONE', hit.startsAt, hit.endsAt);
  }

  const phoneRegex = new RegExp(
    '(?:' +
      '(?:\\+|00)\\d{1,3}[ \\t.-]?(?:' +
      '\\d[ \\t.-]?(?:\\d{2}[ \\t.-]?){3}\\d{2}' +
      '|' +
      '(?:\\(?\\d{1,4}\\)?[ \\t.-]?)?\\d{3,4}[ \\t.-]?\\d{3,4}' +
      '|' +
      '\\d{1,4}[ \\t.-]?\\d{5,8}' +
      ')' +
      '|' +
      '\\(\\d{2,4}\\)[ \\t.-]?\\d{3,4}[ \\t.-]?\\d{3,4}' +
      '|' +
      U_LEFT +
      '\\d{3}[.-]\\d{3}[.-]\\d{4}' +
      '|' +
      U_LEFT +
      '\\d{3}[ \\t.-]?\\d{3}[ \\t.-]?\\d{3}' +
      ')' +
      U_RIGHT,
    'gu',
  );
  for (const m of normalized.matchAll(phoneRegex)) {
    if (m.index !== undefined) {
      const end = m.index + m[0].length;
      if (isExcludedPhoneCandidate(m[0], m.index, end)) continue;
      // Require explicit phone context cues for unformatted bare digit runs rejected by libphonenumber-js
      const isBareDigitRun = /^\d+$/.test(m[0]);
      if (isBareDigitRun) {
        const coveredByLibPhone = validLibPhoneSpans.some((s) => m.index! < s.end && end > s.start);
        if (!coveredByLibPhone && !hasPhoneCueBefore(m.index)) {
          continue;
        }
      }
      pushMappedMatch('PHONE', m.index, end);
    }
  }

  // 7. AMOUNT_MONEY (Priority 7)
  const currencies = '(?:[\\$€£¥]|(?:PLN|EUR|USD|GBP|CHF|złotych|zł|euro)(?!\\p{L}))';
  const multipliers = '(?:k€|(?:k\\s*PLN|k|tys\\.?|tysięcy|mln|milionów|mld)(?!\\p{L}))';
  const number = '\\d+(?:[., \\t]\\d+)*';

  // Negative lookbehind (?<![\p{L}\p{N}]|\d[., \t]) prevents O(n^2) backtracking across repeated numeric runs.
  const moneyRegex = new RegExp(
    '(?:' +
      currencies +
      '[ \\t]*' +
      number +
      '(?:[ \\t]*' +
      multipliers +
      ')?' +
      '|' +
      '(?<![\\p{L}\\p{N}]|\\d[., \\t])' +
      number +
      '[ \\t]*' +
      multipliers +
      '(?:[ \\t]*' +
      currencies +
      ')?' +
      '|' +
      '(?<![\\p{L}\\p{N}]|\\d[., \\t])' +
      number +
      '[ \\t]*' +
      currencies +
      ')',
    'giu',
  );

  for (const m of normalized.matchAll(moneyRegex)) {
    if (m.index !== undefined) {
      pushMappedMatch('AMOUNT_MONEY', m.index, m.index + m[0].length);
    }
  }

  // 8. PERSON (Priority 8)
  const honorificsList = [
    'Mr\\.',
    'Mrs\\.',
    'Ms\\.',
    'Dr\\.',
    'Prof\\.',
    'Pan',
    'Pani',
    'Pana',
    'Panią',
    'dr',
    'dr\\.',
    'mec\\.',
    'mec',
    'Herr',
    'Herrn',
    'Frau',
    'M\\.',
    'Mme\\.',
    'Mme',
  ];

  const prepWords = [
    'meeting with',
    'spotkanie z',
    'rozmowa z',
    'treffen mit',
    'rendez-vous avec',
    'meeting',
    'spotkanie',
    'rozmowa',
    'treffen',
    'rendez-vous',
    'with',
    'z',
    'ze',
    'mit',
    'bei',
    'avec',
    'pour',
    'for',
    'from',
    'by',
    'to',
    'dla',
    'od',
    'przez',
    'do',
    'für',
    'von',
    'de',
    'par',
    'call',
    'contact',
    'assigned to',
  ];

  const prepPattern = prepWords
    .map((phrase) =>
      phrase
        .split(' ')
        .map((w) => `[${w[0].toLowerCase()}${w[0].toUpperCase()}]${w.slice(1)}`)
        .join('[ \\t]+'),
    )
    .join('|');

  const honPattern = honorificsList.join('|');
  const academicQualifier = '(?:(?:med|rer|nat|jur|phil|ing|habil|h\\.c)\\.[ \\t]+){0,2}';
  const namePart = "(?:\\p{Lu}['’]\\p{Lu}[\\p{Ll}]+|\\p{Lu}[\\p{Ll}]+)";
  const hyphenPart = "(?:\\p{Lu}['’]\\p{Lu}[\\p{Ll}]+|\\p{Lu}[\\p{Ll}]+|[\\p{Ll}]{2,})";
  const nameWord = `${namePart}(?:-${hyphenPart})*`;
  const nameParticle =
    '(?:de|la|le|du|des|da|das|do|dos|di|del|della|los|las|van|von|der|den|ten|ter|zu|zum|zur|St\\.|Ste\\.)';
  const multiName = `${nameWord}(?:[ \\t]+(?:${nameParticle}[ \\t]+){0,2}${nameWord}){0,2}`;
  const pairName = `${nameWord}(?:[ \\t]+(?:${nameParticle}[ \\t]+){0,2}${nameWord}){1,2}`;

  const personHonRegex = new RegExp(
    `${U_LEFT}(?:(?:${honPattern})[ \\t]+)+${academicQualifier}${multiName}${U_RIGHT}`,
    'gu',
  );

  const pairRegex = new RegExp(`${U_LEFT}(${pairName})${U_RIGHT}`, 'gu');

  const personPrepRegex = new RegExp(
    `${U_LEFT}(?:${prepPattern})[ \\t]+(${multiName})${U_RIGHT}`,
    'gu',
  );

  const personContextBeforeRegex =
    /(?:^|[^\p{L}\p{N}])(?:(?:versicherungsnehmer(?:in)?|kunde|kundin|patient(?:in)?|pacjent(?:ka)?|klient(?:ka)?|name|im[ięe][ \t]+i[ \t]+nazwisko|nazwisko|kontakt|contact|author|autor(?:in|ka)?|empfänger(?:in)?|absender(?:in)?|odbiorca|nadawca|recipient|sender|owner|assignee|manager|doctor|arzt|ärztin|lekarz(?:[ \t]+prowadzący)?|berater(?:in)?|ansprechpartner(?:in)?|makler(?:in)?|betreuer(?:in)?|antragsteller(?:in)?|eigentümer(?:in)?|inhaber(?:in)?|partner(?:in)?|member|subscriber|client|customer|user|employee|mitarbeiter(?:in)?|pracownik|representative|lead|traveler|traveller|passenger|reported[ \t]+by|submitted[ \t]+by|prepared[ \t]+by|reviewed[ \t]+by|approved[ \t]+by|assigned[ \t]+to|created[ \t]+by|driver|applicant|insured|beneficiary|witness|guardian|advisor|agent|broker|specialist|engineer|attendee|host|speaker|guest|resident|tenant|landlord|buyer|seller|contractor|vendor|director|officer|coordinator|supervisor|vertreter(?:in)?|projektleiter(?:in)?|teamleiter(?:in)?|leitung|reisende[r]?|fahrgast|passagier(?:in)?|gemeldet[ \t]+von|eingereicht[ \t]+von|erstellt[ \t]+von|geprüft[ \t]+von|fahrer(?:in)?|begünstigte[r]?|zeuge|zeugin|vormund|mieter(?:in)?|vermieter(?:in)?|käufer(?:in)?|verkäufer(?:in)?|sachbearbeiter(?:in)?|verantwortliche[r]?|bevollmächtigte[r]?|gast|teilnehmer(?:in)?|geschädigte[r]?|unfallgegner(?:in)?|przedstawiciel(?:ka)?|pełnomocnik|kierownik|lider(?:ka)?|prowadząc(?:y|a)|podróżn(?:y|a)|pasażer(?:ka)?|zgłaszając(?:y|a)|zgłosił(?:a)?|sporządził(?:a)?|kierowca|wnioskodawca|ubezpieczon(?:y|a)|uposażon(?:y|a)|świadek|opiekun|najemca|wynajmujący|kupując(?:y|a)|sprzedając(?:y|a)|koordynator(?:ka)?|uczestnik|gość|właściciel(?:ka)?|osoba[ \t]+kontaktowa|poszkodowan(?:y|a))(?:[ \t]*[:=#-][ \t]*|[ \t]+)|(?:dear|hello|hi|hallo|guten[ \t]+tag|sehr[ \t]+geehrte[r]?|liebe[r]?|cześć|czesc|hej|szanown(?:y|a|i)|drogi|droga|bonjour|salut|cher|chère)[ \t]+)$/iu;

  const surnameMorphRegex =
    /(?:(?:sk|ck|zk|ńsk)(?:i|a|iego|iej|im|ą)|(?:ew|ow)icz|czak|czyk|niak|czuk|mann|berger|meier|meyer|müller|schmidt|schneider|fischer|weber|wagner|becker|hoffmann|richter|klein|wolf|neumann|braun|krüger|hartmann|lange|werner|schmitz|krause|schwarz|zimmermann)$/iu;

  const initialPersonMatches: RawMatch[] = [];
  const initialPersonNormSpans: Array<{ start: number; end: number }> = [];

  const recordPersonMatch = (start: number, end: number): boolean => {
    const span = toOrigSpan(start, end);
    if (!span) return false;
    const alreadyMatched = initialPersonMatches.some(
      (existing) => span.startIndex < existing.endIndex && span.endIndex > existing.startIndex,
    );
    if (alreadyMatched) return false;
    initialPersonMatches.push({ type: 'PERSON', ...span });
    initialPersonNormSpans.push({ start, end });
    return true;
  };

  const isCoordinatedPersonPair = (matchStart: number): boolean => {
    const beforeSlice = normalized.slice(Math.max(0, matchStart - 24), matchStart);
    const coordMatch = beforeSlice.match(
      /(?:,[ \t]+|(?<![\p{L}\p{N}])(?:and|oraz|i|und|et)[ \t]+)$/iu,
    );
    if (!coordMatch) return false;
    const coordStart = matchStart - coordMatch[0].length;
    if (/\[PERSON_\d+\](?:,[ \t]+|[ \t]+(?:and|oraz|i|und|et)[ \t]+)$/iu.test(beforeSlice)) {
      return true;
    }
    return initialPersonNormSpans.some(
      (existing) => existing.end >= coordStart - 2 && existing.end <= coordStart + 2,
    );
  };

  const hasSlavicObliquePairMorphology = (words: string[]): boolean => {
    if (words.length < 2) return false;
    const w0 = words[0].toLowerCase();
    const w1 = words[words.length - 1].toLowerCase();
    const sameInstrumental =
      /(?:em|iem|ą)$/.test(w0) && /(?:em|iem|ą|skim|ckim|zkim|ńskim|ską|cką|zką|ńską)$/.test(w1);
    const sameDative = /owi$/.test(w0) && /(?:owi|skiemu|ckiemu|zkiem|ńskiemu)$/.test(w1);
    return sameInstrumental || sameDative;
  };

  const hasStructuralPersonEvidence = (
    words: string[],
    matchStart: number,
    matchEnd: number,
  ): boolean => {
    // Reject label keys immediately followed by a colon (e.g. "Kunden Bereich: Aktiv")
    if (normalized[matchEnd] === ':') return false;

    const firstLower = words[0].toLowerCase().replace(/[.,]/g, '');
    if (
      KNOWN_SINGLE_NAMES.has(firstLower) ||
      firstLower in MOBILE_E_NAMES ||
      firstLower in MASCULINE_GENITIVE_FIRST_NAMES ||
      firstLower in FEMININE_GENITIVE_FIRST_NAMES
    ) {
      return true;
    }

    // Contains noble/surname particle or apostrophe/Mc/Mac prefix
    if (
      words.some(
        (w, idx) =>
          (idx > 0 && NAME_PARTICLES.has(w.toLowerCase())) ||
          /^(?:O['’]\p{Lu}|Mc\p{Lu}|Mac\p{Lu})/u.test(w),
      )
    ) {
      return true;
    }

    // Strong surname morphology on final word or coordinated Slavic oblique case endings
    const lastWord = words[words.length - 1];
    if (surnameMorphRegex.test(lastWord) || hasSlavicObliquePairMorphology(words)) {
      return true;
    }

    // Preceded by explicit person-role label, greeting, or coordinated conjunction after a PERSON
    const beforeSlice = normalized.slice(Math.max(0, matchStart - 40), matchStart);
    if (personContextBeforeRegex.test(beforeSlice) || isCoordinatedPersonPair(matchStart)) {
      return true;
    }

    return false;
  };

  for (const m of normalized.matchAll(personHonRegex)) {
    if (m.index !== undefined) {
      recordPersonMatch(m.index, m.index + m[0].length);
    }
  }

  const pendingPairCandidates: Array<{ words: string[]; startPos: number; endPos: number }> = [];
  for (const m of normalized.matchAll(pairRegex)) {
    if (m.index !== undefined) {
      const candidateWords = m[0].split(/[ \t]+/);
      let trimStartCount = 0;
      while (candidateWords.length - trimStartCount >= 2) {
        const firstLower = candidateWords[trimStartCount].toLowerCase().replace(/[.,]/g, '');
        if (
          EXCLUDED_NAME_WORDS.has(firstLower) ||
          TEMPORAL_STOP_WORDS.has(firstLower) ||
          MEDICAL_SPECIALTY_REGEX.test(firstLower)
        ) {
          trimStartCount++;
        } else {
          break;
        }
      }

      const trimmedWords = candidateWords.slice(trimStartCount);
      if (trimmedWords.length < 2) continue;

      const trimmedText = trimmedWords.join(' ');
      const trimOffset = trimStartCount > 0 ? m[0].indexOf(trimmedText) : 0;
      const startPos = m.index + trimOffset;
      const endPos = startPos + trimmedText.length;
      const lowerVal = trimmedText.toLowerCase();
      const nonParticleWords = filterNonParticleWords(trimmedWords);
      const isExcluded =
        INTERNATIONAL_CITIES.some((c) => c.toLowerCase() === lowerVal) ||
        nonParticleWords.some(
          (w) =>
            EXCLUDED_NAME_WORDS.has(w) ||
            TEMPORAL_STOP_WORDS.has(w) ||
            MEDICAL_SPECIALTY_REGEX.test(w),
        );
      if (isExcluded) continue;

      if (hasStructuralPersonEvidence(trimmedWords, startPos, endPos)) {
        recordPersonMatch(startPos, endPos);
      } else if (normalized[endPos] !== ':') {
        pendingPairCandidates.push({ words: trimmedWords, startPos, endPos });
      }
    }
  }

  const isLowercaseEnglishNonName = (words: string[]): boolean => {
    if (words.length < 2) return false;
    const firstLower = words[0];
    const hasKnownGivenName =
      KNOWN_SINGLE_NAMES.has(firstLower) ||
      firstLower in MOBILE_E_NAMES ||
      firstLower in MASCULINE_GENITIVE_FIRST_NAMES ||
      firstLower in FEMININE_GENITIVE_FIRST_NAMES;
    if (hasKnownGivenName) return false;

    const abstractOrParticipialRegex =
      /(?:tion|sion|ment|ness|ity|ive|ous|able|ible|ful|less|ical|ize|ise|ing)$/i;
    if (words.some((w) => w.length >= 5 && abstractOrParticipialRegex.test(w))) {
      return true;
    }

    // 3+ word all-lowercase English phrases after for/with/from without a known given name
    if (words.length >= 3) {
      return true;
    }

    // Participial modifier in position 0 (e.g., "cached requests", "encrypted payloads")
    if (firstLower.length >= 6 && firstLower.endsWith('ed')) {
      return true;
    }

    // Plural common noun in position 1 (e.g., "cached requests", "pending invoices")
    const secondLower = words[1];
    if (secondLower.length >= 5 && /(?:ts|ds|es|ks|ps|rs|ls|ns|gs|ms)$/i.test(secondLower)) {
      return true;
    }

    return false;
  };

  const lowercasePronounConjunctionGuard = new Set([
    'to',
    'ta',
    'ten',
    'te',
    'tę',
    'tą',
    'tej',
    'tym',
    'tego',
    'tych',
    'temu',
    'tam',
    'taki',
    'taka',
    'takie',
    'że',
    'żeby',
    'czy',
    'ale',
    'lecz',
    'więc',
    'gdy',
    'gdyż',
    'ponieważ',
    'bo',
    'jeśli',
    'jeżeli',
    'choć',
    'chociaż',
    'jak',
    'jaki',
    'jaka',
    'jakie',
    'kto',
    'co',
    'gdzie',
    'kiedy',
    'nie',
    'tak',
    'już',
    'też',
    'także',
    'tylko',
    'nawet',
    'jeszcze',
    'może',
    'jest',
    'są',
    'był',
    'była',
    'było',
    'były',
    'będzie',
    'ma',
    'mają',
    'niech',
    'on',
    'ona',
    'ono',
    'oni',
    'one',
    'ich',
    'im',
    'go',
    'ją',
    'je',
    'mu',
    'jej',
    'mi',
    'ci',
    'się',
    'sobie',
    'swój',
    'swoja',
    'swoje',
    'nasz',
    'wasz',
    'mój',
    'twój',
  ]);

  const tryAddPrepositionPersonMatch = (
    fullMatch: string,
    capturedGroup: string,
    matchIndex: number,
    filterParticles: boolean,
    isLowercaseEnglish = false,
    isLowercasePreposition = false,
  ): void => {
    const candidateWords = capturedGroup.split(/[ \t]+/);
    if (isLowercasePreposition && candidateWords.length >= 2) {
      const secondLower = candidateWords[1].toLowerCase().replace(/[.,]/g, '');
      if (lowercasePronounConjunctionGuard.has(secondLower)) {
        return;
      }
    }
    while (candidateWords.length > 1) {
      const lastWord = candidateWords[candidateWords.length - 1].toLowerCase().replace(/[.,]/g, '');
      if (TEMPORAL_STOP_WORDS.has(lastWord) || EXCLUDED_NAME_WORDS.has(lastWord)) {
        candidateWords.pop();
      } else {
        break;
      }
    }
    if (candidateWords.length === 0) return;

    const candidateVal = candidateWords.join(' ');
    const lowerVal = candidateVal.toLowerCase();
    const words = candidateWords.map((w) => w.toLowerCase().replace(/[.,]/g, ''));
    const checkWords =
      filterParticles && candidateWords.length > 1 ? filterNonParticleWords(candidateWords) : words;
    const isCityOrExcluded =
      INTERNATIONAL_CITIES.some((c) => c.toLowerCase() === lowerVal) ||
      EXCLUDED_NAME_WORDS.has(lowerVal) ||
      TEMPORAL_STOP_WORDS.has(lowerVal) ||
      MEDICAL_SPECIALTY_REGEX.test(lowerVal) ||
      checkWords.some(
        (w) =>
          EXCLUDED_NAME_WORDS.has(w) ||
          TEMPORAL_STOP_WORDS.has(w) ||
          MEDICAL_SPECIALTY_REGEX.test(w),
      );
    if (isCityOrExcluded) return;

    if (words.length === 1 && !isValidSingleName(words[0])) {
      return;
    }

    if (isLowercaseEnglish && isLowercaseEnglishNonName(words)) {
      return;
    }

    const offset = fullMatch.lastIndexOf(capturedGroup);
    const nStart = matchIndex + offset;
    const nEnd = nStart + candidateVal.length;
    recordPersonMatch(nStart, nEnd);
  };

  for (const m of normalized.matchAll(personPrepRegex)) {
    if (m.index !== undefined && m[1]) {
      tryAddPrepositionPersonMatch(m[0], m[1], m.index, true, false);
    }
  }

  const lowercasePrepositionPatterns: Array<{ regex: RegExp; isEnglish: boolean }> = [
    {
      regex:
        /(?<![\p{L}\p{N}])(?:[sS]potkanie z|[rR]ozmowa z|[zZ]|[zZ]e|[dD]la|[oO]d)[ \t]+([a-ząćęłńóśźż]{2,}(?:-[a-ząćęłńóśźż]{2,})*(?:[ \t]+[a-ząćęłńóśźż]{2,}(?:-[a-ząćęłńóśźż]{2,})*){0,2})(?!\p{L})/gu,
      isEnglish: false,
    },
    {
      regex:
        /(?<![\p{L}\p{N}])(?:[tT]reffen mit|[mM]it|[bB]ei|[fF]ür|[vV]on)[ \t]+([a-zäöüß]{2,}(?:-[a-zäöüß]{2,})*(?:[ \t]+[a-zäöüß]{2,}(?:-[a-zäöüß]{2,})*){0,2})(?!\p{L})/gu,
      isEnglish: false,
    },
    {
      regex:
        /(?<![\p{L}\p{N}])(?:[rR]endez-vous avec|[aA]vec|[pP]our|[dD]e)[ \t]+([a-zàâçéèêëîïôûùüÿñæœ]{2,}(?:-[a-zàâçéèêëîïôûùüÿñæœ]{2,})*(?:[ \t]+[a-zàâçéèêëîïôûùüÿñæœ]{2,}(?:-[a-zàâçéèêëîïôûùüÿñæœ]{2,})*){0,2})(?!\p{L})/gu,
      isEnglish: false,
    },
    {
      regex:
        /(?<![\p{L}\p{N}])(?:[mM]eeting with|[wW]ith|[fF]or|[fF]rom)[ \t]+([a-z]{2,}(?:-[a-z]{2,})*(?:[ \t]+[a-z]{2,}(?:-[a-z]{2,})*){0,2})(?!\p{L})/gu,
      isEnglish: true,
    },
  ];

  for (const { regex, isEnglish } of lowercasePrepositionPatterns) {
    for (const m of normalized.matchAll(regex)) {
      if (m.index !== undefined && m[1]) {
        tryAddPrepositionPersonMatch(m[0], m[1], m.index, false, isEnglish, true);
      }
    }
  }

  // Initialed names: "FirstName L." backed by name evidence, person label, preposition, or adjacent contact/phone
  const nonNameAbbrevPrefixes = new Set([
    'vitamin',
    'type',
    'class',
    'grade',
    'section',
    'part',
    'phase',
    'annex',
    'option',
    'plan',
    'model',
    'series',
    'group',
    'figure',
    'table',
    'item',
    'point',
    'step',
    'team',
    'level',
    'tier',
    'zone',
    'block',
    'track',
    'line',
    'route',
    'version',
    'stage',
    'gate',
    'floor',
    'suite',
    'apt',
    'unit',
    'form',
    'appendix',
    'chapter',
    'article',
    'clause',
  ]);
  const initialedNameRegex = new RegExp(
    `${U_LEFT}(\\p{Lu}[\\p{Ll}]{1,24})[ \\t]+\\p{Lu}\\.(?!\\p{L})`,
    'gu',
  );
  const contactSpansNorm = matches
    .filter((m) => m.type === 'PHONE' || m.type === 'EMAIL')
    .map((m) => ({ start: m.startIndex, end: m.endIndex }));

  for (const m of normalized.matchAll(initialedNameRegex)) {
    if (m.index === undefined || !m[1]) continue;
    const firstLower = m[1].toLowerCase();
    if (
      EXCLUDED_NAME_WORDS.has(firstLower) ||
      TEMPORAL_STOP_WORDS.has(firstLower) ||
      MEDICAL_SPECIALTY_REGEX.test(firstLower) ||
      nonNameAbbrevPrefixes.has(firstLower) ||
      INTERNATIONAL_CITIES.some((c) => c.toLowerCase() === firstLower)
    ) {
      continue;
    }

    const nStart = m.index;
    const nEnd = m.index + m[0].length;
    const origSpan = toOrigSpan(nStart, nEnd);
    if (!origSpan) continue;

    const isKnownFirst =
      KNOWN_SINGLE_NAMES.has(firstLower) ||
      firstLower in MOBILE_E_NAMES ||
      firstLower in MASCULINE_GENITIVE_FIRST_NAMES ||
      firstLower in FEMININE_GENITIVE_FIRST_NAMES;
    const beforeSlice = normalized.slice(Math.max(0, nStart - 40), nStart);
    const hasLabelOrPrep =
      personContextBeforeRegex.test(beforeSlice) ||
      new RegExp(`${U_LEFT}(?:${prepPattern})[ \\t]+$`, 'iu').test(beforeSlice);

    // Adjacent PHONE or EMAIL on the same line within +-40 characters
    const hasAdjacentContact = contactSpansNorm.some((cs) => {
      const dist =
        cs.start >= origSpan.endIndex
          ? cs.start - origSpan.endIndex
          : origSpan.startIndex >= cs.end
            ? origSpan.startIndex - cs.end
            : 0;
      if (dist > 40) return false;
      const between =
        cs.start >= origSpan.endIndex
          ? text.slice(origSpan.endIndex, cs.start)
          : text.slice(cs.end, origSpan.startIndex);
      return !/[\r\n]/.test(between);
    });

    if (isKnownFirst || hasLabelOrPrep || hasAdjacentContact) {
      recordPersonMatch(nStart, nEnd);
    }
  }

  // Propagate coordinated-list PERSON evidence (e.g. "Call X, Y, Z and Z") to a fixed point
  if (pendingPairCandidates.length > 0) {
    let added = true;
    while (added) {
      added = false;
      for (let i = pendingPairCandidates.length - 1; i >= 0; i--) {
        const cand = pendingPairCandidates[i];
        if (isCoordinatedPersonPair(cand.startPos)) {
          if (recordPersonMatch(cand.startPos, cand.endPos)) {
            added = true;
          }
          pendingPairCandidates.splice(i, 1);
        }
      }
    }
  }

  matches.push(...initialPersonMatches);

  const discoveredNames = new Set<string>();
  for (const pm of initialPersonMatches) {
    const normVal = normalizeForMatching(pm.value).normalized;
    discoveredNames.add(normVal);
    const bareName = normVal
      .replace(
        /^(?:(?:Mr\.|Mrs\.|Ms\.|Dr\.|Prof\.|Pan|Pani|Pana|Panią|dr|dr\.|mec\.|mec|Herr|Herrn|Frau|M\.|Mme\.|Mme)\s+)+/i,
        '',
      )
      .trim();
    if (bareName.includes(' ')) {
      discoveredNames.add(bareName);
    }
  }

  for (const name of discoveredNames) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const nameRegex = new RegExp(`${U_LEFT}${escaped}${U_RIGHT}`, 'giu');
    for (const nm of normalized.matchAll(nameRegex)) {
      if (nm.index !== undefined) {
        const span = toOrigSpan(nm.index, nm.index + nm[0].length);
        if (!span) continue;
        const alreadyMatched = matches.some(
          (existing) => span.startIndex < existing.endIndex && span.endIndex > existing.startIndex,
        );
        if (!alreadyMatched) {
          matches.push({ type: 'PERSON', ...span });
        }
      }
    }
  }

  // 9. ADDRESS (Priority 9)
  const geoCityPrep = '(?:an[ \\t]+der|in[ \\t]+der|vor[ \\t]+de[mr]|ob[ \\t]+der|am|im|bei|auf)';
  const cityPattern = `${U_LEFT}(?:${INTERNATIONAL_CITIES.join('|')})(?!\\p{L})`;

  const streetPrefixWords = [
    'ul\\.',
    'ulica',
    'al\\.',
    'aleja',
    'pl\\.',
    'plac',
    'os\\.',
    'rue',
    'bd',
    'boulevard',
    'avenue',
    'av\\.',
    'straße',
    'strasse',
    'str\\.',
    'weg',
    'platz',
    'st\\.',
    'street',
    'ave\\.',
    'rd\\.',
    'road',
    'blvd\\.',
  ];

  const streetPrefixes = streetPrefixWords
    .map((w) => `[${w[0].toLowerCase()}${w[0].toUpperCase()}]${w.slice(1)}`)
    .join('|');

  const streetPostfixWords = [
    'Street',
    'St\\.?',
    'Avenue',
    'Ave\\.?',
    'Road',
    'Rd\\.?',
    'Boulevard',
    'Blvd\\.?',
    'Drive',
    'Dr\\.?',
    'Terrace',
    'Way',
    'Lane',
    'Ln\\.?',
    'Court',
    'Ct\\.?',
    'Place',
    'Pl\\.?',
    'Parkway',
    'Pkwy\\.?',
    'Circle',
    'Cir\\.?',
    'Straße',
    'Strasse',
    'Str\\.',
    'Allee',
    'Weg',
    'Platz',
    'Ring',
    'Gasse',
    'Damm',
    'Ufer',
    'Chaussee',
  ];
  const streetPostfixes = streetPostfixWords.join('|');

  const postalCitySuffix = `(?:[ \\t]*,[ \\t]*(?:\\d{2}-\\d{3}|\\d{4,5})[ \\t]+\\p{Lu}[\\p{L}'-]+(?:[ \\t]+(?:${geoCityPrep}[ \\t]+)?\\p{Lu}[\\p{L}'-]+){0,2})?`;
  const usUnitSuffix =
    '(?:[ \\t]*,[ \\t]*(?:Apt|Apartment|Suite|Ste|Unit|#)\\.?[ \\t]+[A-Za-z0-9-]+)?';
  const usCityStateZip =
    "(?:[ \\t]*,[ \\t]*\\p{Lu}[\\p{L}'-]+(?:[ \\t]+\\p{Lu}[\\p{L}'-]+){0,2}[ \\t]*,[ \\t]*[A-Z]{2}[ \\t]+\\d{5}(?:-\\d{4})?)";

  const germanCompoundStreetPattern = `${U_LEFT}(?:[a-zA-ZäöüÄÖÜß]+(?:straße|strasse|str\\.)|\\p{Lu}[\\p{L}äöüÄÖÜß-]+(?:allee|weg|platz|ring|gasse|damm|ufer|chaussee))[ \\t]+\\d+[a-zA-Z]?(?:[/-]\\d+[a-zA-Z]?)?${postalCitySuffix}${U_RIGHT}`;
  const usAddressPattern = `${U_LEFT}\\d+[a-zA-Z]?[ \\t]+\\p{Lu}[\\p{L}'-]+(?:[ \\t]+\\p{Lu}[\\p{L}'-]+){0,2}[ \\t]+(?:${streetPostfixes})${usUnitSuffix}${usCityStateZip}${U_RIGHT}`;
  const streetPattern1 = `${U_LEFT}(?:\\d+[a-zA-Z]?[ \\t,]+)?(?:${streetPrefixes})[ \\t]+(?:(?:de|d'|du|des|von|van|der|am)[ \\t]+)?\\p{Lu}[\\p{L}'-]+(?:[ \\t]+(?:(?:de|d'|du|des|von|van|der|am)[ \\t]+)?\\p{Lu}[\\p{L}'-]+){0,2}(?:[ \\t]+\\d+[a-zA-Z]?(?:[/-]\\d+[a-zA-Z]?)?)?${postalCitySuffix}${U_RIGHT}`;
  const streetPattern2 = `${U_LEFT}\\p{Lu}[\\p{L}'-]*(?:straße|strasse)${U_RIGHT}(?:[ \\t]+\\d+[a-zA-Z]?(?:[/-]\\d+[a-zA-Z]?)?)?${postalCitySuffix}${U_RIGHT}`;
  const streetPattern3 = `${U_LEFT}\\p{Lu}[\\p{L}'-]+(?:[ \\t]+\\p{Lu}[\\p{L}'-]+)?[ \\t]+(?:${streetPostfixes})(?:[ \\t]+\\d+[a-zA-Z]?(?:[/-]\\d+[a-zA-Z]?)?)?${postalCitySuffix}${U_RIGHT}`;
  const streetPattern4 = `${U_LEFT}\\d+[ \\t]+\\p{Lu}[\\p{L}'-]+(?:[ \\t]+\\p{Lu}[\\p{L}'-]+){0,2}[ \\t]+(?:${streetPostfixes})${postalCitySuffix}${U_RIGHT}`;

  const addressRegex = new RegExp(
    `(?:${usAddressPattern}|${germanCompoundStreetPattern}|${streetPattern1}|${streetPattern2}|${streetPattern4}|${streetPattern3}|${cityPattern})`,
    'gu',
  );

  const addressSpans: Array<{ startIndex: number; endIndex: number }> = [];
  for (const m of normalized.matchAll(addressRegex)) {
    if (m.index !== undefined) {
      const span = toOrigSpan(m.index, m.index + m[0].length);
      if (span) {
        addressSpans.push({ startIndex: span.startIndex, endIndex: span.endIndex });
        matches.push({ type: 'ADDRESS', ...span });
      }
    }
  }

  // Drop PERSON candidates strictly wrapped inside a broader ADDRESS span (e.g. multi-word cities after postal code)
  if (addressSpans.length > 0) {
    for (let i = matches.length - 1; i >= 0; i--) {
      const entry = matches[i];
      if (entry.type !== 'PERSON') continue;
      const wrappedByAddress = addressSpans.some(
        (addr) =>
          addr.startIndex <= entry.startIndex &&
          addr.endIndex >= entry.endIndex &&
          (addr.startIndex < entry.startIndex || addr.endIndex > entry.endIndex),
      );
      if (wrappedByAddress) {
        matches.splice(i, 1);
      }
    }
  }

  // Tier 3: Context-Aware Generic Matcher
  // Scan candidate 6-16 character alphanumeric tokens within +-30 chars of trigger keywords
  const candidateIdRegex = /(?<![\p{L}\p{N}])[A-Za-z0-9\-_]{6,16}(?![\p{L}\p{N}])/gu;
  const healthContextKeywords =
    /\b(?:polis(?:a|y|ie|ę|ą)|ubezpieczenie|ubezpieczenia|ubezpieczeniowa|ubezpieczeniowej|versichert|versicherung|polizze|krankenkasse|insurance|policy|health\s+card|recep(?:t\p{L}*|cie)|szpital\p{L}*)\b/iu;
  const nationalContextKeywords =
    /\b(?:dowód|dowodu|ausweis|personalausweis|reisepass|paszport|national\s+id|citizen\s+id|id\s+card|identity\s+card|steuer)\b/iu;
  const customerContextKeywords =
    /\b(?:kundennummer|kd-?nr|vertragsnummer|policennummer|versicherungsscheinnummer|aktenzeichen|vorgangsnummer|geschäftszeichen|nr\.?\s+klienta|numer\s+klienta|numer\s+umowy|nr\.?\s+umowy|nr\.?\s+sprawy|sygnatura\s+akt|mitgliedsnummer|auftragsnummer|rechnungsnummer|customer\s+id|customer\s+no|client\s+id|contract\s+number|case\s+id|account\s+number|member\s+id|subscriber\s+id)\b/iu;

  for (const m of normalized.matchAll(candidateIdRegex)) {
    if (m.index !== undefined) {
      const val = m[0];
      if (!/\d/.test(val)) continue;

      const span = toOrigSpan(m.index, m.index + val.length);
      if (!span) continue;

      const windowStart = Math.max(0, m.index - 30);
      const windowEnd = Math.min(normalized.length, m.index + val.length + 30);
      const windowText = normalized.substring(windowStart, windowEnd);

      let targetType: PIIType | null = null;
      if (healthContextKeywords.test(windowText)) {
        targetType = 'HEALTH_DATA';
      } else if (nationalContextKeywords.test(windowText)) {
        targetType = 'NATIONAL_ID';
      } else if (
        customerContextKeywords.test(windowText) &&
        !isExcludedCustomerIdCandidate(val, normalized, m.index, m.index + val.length)
      ) {
        targetType = 'CUSTOMER_ID';
      }

      if (!targetType) continue;

      // Skip if an existing equal/higher-priority match overlaps, or if an existing match
      // strictly wraps a larger span (e.g., "+48601234567" or "100000 PLN") or is an explicit phone cue.
      const beforeSlice = normalized.slice(Math.max(0, m.index - 16), m.index);
      const hasExplicitPhoneCue = /\b(?:phone|tel|telefon|mobile|handy|fax)\s*[:#-]?\s*$/iu.test(
        beforeSlice,
      );
      const alreadyMatched = matches.some(
        (existing) =>
          span.startIndex < existing.endIndex &&
          span.endIndex > existing.startIndex &&
          (CATEGORY_PRIORITY[existing.type] <= CATEGORY_PRIORITY[targetType] ||
            (existing.startIndex <= span.startIndex &&
              existing.endIndex >= span.endIndex &&
              (existing.startIndex < span.startIndex ||
                existing.endIndex > span.endIndex ||
                (existing.type === 'PHONE' && hasExplicitPhoneCue)))),
      );
      if (alreadyMatched) continue;

      matches.push({ type: targetType, ...span });
    }
  }

  return matches;
}

/**
 * Resolves overlaps, deduplicates normalized entities, and executes Right-to-Left substitution.
 */
export function processMatches(text: string, rawMatches: RawMatch[]): SanitizationResult {
  const nonOverlapping = resolveOverlaps(rawMatches);

  const entityToToken = new Map<string, string>();
  const typeCounters: Record<string, number> = {};
  const tokens: PIITokenMap[] = [];

  // Collect literal [TYPE_N] substrings already present in text to avoid token collisions
  const reservedTokens = new Set<string>();
  const literalTokenPattern = new RegExp(TOKEN_PATTERN.source, TOKEN_PATTERN.flags);
  for (const m of text.matchAll(literalTokenPattern)) {
    reservedTokens.add(m[0].normalize('NFKC'));
  }

  // Assign tokens in reading order (ascending startIndex) for consistent numbering
  const matchesInOrder = [...nonOverlapping].sort((a, b) => a.startIndex - b.startIndex);

  for (const match of matchesInOrder) {
    const normalizedValue = normalizeForMatching(match.value).normalized.trim().toLowerCase();
    const normalizedKey = `${match.type}:${normalizedValue}`;
    let assignedToken = entityToToken.get(normalizedKey);

    if (!assignedToken) {
      let nextCounter = (typeCounters[match.type] || 0) + 1;
      while (reservedTokens.has(`[${match.type}_${nextCounter}]`)) {
        nextCounter++;
      }
      typeCounters[match.type] = nextCounter;
      assignedToken = `[${match.type}_${nextCounter}]`;
      reservedTokens.add(assignedToken);
      entityToToken.set(normalizedKey, assignedToken);
    }

    tokens.push({
      token: assignedToken,
      type: match.type,
      originalValue: match.value,
      startIndex: match.startIndex,
      endIndex: match.endIndex,
    });
  }

  // Sort descending by startIndex for safe Right-to-Left string substitution
  const rtlTokens = [...tokens].sort((a, b) => b.startIndex - a.startIndex);

  let sanitized = text;
  for (const item of rtlTokens) {
    sanitized =
      sanitized.substring(0, item.startIndex) + item.token + sanitized.substring(item.endIndex);
  }

  return {
    sanitizedText: sanitized,
    tokenCount: tokens.length,
    tokens,
    timestamp: new Date().toISOString(),
    riskLevel: calculateRisk(
      tokens.length,
      tokens.map((t) => t.type),
    ),
  };
}

/**
 * Synchronously masks sensitive information using the deterministic 3-tier NER engine.
 * Normalizes input to NFC prior to matching and performs Right-to-Left substitution.
 */
export function maskDeterministicPii(text: string): SanitizationResult {
  const normalizedText = text.normalize('NFC');
  const rawMatches = collectDeterministicMatches(normalizedText);
  return processMatches(normalizedText, rawMatches);
}

/**
 * Client preview helper returning detected PII tokens, risk level, and sanitized text
 * using the authoritative shared deterministic PII detection engine.
 */
export function detectClientTokens(text: string): {
  tokens: PIITokenMap[];
  riskLevel: RiskLevel;
  sanitizedText: string;
} {
  const result = maskDeterministicPii(text);
  return {
    tokens: result.tokens,
    riskLevel: result.riskLevel,
    sanitizedText: result.sanitizedText,
  };
}
