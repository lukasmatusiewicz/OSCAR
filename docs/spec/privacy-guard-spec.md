# OSCAR Privacy Guard Engine Specification

## 1. Purpose & Security Mandate
The **Privacy Guard Engine** is the foundational security boundary of OSCAR. It guarantees that sensitive personally identifiable information (PII) and credentials never leave the local application environment when prompts are transmitted to external AI providers.

The engine executes locally on the server gateway as a pure, deterministic, zero-network module.

---

## 2. Deterministic Algorithmic + Regex Multilingual Privacy Architecture

The Privacy Guard is a **deterministic algorithmic + regex NER engine** with multilingual (PL/DE/EN) morphological lemmatization, high-entropy checksum verification, and context-anchored proximity matchers, plus an optional Tier-2 ML extension point (`maskAsync`, currently unused in production routes):

```mermaid
flowchart TD
    Input["Confidential Text Input"] --> Split{"Deterministic 3-Tier Detection Pipeline"}
    
    subgraph Tier1["Tier 1: High-Entropy, Checksum & Structured Patterns"]
        TK["SECRET_KEY (Rank: 1)<br/>API Keys, JWTs, Bearer, Cloud PATs"]
        TI["IBAN (Rank: 2)<br/>SEPA Bank Accounts (24-34 chars, Mod-97)"]
        TN["NATIONAL_ID (Rank: 3)<br/>PESEL (Checksum), Steuer-ID, US SSN"]
        TH["HEALTH_DATA (Rank: 4)<br/>KVNR, ICD-10, Clinical Morphology, Labs & Rx"]
        TCID["CUSTOMER_ID (Rank: 5)<br/>Customer, Contract, Case & Account IDs"]
        TE["EMAIL (Rank: 6)<br/>RFC 5322 Standard Mailboxes"]
        TP["PHONE (Rank: 7)<br/>libphonenumber-js (PL/DE/US/GB + E.164) & Guarded Regex"]
    end

    subgraph Tier2["Tier 2: Deterministic Linguistic & Morphological NER (PL/DE/EN)"]
        TM["AMOUNT_MONEY (Rank: 8)<br/>Currencies & Multipliers (50k zł, 1.5 mln EUR)"]
        TR["PERSON (Rank: 9)<br/>Multilingual Names (Morphological Lemmatization across EN, PL, DE, FR)"]
        TA["ADDRESS (Rank: 10)<br/>Street Prefixes (ul., al., pl., rue, St., Straße) & International Cities"]
        Ext["Optional Tier-2 ML Extension Point (maskAsync)<br/>(Currently unused in production routes; falls back to deterministic engine)"]
    end

    subgraph Tier3["Tier 3: Context-Aware Generic Matcher"]
        TC["Contextual Card, Policy & Customer Scanner<br/>(6-16 alphanumeric chars near triggers -> HEALTH_DATA [4], NATIONAL_ID [3], or CUSTOMER_ID [5])"]
    end

    Split --> Tier1
    Split --> Tier2
    Split --> Tier3
    
    Tier1 --> Overlap["Priority Overlap Resolver<br/>(Ascending Rank: 1 < 2 < 3 < 4 < 5 < 6 < 7 < 8 < 9 < 10)"]
    Tier2 --> Overlap
    Tier3 --> Overlap
    Overlap --> Dedupe["Cross-Entity Deduplication Map"]
    Dedupe --> RTL["Right-to-Left In-Place Masking"]
    RTL --> Output["Sanitized Payload + Ephemeral Token Dictionary"]
```

### 2.1 Architectural Tiers

#### Tier 1: High-Entropy, Checksum & Structured Patterns
Before any Tier 1–3 pattern runs, `normalizeForMatching(text)` applies Unicode `NFKC` normalization, strips invisible formatting characters (`\p{Cf}`, e.g. zero-width joiners/spaces), and folds Unicode decimal digits (`\p{Nd}`) to ASCII `0–9` while maintaining exact offset alignment for Right-to-Left substitution. All ECMAScript regular expressions execute in linear time (`< 5ms`, zero nested quantifiers / zero ReDoS) with explicit `gu` or `giu` flags (never inline `(?i)`).

Tier 1 matches structured credentials, government-issued/banking identifiers, and clinical/customer identifiers:
- **Secret & API Keys (`SECRET_KEY`, Priority Rank: 1):** Identifies AWS access keys (`AKIA`/`ASIA`), Slack tokens (`xox[baprs]-`), JWTs (`eyJ...`), OAuth Bearer tokens, GitHub personal access tokens (`ghp_`/`github_pat_`), Google API keys (`AIza...`), OpenAI/Anthropic keys (`sk-...`), and structured `key=value` / `secret: value` credential assignments.
- **Bank Account Numbers (`IBAN`, Priority Rank: 2):** Detects alphanumeric ISO 13616 International Bank Account Numbers across SEPA and international jurisdictions (e.g., `DE`, `PL`, `FR`, `GB`, `CH`, `NL`), verifying structure and optional grouping spaces with alphanumeric MOD-97 checksum validation.
- **National Identification Numbers (`NATIONAL_ID`, Priority Rank: 3):**
  - *Polish PESEL (11 digits):* Validated against the official statutory checksum formula:
    $$C = \left( 10 - \left( \sum_{i=1}^{10} w_i \cdot d_i \pmod{10} \right) \right) \pmod{10}$$
    using weight matrix $w = [1, 3, 7, 9, 1, 3, 7, 9, 1, 3]$. Strings passing formatting but failing the checksum are discarded to prevent false positives.
  - *German Steuer-ID / IdNr (11 digits):* Matches 11-digit fiscal identifiers with structural validation ensuring digit non-random distribution (one digit repeated 2 or 3 times, remainder unique).
  - *US Social Security Numbers (SSN):* Matches standard `\b\d{3}-\d{2}-\d{4}\b` with non-zero group/serial validations.
- **Health Identifiers & Prefix-Free Clinical Data (`HEALTH_DATA`, Priority Rank: 4):**
  Governed under **GDPR Article 9 ("Processing of special categories of personal data")**: zero transmission to third-party LLMs. Detection operates **without requiring trigger prefixes (`diagnoza:` / `diagnosis:`)** across five complementary sub-detectors:
  1. *German Krankenversichertennummer (KVNR):* Pattern match `\b[A-Z]\d{9}\b` (1 uppercase letter followed by 9 digits; pattern match only, no checksum validation claimed).
  2. *Validated `ICD-10` Diagnosis Codes:* Matches decimal diagnosis codes (`\b[A-TV-Z]\d{2}\.\d{1,2}[A-Z]?\b`, e.g., `E11.9`, `I10.0`, `C50.9`) standalone, and 3-character codes (`\b[A-TV-Z]\d{2}\b`) only when anchored in a clinical/ICD context (e.g., `ICD-10`, `diagnosis`, `diagnoza`, `rozpoznanie`, `Befund`, `Diagnose`, and inflected Polish clinical anchors such as `szpital*`, `klini(k*|c[ey]*)`, `pacjen(t*|ci*)`, `gabine(t*|cie)`, `oddzia[łl]*`, `recep(t*|cie)`). Rejects non-medical codes such as `Room B12`, `Autobahn A10`, `DIN A4`, and `v10.2`.
  3. *Multilingual (PL/DE/EN) Medical Morphology & Root Families (Prefix-Free):*
     - **Clinical specialties & practitioners:** Stem/suffix families including `-olog*`, `-iatr*`, `-path*`, `-chirurg*`, `-therapeut*`, `-oncolog*`, etc. across inflected PL/DE/EN forms (e.g., `onkolog*`, `kardiolog*`, `pediatr*`, `neurolog*`, `dermatolog*`, `psychiatr*`, `radiolog*`, `ginekolog*`, `urolog*`, `endokrynolog*`, `oncologist`, `cardiologist`, `pediatrician`, `Kardiologe`, `Onkologin`, `Neurologe`).
     - **Diagnostics, imaging & procedures:** Clinical modalities and procedure stems (`USG`, `RTG`, `EKG`, `EEG`, `EMG`, `MRI`, `CT`, `PET`, `biops*`, `endoskop*`, `kolonoskop*`, `mammograf*`, `tomograf*`, `radioterap*`, `chemioterap*`, `hospitaliz*`, `szczepion(k*|ce)`, and `operac*` when in medical context) plus routine lab/imaging diagnostics across PL/DE/EN.
     - **Clinical pathologies, everyday symptoms & conditions:** Broad PL/DE/EN pathology stems, clinical terms, and systemic everyday symptoms (`cukrzyc*`, `nadciśnien*`, `nowotw*`, `zapalen*`, `depresj*`, `zawał*`, `udar*`, `astm*`, `alergi*`, `anemi*`, `Hashimoto`, `endometrioz*`, `osteoporoz*`, `schizofreni*`, `migren*`, `arthritis`, `pneumonia`, `diabetes`, `hypertension`, `carcinoma`, `leukemia`, `Entzündung`, `Krebs`, `Diabetes`, `Bluthochdruck`, `Lungenentzündung`).
     - **Polish declension stem alternations:** Patterns explicitly cover Polish consonant and vowel alternations across inflected case and plural forms—including `ł/l` (`zawał/zawale`), `r/rz` (`udar/udarze`), `t/ci` (`ortodonta/ortodonci`, `terapeuta/terapeuci`), `st/ści` (`okulista/okuliści`, `dentysta/dentyści`, `internista/interniści`), `k/c` (`padaczka/padaczce`, `lekarka/lekarce`, `szczepionka/szczepionce`, `czerniak/czerniacy`), `g/dz` (`kardiolog/kardiolodzy`, `chirurg/chirurdzy`), `ś/ści` (`niewydolność/niewydolności`, `bezsenność/bezsenności`), and `ó/o` (`wrzód/wrzodzie`, `poród/porodzie`)—alongside inflected clinical context anchors (`szpital*`, `recep(t*|cie)`) in Tier 3 health-context matching (`healthContextKeywords`).
  4. *Quantitative Lab/Biomarker & Vital-Sign Patterns:* Biomarker tokens (`HbA1c`, `TSH`, `CRP`, `PSA`, `INR`, `eGFR`, `LDL`, `HDL`) paired with measurements or clinical units (`mg/dL`, `mmol/L`, `mIU/L`, `U/L`), and blood-pressure readings (`BP`, `RR`, `ciśnienie`, `Blutdruck` with `\d{2,3}/\d{2,3}(?:\s*mmHg)?`).
  5. *Clinical Pharmacology Dosage Patterns:* `<medication> <dose> (?:mg|mcg|µg|IU|ml)` guarded against food, culinary, and household nouns (`sugar`, `salt`, `caffeine`, `protein`, `water`, `milk`, `cukier`, `sól`, `kofeina`, `woda`, `mleko`, `Zucker`, `Salz`, `Koffein`, `Wasser`, `Milch`).
  6. *False-Positive Guardrails on Non-Medical Idioms:* Explicitly rejects everyday idioms and homographs in non-medical contexts, including `Cancer zodiac sign`, `znak zodiaku rak`, `zupa z raków`, `economic depression`, `depresja gospodarcza`, `zawał pracy` / `zawale pracy` (guarded across both `ł` and `l` stem forms), `computer virus`, `software bug`, `operacja bankowa`, `healthy margin`, and `zdrowy rozsądek`.
- **Customer, Contract, Case & Account Identifiers (`CUSTOMER_ID`, Priority Rank: 5):**
  - *Label-Anchored Multilingual Identifiers:* Captures alphanumeric/digit IDs following customer, client, contract, policy, case, member, order, invoice, and account labels across DE/PL/EN: `Kundennummer`, `Kd-Nr.`, `KdNr`, `Nr klienta`, `Numer klienta`, `Vertragsnummer`, `Vertrags-Nr.`, `Numer umowy`, `Nr umowy`, `Policennummer`, `Policen-Nr.`, `Versicherungsscheinnummer`, `Aktenzeichen`, `Vorgangsnummer`, `Geschäftszeichen`, `Nr sprawy`, `Sygnatura akt`, `Mitgliedsnummer`, `Auftragsnummer`, `Rechnungsnummer`, `Customer ID`, `Customer No`, `Client ID`, `Contract Number`, `Case ID`, `Account Number`, `Member ID`, `Subscriber ID`.
  - *Structured Prefixed Codes:* Captures structured codes prefixed with `KD-`, `CUST-`, `VN-`, `AZ-`, `CTR-`, `ACC-` followed by digits (e.g., `KD-482910`, `CUST-90312`, `VN-2026-4412`).
  - *Exclusions & Priority Non-Shadowing:* Rejects ISO dates (`YYYY-MM-DD`), clock times (`HH:MM`), and currency amounts. At Rank `5`, `CUSTOMER_ID` NEVER shadows `SECRET_KEY` (`1`), `IBAN` (`2`), `NATIONAL_ID` (`3`), or `HEALTH_DATA` (`4`), and preserves Tier 3 health-insurance classification (`HEALTH_DATA`) for health-policy contexts.
- **Email Addresses (`EMAIL`, Priority Rank: 6):** Comprehensive RFC 5322 standard matching for personal and enterprise mailboxes.
- **Phone Numbers (`PHONE`, Priority Rank: 7):** Combines `libphonenumber-js` (`findPhoneNumbersInText` across international E.164 and default national regions `PL`, `DE`, `US`, `GB`, validated via `hit.number.isValid()`) with a guarded ECMAScript regex fallback for formatted numbers (area code parentheses, hyphens, dots, and whitespace separators). Candidate spans matching ISO/dotted/slashed dates (`YYYY-MM-DD`, `DD.MM.YYYY`, `DD/MM/YYYY`) or immediately adjacent to currency/percentage tokens (`$`, `€`, `£`, `¥`, `%`, `PLN`, `EUR`, `USD`, `GBP`, `CHF`, `zł`, `złotych`, `euro`) are excluded to prevent false positives.

#### Tier 2: Deterministic Linguistic & Morphological NER (with Optional `maskAsync` ML Extension Point)
Tier 2 runs synchronously and deterministically in-memory within the Node.js process using **algorithmic + regex NER** and **multilingual (PL/DE/EN) morphological lemmatization** (`LinguisticNormalizer`), with **zero network calls**. An optional Tier-2 ML extension point (`maskAsync`) is exposed for future local NER model integration (currently unused in production routes):
- **Colloquial Monetary Amounts (`AMOUNT_MONEY`, Priority Rank: 8):**
  - *Multipliers & Magnitudes:* Captures shorthand numeric multipliers: `k`, `tys`, `tys.`, `mln`, `milionów`, `mld` (e.g., `50k`, `100 tys.`, `2.5 mln`, `10 milionów`).
  - *Currencies & Symbols:* Covers international currency ISO codes and symbols: `EUR`, `PLN`, `USD`, `CHF`, `zł`, `€`, `$`, `£`.
  - *Typo & Format Resilience:* Supports variations in whitespace, alternate thousand separators (dots, commas, non-breaking spaces), and flexible ordering (`50k zł`, `zł 50 000`, `1.5 mln EUR`, `100k USD`, `$450.00`).
- **Multilingual Person Names (`PERSON`, Priority Rank: 9):**
  - *Grammatical Inflection & Declined Cases:* Recognizes both nominative and inflected/declined case forms in inflected languages (e.g., Polish genitive/accusative/instrumental: *Jana Kowalskiego*, *Annie Nowak*, *Piotrem Wiśniewskim*; German dative/genitive; French accented names).
  - *Contextual Action Anchors:* Identifies names following relational prepositions and action verbs across English (`with`, `meeting`, `call`, `for`, `from`, `by`, `to`, `contact`, `assigned to`), Polish (`z`, `ze`, `spotkanie z`, `dla`, `od`), German (`mit`, `treffen mit`, `für`, `von`), and French (`avec`, `réunion avec`, `pour`, `de`).
  - *Honorific Titles:* Captures honorific prefixes: `Mr.`, `Ms.`, `Mrs.`, `Dr.`, `Prof.`, `Herr`, `Frau`, `Pan`, `Pani`, `M.`, `Mme.`
  - *Unicode Letter Properties:* Uses ECMAScript `\p{Lu}\p{Ll}+` with the `u` flag to preserve diacritics, accents, and umlauts across all European alphabets.
- **Address & Location Detection (`ADDRESS`, Priority Rank: 10):**
  - *International Cities & Urban Centers:* Deterministic city lexicon covering major business capitals and regional hubs (e.g., `New York`, `Kassel`, `Berlin`, `Paris`, `Warsaw`, `London`, `Zurich`, `Tokyo`, `Frankfurt`, `Munich`, `Vienna`, `Geneva`, `Brussels`, `Amsterdam`, `Krakow`, `Wrocław`, `Poznań`, `Gdańsk`).
  - *Street & Thoroughfare Prefixes:* Multi-language thoroughfare indicators (PL: `ul.`, `al.`, `pl.`; FR: `rue`, `avenue`, `bd`; EN: `St.`, `Street`, `Ave`, `Blvd`; DE: `Straße`, `Strasse`, `Str.`, `Weg`, `Platz`, `Gasse`).
- **Optional Tier-2 ML Extension Point (`maskAsync`):**
  - If an optional external/local ML NER provider is registered via `maskAsync` and fails to initialize, encounters a memory constraint, or exceeds its timeout budget, the system seamlessly falls back to the deterministic algorithmic + regex NER engine. Zero cleartext data is leaked.

> [!NOTE]
> **Tier-1 Local Detector Scope Limitation:** Because the active production detector is deterministic (algorithmic, checksum, `libphonenumber-js`, and regex/lemmatization heuristics without a statistical language model), lowercase or standalone first names without honorifics or relational context anchors may not be caught. An optional local ONNX ML NER tier (`maskAsync`) is planned for `v2.0` to improve recall on unanchored free-text entities.

#### Tier 3: Context-Aware Generic Matcher
Tier 3 serves as an adaptive safety net for unstandardized identifiers, policy numbers, customer/contract numbers, and member IDs:
- **Proximity Window Evaluation:** Identifies 6–16 alphanumeric characters occurring within a window of $\pm 30$ characters of designated trigger keywords.
- **Multilingual Trigger Lexicon & Routing:**
  - *Health & Insurance Triggers (`HEALTH_DATA`, Rank: 4):* Polish (*polisa*, *ubezpieczenie*, *recepta*, *pacjent*), German (*versicherung*, *polizze*, *krankenkasse*, *versichert*), English (*insurance*, *policy*, *health card*). Health-insurance contexts explicitly preserve `HEALTH_DATA` classification even when generic policy/card words appear nearby.
  - *Citizen & Identity Card Triggers (`NATIONAL_ID`, Rank: 3):* Polish (*dowód*), German (*ausweis*), English (*passport*, *national id*).
  - *Customer, Contract & Case Triggers (`CUSTOMER_ID`, Rank: 5):* Multilingual customer, client, contract, case, member, order, and account triggers (`kundennummer`, `kd-nr`, `vertragsnummer`, `aktenzeichen`, `nr klienta`, `numer umowy`, `nr sprawy`, `customer id`, `client id`, `contract`, `account`, `member id`, `case id`).
  - *Generic Neutral Triggers (`karta`, `numer`, `karte`, `nummer`, `card`, `number`, `id`):* Routed to `HEALTH_DATA` (4) if accompanied by medical/health-insurance context, `CUSTOMER_ID` (5) if accompanied by customer/contract/account context, or `NATIONAL_ID` (3) for identity/citizen context.

### 2.2 Priority Hierarchy & Ranking System (`CATEGORY_PRIORITY` 1..10 Ascending)

When candidate spans overlap, Privacy Guard resolves conflicts deterministically using the ascending priority rank (`1` = highest priority, `10` = lowest priority):

$$\text{Rank}(\text{SECRET\_KEY}: 1) < \text{Rank}(\text{IBAN}: 2) < \text{Rank}(\text{NATIONAL\_ID}: 3) < \text{Rank}(\text{HEALTH\_DATA}: 4) < \text{Rank}(\text{CUSTOMER\_ID}: 5) < \text{Rank}(\text{EMAIL}: 6) < \text{Rank}(\text{PHONE}: 7) < \text{Rank}(\text{AMOUNT\_MONEY}: 8) < \text{Rank}(\text{PERSON}: 9) < \text{Rank}(\text{ADDRESS}: 10)$$

All regular expressions adhere strictly to ECMAScript standard syntax and execute in bounded linear time (`< 5ms`, zero nested quantifiers). Explicit flags (`giu` or `gu`) are compiled programmatically—inline `(?i)` flag syntax is strictly forbidden to prevent fatal `SyntaxError` exceptions at runtime.

| Rank | PII Category | Token Identifier | RegExp / Detection Scope (ECMAScript Subset) | Flags | Example Matches |
| :---: | :--- | :--- | :--- | :--- | :--- |
| **1** | **SECRET_KEY** | `[SECRET_KEY_N]` | AWS (`AKIA`/`ASIA`), Slack (`xox[baprs]-`), JWT (`eyJ...`), Bearer, GitHub PAT (`ghp_`/`github_pat_`), Google (`AIza`), OpenAI/Anthropic (`sk-`), and `key=value` assignments | `giu` | `Bearer eyJhbGciOi...`, `api_key=demo_secret_1234567890` |
| **2** | **IBAN** | `[IBAN_N]` | `\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,4})?\b` (alphanumeric MOD-97 check) | `giu` | `DE89 3704 0044 0532 0130 00`, `GB29 NWBK 6016 1331 9268 19` |
| **3** | **NATIONAL_ID** | `[NATIONAL_ID_N]` | `\b\d{11}\b\|\b\d{3}-\d{2}-\d{4}\b` (with PESEL checksum / Steuer-ID / SSN validation) | `gu` | `90010112345` (valid PESEL), `03245678912` (Steuer-ID), `123-45-6789` (SSN) |
| **4** | **HEALTH_DATA** | `[HEALTH_DATA_N]` | `\b[A-Z]\d{9}\b` (KVNR pattern match) \| Validated `ICD-10` (`[A-TV-Z]\d{2}\.\d{1,2}[A-Z]?` or contextual `[A-TV-Z]\d{2}`) \| Prefix-free PL/DE/EN medical morphology (`-olog*`, `-iatr*`, diagnostics, pathologies) \| Lab biomarkers/vitals & guarded Rx dosages \| Tier 3 health-insurance proximity | `giu` / `gu` | `A123456789`, `E11.9`, `pediatra`, `USG`, `HbA1c 7.4%`, `RR 140/90 mmHg`, `Metformin 500 mg`, `polisa 83726194` |
| **5** | **CUSTOMER_ID** | `[CUSTOMER_ID_N]` | Label-anchored customer/contract/policy/case/member/account IDs (`Kundennummer`, `Nr klienta`, `Vertragsnummer`, `Aktenzeichen`, `Customer ID`, `Contract Number`, `Case ID`, `Account Number`, etc.) \| Prefixed codes `(?:KD\|CUST\|VN\|AZ\|CTR\|ACC)-\d[\w-]*` (rejecting ISO dates, times, currency amounts) | `giu` | `Kundennummer 482910`, `Nr umowy 2026/08/19`, `CUST-90312`, `AZ-44190` |
| **6** | **EMAIL** | `[EMAIL_N]` | `\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b` | `giu` | `contact@example.com`, `user@domain.co.uk` |
| **7** | **PHONE** | `[PHONE_N]` | `libphonenumber-js` (`findPhoneNumbersInText` across E.164 + `PL`/`DE`/`US`/`GB`, `isValid()`) + guarded regex fallback (excludes dates and currency/percentage-adjacent numbers) | `gu` | `+49 170 1234567`, `(030) 9876-5432`, `+1-800-555-0199` |
| **8** | **AMOUNT_MONEY** | `[AMOUNT_MONEY_N]` | `(?:\$\|€\|£\|\b(?:PLN\|EUR\|USD\|CHF\|zł))\s?\d+(?:[.,\s]\d+)*(?:\s?(?:k\|tys\.?\|mln\|milionów\|mld))?\|\b\d+(?:[.,\s]\d+)*(?:\s?(?:k\|tys\.?\|mln\|milionów\|mld))?\s?(?:€\|\$\|£\|\b(?:PLN\|EUR\|USD\|CHF\|zł)\b)` | `giu` | `15000 EUR`, `$450.00`, `50k zł`, `1.5 mln EUR`, `25 tys. PLN` |
| **9** | **PERSON** | `[PERSON_N]` | `(?:\b(?:Herr\|Frau\|Mr\.\|Ms\.\|Mrs\.\|Dr\.\|Prof\.\|Pan\|Pani\|M\.\|Mme\.)\s+\p{Lu}\p{Ll}+(?:\s+\p{Lu}\p{Ll}+)?)\|(?:(?<=\b(?:with\|meeting\|call\|for\|from\|by\|to\|contact\|assigned to\|z\|ze\|spotkanie z\|dla\|od\|mit\|treffen mit\|für\|von\|avec\|pour\|de)\s+)\p{Lu}\p{Ll}+(?:\s+\p{Lu}\p{Ll}+)+)` | `gu` | `Mr. John Doe`, `meeting Alice Newman`, `call Jürgen Müller`, `z Janem Kowalskim`, `mit Hans Schmidt` |
| **10** | **ADDRESS** | `[ADDRESS_N]` | `(?:\b(?:ul\.\|ulica\|al\.\|aleja\|pl\.\|plac\|rue\|avenue\|bd\|boulevard\|chemin\|St\.\|Street\|Ave\|Avenue\|Rd\|Road\|Blvd\|Straße\|Strasse\|Str\.\|Weg\|Platz\|Gasse)\s+\p{Lu}\p{Ll}+(?:\s+\p{Lu}?\p{Ll}+)*(?:\s+\d+[a-zA-Z]?(?:[/-]\d+)?)?)\|\b(?:New York\|Kassel\|Berlin\|Paris\|Warsaw\|London\|Zurich\|Tokyo\|Frankfurt\|Munich\|Vienna\|Geneva\|Brussels\|Amsterdam\|Krakow\|Wrocław\|Poznań\|Gdańsk)\b` | `giu` | `ul. Marszałkowska 126`, `Friedrichstraße 43`, `rue de Rivoli 14`, `New York`, `Kassel`, `Berlin` |

> [!NOTE]
> **Markdown Table Syntax Note:** Alternation pipes within the regex table are escaped with a backslash (`\|`) to prevent breaking Markdown table delimiters. In TypeScript code, use unescaped standard alternation pipes (`|`).

---

## 3. Masking Algorithm (Right-to-Left Substitution with Deduplication)

When replacing multiple substrings within a single text, replacing from left to right causes index shifts: modifying an earlier slice invalidates character offsets of every subsequent match.

To preserve absolute index validity without costly string rebuilds, the Privacy Guard:
1. Scans all candidate matches across Tier 1, Tier 2, and Tier 3.
2. Resolves overlapping candidate spans using the **Priority Hierarchy** (ascending rank wins: $1 \to 10$).
3. Deduplicates identical entity occurrences using a normalized entity-to-token map (`entityToToken: Map<string, string>`) so repeated entities receive identical tokens (`[PERSON_1]`, `[ADDRESS_1]`, `[NATIONAL_ID_1]`).
4. Sorts all resolved match instances in **descending order by `startIndex`** (Right-to-Left).
5. Slices and substitutes each token from back to front.

```mermaid
flowchart TD
    Raw["Raw Text Input"] --> Scan["Execute 3-Tier Multi-Category Matchers"]
    Scan --> Collect["Collect All Raw Matches (startIndex, endIndex, value, type)"]
    Collect --> Overlap["Priority-Ranked Overlap Resolution (1: SECRET_KEY -> 10: ADDRESS)"]
    Overlap --> Dedupe["Entity Deduplication (Normalize & Map repeated entities to same token)"]
    Dedupe --> Sort["Sort Descending by startIndex (Right-to-Left)"]
    Sort --> Splice["Splice Substrings from End to Beginning"]
    Splice --> Out["Emit SanitizedResult (sanitizedText, ephemeral tokenMap, riskLevel)"]
```

### TypeScript Implementation Blueprint:

```typescript
import { PIITokenMap, PIIType, SanitizationResult, RiskLevel } from '@oscar/shared';

interface RawMatch {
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

export class PrivacyGuard {
  /**
   * Masks sensitive information using Priority Overlap Resolution and Right-to-Left replacement.
   */
  public static mask(text: string): SanitizationResult {
    const rawMatches: RawMatch[] = this.collectAllMatches(text);
    const nonOverlapping = this.resolveOverlaps(rawMatches);

    // Entity deduplication map (normalized entity value -> assigned token)
    const entityToToken = new Map<string, string>();
    const typeCounters: Record<string, number> = {};
    const tokens: PIITokenMap[] = [];

    // Assign tokens in reading order (ascending startIndex) for consistent numbering
    const matchesInOrder = [...nonOverlapping].sort((a, b) => a.startIndex - b.startIndex);

    for (const match of matchesInOrder) {
      const normalizedKey = `${match.type}:${match.value.trim().toLowerCase()}`;
      let assignedToken = entityToToken.get(normalizedKey);

      if (!assignedToken) {
        typeCounters[match.type] = (typeCounters[match.type] || 0) + 1;
        assignedToken = `[${match.type}_${typeCounters[match.type]}]`;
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
        sanitized.substring(0, item.startIndex) +
        item.token +
        sanitized.substring(item.endIndex);
    }

    return {
      sanitizedText: sanitized,
      tokenCount: tokens.length,
      tokens, // In sequential order for audit and downstream processing
      timestamp: new Date().toISOString(),
      riskLevel: this.calculateRisk(tokens.length, tokens.map((t) => t.type)),
    };
  }

  /**
   * Priority-ranked overlap resolution:
   * Sorts matches primarily by priority rank ascending (1: SECRET_KEY down to 10: ADDRESS),
   * secondarily by startIndex ascending, tertiarily by span length descending.
   * Iterates through candidates and greedily accepts candidate spans that do not
   * intersect any already-accepted span (candidate.startIndex < accepted.endIndex && candidate.endIndex > accepted.startIndex).
   * Finally, sorts accepted matches by startIndex ascending for deterministic Right-to-Left substitution.
   */
  public static resolveOverlaps(matches: RawMatch[]): RawMatch[] {
    if (matches.length <= 1) return matches;

    // Sort: 1) Priority rank ascending (1 to 10), 2) startIndex ascending, 3) span length descending
    const candidates = [...matches].sort((a, b) => {
      const prioDiff = CATEGORY_PRIORITY[a.type] - CATEGORY_PRIORITY[b.type];
      if (prioDiff !== 0) return prioDiff;
      if (a.startIndex !== b.startIndex) return a.startIndex - b.startIndex;
      return (b.endIndex - b.startIndex) - (a.endIndex - a.startIndex);
    });

    const accepted: RawMatch[] = [];

    for (const candidate of candidates) {
      // Check if candidate intersects with any already accepted span
      const hasOverlap = accepted.some(
        (acc) => candidate.startIndex < acc.endIndex && candidate.endIndex > acc.startIndex,
      );

      if (!hasOverlap) {
        accepted.push(candidate);
      }
    }

    // Sort by startIndex ascending for reading order and subsequent RTL substitution
    return accepted.sort((a, b) => a.startIndex - b.startIndex);
  }

  public static calculateRisk(count: number, types: PIIType[]): RiskLevel {
    if (count === 0) return 'NONE';
    if (
      types.includes('SECRET_KEY') ||
      types.includes('IBAN') ||
      types.includes('NATIONAL_ID') ||
      types.includes('HEALTH_DATA')
    ) return 'HIGH';
    if (count >= 3) return 'HIGH';
    if (
      count === 2 ||
      types.includes('CUSTOMER_ID') ||
      types.includes('AMOUNT_MONEY') ||
      types.includes('ADDRESS')
    ) return 'MEDIUM';
    return 'LOW';
  }

  private static collectAllMatches(text: string): RawMatch[] {
    // Deterministic match collection across all 10 categories and Tier 1/2/3 detectors
    // ...
    return [];
  }
}
```

---

## 4. Recursive JSON Re-hydration Algorithm (Atomic Single-Pass Regex)

AI model inference returns a structured JSON payload conforming to `ExtractedTaskSchema`. This object contains the synthetic tokens injected during masking (e.g., `title: "Call [PERSON_1] regarding [AMOUNT_MONEY_1] at [ADDRESS_1]"`).

### 4.1 Invariance of Token Re-hydration

The re-hydration process guarantees mathematical and structural roundtrip invariance:

1. **Deterministic Reverse-Replacement Invariance:**
   $$\forall \text{ text } T,\quad \text{rehydrate}(\text{mask}(T).\text{sanitizedText}, \text{tokens}) \equiv T$$
   Every byte sequence redacted during the sanitization phase is deterministically restored to its original cleartext counterpart without loss or deviation.

2. **Atomic Single-Pass Invariance:**
   Re-hydration evaluates every token match in an atomic single sweep using `TOKEN_PATTERN`. This guarantees that:
   - **Prefix Collision Immunity:** `[ADDRESS_1]` can never collide with or partially corrupt `[ADDRESS_10]`.
   - **Cascaded Token Injection Immunity:** If an entity's `originalValue` contains literal text mimicking a synthetic token (e.g., notes mentioning `[EMAIL_1]`), it cannot trigger a secondary substitution because replacement is strictly single-pass.

```typescript
// Authoritative Token Pattern covering all 10 categories
export const TOKEN_PATTERN =
  /\[(?:SECRET_KEY|IBAN|NATIONAL_ID|HEALTH_DATA|CUSTOMER_ID|EMAIL|PHONE|AMOUNT_MONEY|PERSON|ADDRESS)_\d+\]/g;

/**
 * Recursively re-hydrates tokens in a parsed JSON structure using atomic single-pass regex replacement.
 * Applies Unicode NFKC normalization on token keys before lookup so visually equivalent token strings
 * resolve deterministically, while preserving original non-token text intact.
 * Accepts either an ephemeral Map<string, string> or an array of PIITokenMap records (e.g. from SanitizationResult.tokens).
 *
 * @param target Data structure returned from Gemini inference
 * @param tokenMapOrTokens Map linking token string (e.g. "[PERSON_1]") to cleartext original value OR array of PIITokenMap records
 */
export function rehydrate<T>(
  target: T,
  tokenMapOrTokens: Map<string, string> | PIITokenMap[]
): T {
  const rawEntries: Iterable<[string, string]> = Array.isArray(tokenMapOrTokens)
    ? tokenMapOrTokens.map((t) => [t.token.normalize('NFKC'), t.originalValue])
    : Array.from(tokenMapOrTokens.entries()).map(([k, v]) => [k.normalize('NFKC'), v]);
  const tokenMap = new Map<string, string>(rawEntries);

  // Base case 1: String primitive — atomic single-pass substitution with NFKC key normalization
  if (typeof target === 'string') {
    const pattern = new RegExp(TOKEN_PATTERN.source, TOKEN_PATTERN.flags);
    return target.replace(pattern, (match) => {
      return tokenMap.get(match.normalize('NFKC')) ?? match;
    }) as unknown as T;
  }

  // Base case 2: Array elements — recursive mapping
  if (Array.isArray(target)) {
    return target.map((item) => rehydrate(item, tokenMap)) as unknown as T;
  }

  // Base case 3: Nested object structures — recursive property walk
  if (target !== null && typeof target === 'object') {
    if (target instanceof Date) {
      return target;
    }
    const clone: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(target)) {
      clone[key] = rehydrate(value, tokenMap);
    }
    return clone as unknown as T;
  }

  // Base case 4: Non-string primitives (numbers, booleans, null, undefined)
  return target;
}
```

### 4.2 Smart Task Metadata Re-hydration & Synthesized Semantic Title Invariant

1. **Synthesized Semantic Title Invariant:**
   - Tasks emitted by the inference pipeline must ALWAYS possess an active, concise semantic title (e.g., "Schedule medical checkup with Dr. Weber", "Process payment for 50k zł").
   - Raw substrings, informal salutations ("Hey Alex..."), or conversational fragments are strictly forbidden from serving as task titles.
   - Masked titles are bound to $\le 120$ characters; post-rehydration expanded bounds allow $\le 250$ characters to absorb lengthened entities.

2. **Recursive Traversal of Smart Task Metadata:**
   - The `rehydrate<T>()` function recursively descends into structured task objects:
     * `target.title`: String re-hydrated in-place.
     * `target.summary`: Paragraph text re-hydrated in-place.
     * `target.subtasks`: Array of checklist objects re-hydrated in-place.
     * `target.location`: Nullable venue or city string re-hydrated in-place (e.g. `"[ADDRESS_1]" -> "Berlin"`).
     * `target.contactPerson`: Nullable contact string re-hydrated in-place (e.g. `"[PERSON_1]" -> "Anna Nowak"`).
     * `target.amount`: Nullable currency string re-hydrated in-place (e.g. `"[AMOUNT_MONEY_1]" -> "1,500 EUR"`).
     * `target.scheduledTime`: Nullable colloquial time string re-hydrated in-place (e.g. `"tomorrow at 14:00"`).
   - Any synthetic token present in any metadata field is replaced in an atomic single sweep with zero risk of cascading token injection.

---

## 5. Test Suite & Acceptance Criteria (Vitest Target: >= 95% Coverage)

The test suite located at `server/tests/privacy/PrivacyGuard.spec.ts` must execute against **Vitest** with 100% in-memory isolation (no network, no disk, execution time < 50ms).

### Mandatory Acceptance Tests:

1. **Deterministic Roundtrip Invariance:**
   $$\forall \text{ text},\quad \text{rehydrate}(\text{mask}(\text{text}).\text{sanitizedText}, \text{tokenMap}) \equiv \text{text}$$
2. **Atomic Re-hydration & Prefix Collision Proof:**
   A string containing both `[ADDRESS_1]` and `[ADDRESS_10]` must re-hydrate to their distinct original addresses without prefix mutation.
3. **Cascaded Injection Resistance:**
   If the original value of `[PERSON_1]` contains bracketed text resembling a token (`[EMAIL_1]`), atomic single-pass re-hydration must preserve `[EMAIL_1]` without second-pass substitution.
4. **Multilingual Person Name Recognition & Declension:**
   Names across Polish, German, French, and English in both nominative and declined forms (`Jürgen Müller`, `Janem Kowalskim`, `Annie Nowak`, `François Dupond`) must be detected and masked cleanly.
5. **Colloquial Amounts & Multipliers:**
   Amounts with multipliers (`50k zł`, `1.5 mln EUR`, `25 tys. PLN`, `100 USD`) must be recognized and sanitized as `[AMOUNT_MONEY_N]`.
6. **Address & City Recognition:**
   Physical locations with street prefixes (`ul. Marszałkowska 126`, `Friedrichstraße 43`, `rue de Rivoli 14`) and major international urban hubs (`New York`, `Kassel`, `Berlin`, `Warsaw`, `London`) must be identified and masked as `[ADDRESS_N]`.
7. **Algorithmic PESEL & National ID Checksum Tests:**
   Valid 11-digit PESEL strings must be masked as `[NATIONAL_ID_N]`; random 11-digit numbers with invalid checksums must be rejected. Valid German Steuer-ID and US SSN (`\d{3}-\d{2}-\d{4}`) must be masked as `[NATIONAL_ID_N]`.
8. **German KVNR & Generalized Prefix-Free `HEALTH_DATA` Masking:**
   - German health insurance numbers matching `\b[A-Z]\d{9}\b` must be classified and masked under `[HEALTH_DATA_N]` with `HIGH` risk designation (pattern match, no checksum claim).
   - Validated `ICD-10` decimal codes (`[A-TV-Z]\d{2}\.\d{1,2}[A-Z]?`) standalone and 3-character codes (`[A-TV-Z]\d{2}`) in clinical context must be masked as `[HEALTH_DATA_N]`, while non-medical codes (`Room B12`, `Autobahn A10`, `DIN A4`, `v10.2`) must NOT trigger.
   - Prefix-free multilingual (PL/DE/EN) medical specialties/practitioners, diagnostics/imaging/procedures, pathologies/conditions, lab/biomarker/vital-sign values, and guarded medication dosages must be detected without requiring trigger prefixes (`diagnoza:` / `diagnosis:`).
   - False-positive guardrails MUST reject everyday idioms and non-medical contexts (`Cancer zodiac sign`, `znak zodiaku rak`, `zupa z raków`, `economic depression`, `depresja gospodarcza`, `zawał pracy`, `computer virus`, `software bug`, `operacja bankowa`, `healthy margin`, `zdrowy rozsądek`, food/household nouns with `mg`/`ml`).
9. **`CUSTOMER_ID` Detection & Priority Non-Shadowing:**
   - Multilingual customer, client, contract, policy, case, member, order, invoice, and account identifiers (`Kundennummer`, `Nr klienta`, `Vertragsnummer`, `Aktenzeichen`, `Customer ID`, `Contract Number`, `Case ID`, `Account Number`, etc.) and prefixed codes (`KD-`, `CUST-`, `VN-`, `AZ-`, `CTR-`, `ACC-` with digits) must be masked as `[CUSTOMER_ID_N]` with `MEDIUM` single-token risk.
   - ISO dates (`YYYY-MM-DD`), times (`HH:MM`), and currency amounts must NOT be falsely matched as `CUSTOMER_ID`.
   - `CUSTOMER_ID` (Rank `5`) MUST NEVER shadow `SECRET_KEY` (`1`), `IBAN` (`2`), `NATIONAL_ID` (`3`), or `HEALTH_DATA` (`4`), and Tier 3 health-insurance triggers (*polisa*, *ubezpieczenie*, *versicherung*, *polizze*, *krankenkasse*, *insurance*, *policy*, *health card*, *recepta*) MUST continue to classify as `[HEALTH_DATA_N]`.
10. **Unseen-Domain Generalization & Linear-Time Execution:**
    - Verify generalization on unseen PL/DE/EN clinical specialties, pathologies, and customer/contract formats not explicitly enumerated in prompt examples, with bounded linear-time execution (`< 5ms`, zero ReDoS).
11. **Tier 3 Context-Aware Generic Matcher:**
    - Alphanumeric card or policy IDs of 6–16 characters within proximity (±30 characters) of keywords (*polisa*, *karta*, *ubezpieczenie*, *versichert*, *insurance*, *card*) must be masked under `[HEALTH_DATA_N]`, `[NATIONAL_ID_N]`, or `[CUSTOMER_ID_N]` according to context.
12. **Optional Tier-2 ML Extension (`maskAsync`) Fallback:**
    - When an optional Tier-2 ML provider registered via `maskAsync` is unavailable or times out, Privacy Guard falls back to the deterministic algorithmic + regex NER engine with 0% data leakage.
13. **Smart Task Metadata Re-hydration:**
    - Synthetic tokens placed within `location`, `contactPerson`, `amount`, and `scheduledTime` must be cleanly and atomically re-hydrated to their original cleartext values.
14. **Entity Deduplication Invariance:**
    - When an address, name, or ID appears multiple times in a single text, all occurrences must map to the same token index while preserving start/end coordinates.
15. **Priority Overlap Resolution Hierarchy:**
    - In compound strings with intersecting candidates, the hierarchy strictly enforces ascending rank `1..10`:
      `SECRET_KEY (1) < IBAN (2) < NATIONAL_ID (3) < HEALTH_DATA (4) < CUSTOMER_ID (5) < EMAIL (6) < PHONE (7) < AMOUNT_MONEY (8) < PERSON (9) < ADDRESS (10)`.
16. **Punctuation Boundaries & Formatting:**
    - Trailing periods, commas, and parentheses must not be swallowed into tokens.
17. **Coverage Guarantee:**
    - Statements, branches, functions, and lines in `server/src/privacy/` must meet or exceed **95% coverage** as reported by `@vitest/coverage-v8`.

### Test Hygiene & GitHub Push Protection Rule:

- **Never commit static secret-pattern literals** (even synthetic ones) anywhere in unit tests, integration tests, fixtures, or documentation. Patterns such as AWS access keys (`AKIA...` / `ASIA...`), Slack tokens (`xox[baprs]-...`), GitHub PATs (`ghp_...` / `github_pat_...`), OpenAI keys (`sk-...`), Google API keys (`AIza...`), JWTs (`eyJ...`), or PEM private key headers will trigger GitHub Push Protection and block pushes.
- **Always construct synthetic test tokens via runtime string concatenation** (e.g., `'AKIA' + 'IOSFODNN7EXAMPLE'`, `'xox' + 'b-...'`, `'ghp_' + '...'`, `'sk-' + '...'`, `'eyJ' + '...'`) so the full token is assembled only in memory during test execution.
