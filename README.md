# OSCAR — Orchestrated Secure Confidential Agent Runtime

> **A single-user Confidential Document Vault & Privacy Assistant featuring client-side AES-256-GCM encryption for PDF and EPUB documents, cross-device WebAuthn PRF / PBKDF2 key wrapping, local PII masking, Gemini structured-output extraction with a deterministic offline fallback, and an installable PWA manifest.**

[![Release](https://img.shields.io/badge/Release-v1.5%20(closing)-blue.svg)](package.json)
[![Architecture](https://img.shields.io/badge/Architecture-Spec--Driven-0A66C2.svg)](docs/spec/architecture.md)
[![Testing](https://img.shields.io/badge/Client%20Tests-331%20(41%20suites)-brightgreen.svg)](#verification--metrics)
[![Coverage](https://img.shields.io/badge/Coverage-Server%2095.46%25%20%7C%20Client%2090.03%25%20br.-brightgreen.svg)](#verification--metrics)
[![Regulatory](https://img.shields.io/badge/Regulatory-EU%20AI%20Act%20Art.%2013%20Provenance%20Fields-purple.svg)](docs/spec/multi-agent-system.md)
[![PWA](https://img.shields.io/badge/PWA-Installable%20Manifest-success.svg)](client/public/manifest.webmanifest)
[![CI / Vitest Pipeline](https://github.com/lukasmatusiewicz/OSCAR/actions/workflows/ci.yml/badge.svg)](https://github.com/lukasmatusiewicz/OSCAR/actions/workflows/ci.yml)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7%2B%20Strict-3178C6.svg)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

---

## Current Scope (v1.5 Closing)

OSCAR is currently at **v1.5 closing** (`v1.0` + `v1.5a` + `v1.5b` + `v1.5c`).

* **What works today:**
  * **Confidential Document Vault (`VaultView`):** Whole-file client-side `AES-256-GCM` encryption (`0x02` AAD-bound format with `oscar-blob-v1|<uid>|<docId>` additional authenticated data) for **PDF (`application/pdf`)** and **EPUB (`application/epub+zip`)** documents with encrypted metadata, collections, direct resumable Firebase Cloud Storage transfer (`storage.rules`, `<= 200 MB`, `contentType == 'application/octet-stream'`, one-time CORS setup via `storage.cors.json.example`) or local/dev `/api/vault/documents/:id/blob` fallback, server-side Cloud Storage blob cleanup on `DELETE /api/vault/documents/:id`, a Browser-RAM Document Viewer (`PdfViewerModal`) that revokes ephemeral Blob URLs on close, unmount, or Vault Lock, a locked-vault banner directing users to `Settings` only, and a **zero-knowledge encrypted offline upload queue** (`OfflineUploadQueue.ts`, IndexedDB `oscar_offline_uploads` / `pending_uploads` store) that persists only AES-256-GCM encrypted metadata and `0x02` AAD-bound blobs with `tx.oncomplete` commit gating, auto-flush on `window 'online'` / mount / unlock, and manual `"Retry Sync"` + `"Discard"` controls.
  * **Cross-Device Zero-Knowledge Key Wrapping (`VaultKeyService` & `DeviceTrustStorage`):** Client-generated 256-bit `DEK` held strictly **in-memory** (`KEY_STORE` in `ClientCryptoService.ts`, never persisted to `window.sessionStorage` or Web Storage), wrapped by `webauthn-prf` hardware security keys (`authenticatorAttachment: 'cross-platform'`, `userVerification: 'required'`, optional `VITE_WEBAUTHN_RP_ID`, and `usb`+`nfc` transport augmentation preserving `['internal']`-only) and/or a `pbkdf2-recovery` passphrase slot (`>= 600,000` iterations, minimum 12-character passphrase, with defense-in-depth `PBKDF2_MIN_ITERATIONS` to `PBKDF2_MAX_ITERATIONS = 10_000_000` bounds enforced in `unwrapWithRecoveryPassphrase()`), optimistic concurrency on `PUT /api/vault/keys` (`expectedUpdatedAt` -> HTTP `409 Conflict` `BUNDLE_CONFLICT`), optional "Trust This Device" non-extractable `CryptoKey` in `IndexedDB` (`30`-day default TTL), and an **ephemeral-key warning banner** in `VaultView`.
  * **Theme, Dark Mode & Branding (`useTheme`, `BrandLogo`):** `Light` / `Dark` / `System` color mode toggle persisted in `localStorage` (`oscar_theme`) and synchronized with `prefers-color-scheme`, WCAG 2.1 AA dark mode contrast (`--oscar-primary: #2563eb` / `--oscar-primary-hover: #1d4ed8` in dark mode), compact `Privacy Lab` panes, and the `Vault Dial Hexagon` emblem (`BrandLogo.tsx`, `favicon.svg`, `icon-192.svg`, `icon-512.svg`).
  * **Single-User Auth, Security Hardening & Rules:** Firebase Auth `Google Sign-In` + server-side `firebase-admin` `ALLOWED_USER_UID` allowlist enforcement with fail-closed production detection (`K_SERVICE` / `NODE_ENV=production`) and explicit dev-only `OSCAR_ALLOW_AUTH_BYPASS=1` opt-in, `app.set('trust proxy', 1)` (`server/src/app.ts`), post-auth UID rate limiting (`apiRateLimiter -> authMiddleware -> uidRateLimiter`), `/api/docs` disabled in production (`!isProd`), owner-UID locked `firestore.rules` and `storage.rules` (`11 / 11` Firebase Emulator rules tests), Firebase Hosting CSP and security headers, `GEMINI_MAX_OUTPUT_TOKENS` FinOps bounds, and a multi-stage non-root Cloud Run `Dockerfile` (`node:24-slim`, `WORKDIR /app/server`, `USER node`, `PORT=8080`) + `.dockerignore`.
  * **Privacy Lab & Manual Tasks (`v1.5` Polish):** 100% local, zero-persistence side-by-side PII inspector (`PrivacyLabView` — zero API calls, 10-category breakdown, and round-trip rehydration check), server-side `PrivacyGuard` + Gemini structured outputs with a deterministic offline fallback (`DeterministicFallbackExtractor`), manual zero-AI E2EE tasks (`TasksView`) with explicit `Title` + `Description` fields, editable custom category tabs (`useTaskCategories.ts`, `oscar_task_categories`), conditional `.ics` export, and removal of legacy AI/fallback clutter from manual cards, an installable PWA manifest, an isolated adversarial holdout harness (`.eval-harness/` via `npm run eval:holdout`), `3` Playwright Chromium browser E2E tests (`e2e/oscar.e2e.spec.ts` via `npm run test:e2e:browser`), SHA-pinned GitHub Actions (`firebase-tools@16.0.1`), `.github/dependabot.yml`, and CodeQL SAST (`queries: security-extended`).
* **Future roadmap (`v2.0`, not yet implemented):** derived document workflows (renewal tracking, version diffing, auto-filing collections, chapter checklists), optional user-consented Vision OCR/image analysis strictly for specific pages containing images, scans, or diagrams (never sending plain-text pages automatically), Strict Grounded RAG, multi-tenant authentication, and Service Worker asset caching.

---

## Development Workflow

OSCAR is an experiment and ongoing engineering effort **towards a spec-driven, multi-agent workflow**, where specifications precede code, scoped Maker subagents work within Principle of Least Privilege (PoLP) boundaries, and independent Checkers verify deliverables before a human Supervisor reviews and merges atomic PRs:

```mermaid
flowchart LR
    SPEC["1. Spec\n(docs/spec/ & Zod)"] --> ORCH["2. Master Orchestrator\n(Dispatcher Only)"]
    ORCH --> MAKER["3. Scoped Maker Subagent\n(PoLP Boundaries)"]
    MAKER --> GATES["4. Automated Checks\n(Vitest + ESLint + tsc)"]
    GATES --> CHECKER["5. Independent Checker /\nSpec & Code Audit"]
    CHECKER --> PR["6. Atomic Git PR\n(Conventional Commits)"]
    PR --> HUMAN["7. Human Supervisor Merge\n(Protected main)"]
```

### Repository Layers
1. **Specifications & Contracts (`docs/spec/`):** OpenAPI 3.1, Zod schemas, PII masking rules, and system architecture.
2. **Application Runtimes (`shared/`, `server/`, & `client/`):** Shared Zod v4 schemas and deterministic PII/temporal utilities (`@oscar/shared`), Express 5 gateway, and React 18 Vite 6.4 PWA implementing the contracts.
3. **Automated Verification (`server/tests/`, `client/tests/`, `tests/firestore/`, `.eval-harness/`, `e2e/`, & `.github/workflows/`):** Standard Vitest v5 unit, integration, adversarial, and DOM privacy tests (`server`: `518` tests / `28` suites @ `95.46%` branch; `client`: `331` tests / `41` suites @ `90.03%` branch; `849` total across `69` suites), `223` isolated adversarial holdout tests across `5` suites in `.eval-harness/`, `11` Firebase Emulator security rules tests across `2` suites in `tests/firestore/`, `3` deterministic Playwright Chromium browser E2E tests across `1` suite in `e2e/oscar.e2e.spec.ts`, and SHA-pinned GitHub Actions CI (including `firebase-tools@16.0.1` and blocking `security-audit` via `npm audit --audit-level=high`) + CodeQL SAST (`javascript-typescript`, `queries: security-extended`) workflows + `.github/dependabot.yml`.
4. **Agent Governance (`docs/spec/multi-agent-system.md` & `docs/spec/release-audit-checklist.md`):** Maker-Checker-Critic roles, pre-edit auditors, and release audit checklist.

---

## Overview

OSCAR (**Orchestrated Secure Confidential Agent Runtime**) is a single-user prototype/showcase that masks sensitive PII locally before sending memos to a cloud LLM, then rehydrates extracted tasks and stores encrypted payloads at rest.

### 1. Privacy Guard & Encryption
* **Encryption at Rest (In-Memory DEK & HKDF Task Subkey over TLS):** AES-256-GCM encryption at rest with a client-generated 256-bit Vault `DEK` held strictly **in-memory** (`KEY_STORE` in `ClientCryptoService.ts`, never persisted to `window.sessionStorage` or Web Storage). For gateway `/api/memos` and `/api/tasks` requests, the client derives an **HKDF-SHA-256 domain-separated task subkey** (`oscar-task-v1` / `oscar-task-subkey-salt-v1`) and transmits only that subkey over TLS in `X-Oscar-Encryption-Key`; the raw Vault DEK is never sent to the server. Payloads use random 96-bit IVs and 128-bit authentication tags (vault blobs additionally use `0x02` AAD binding: `oscar-blob-v1|<uid>|<docId>`). Server-side memory zeroing (`Buffer.fill(0)`) is applied as best-effort cleanup on key buffers (subject to JS runtime/GC semantics).
* **Multilingual Deterministic NER `PrivacyGuard`:** Deterministic algorithmic + regex NER heuristics combining `libphonenumber-js` (`findPhoneNumbersInText` across E.164 and `PL`/`DE`/`US`/`GB` with date/currency guards) for `PHONE`, generalized prefix-free PL/DE/EN `HEALTH_DATA` (everyday symptoms, clinical specialties, routine lab/imaging diagnostics, and guarded Rx dosages), structured validators (`SECRET_KEY`, `IBAN`, `NATIONAL_ID`, `CUSTOMER_ID`, `EMAIL`, `AMOUNT_MONEY`, `ADDRESS`), and multilingual (PL/DE/EN) morphological lemmatization (`LinguisticNormalizer`), with temporal boundary protection (`TemporalResolver`), deterministic bracketed token mapping (`[PERSON_1]`, `[PHONE_1]`, `[EMAIL_1]`), and an optional Tier-2 ML extension point (`maskAsync`, currently unused in production routes). *Tier-1 limitation:* lowercase or standalone first names without honorifics or relational context anchors may not be caught; an optional local ONNX ML NER tier is planned for `v2.0`.

### 2. Gemini 2.5 Flash Gateway & Fallback Extractor
* **Structured Output Cloud Inference:** Built on the official Google GenAI SDK (`@google/genai`) targeting `gemini-2.5-flash` with JSON Schema output (`responseSchema`) and `<user_memo>` XML prompt-injection sandboxing.
* **Runtime Zod Validation & Deterministic Fallback:** API payloads and model outputs are validated with Zod contracts. When Gemini is unavailable, rate-limited (global 12-RPM token-bucket limiter), or times out (`8,000ms` `AbortSignal.timeout(8000)`), `DeterministicFallbackExtractor` executes in `< 5ms` to extract tasks locally.

### 3. Metadata Separation & Firestore Persistence
* **Encrypted Payload Storage:** Sensitive task fields (`title`, `summary`, `subtasks`, `location`, `contactPerson`, `amount`, `scheduledTime`) and raw memo contents are stored as `AES-256-GCM` encrypted blobs (`EncryptedPayload`, with `sanitizedContentPreview` omitted at rest on `MemoEntity`). Non-PII operational metadata (`category`, `priority`, `status`, `scheduledDate`, `provenance`, `tags`) remains queryable.
* **Atomic `writeBatch` Mutations & CRUD Lifecycle:** `FirestoreTaskStore` uses `GoogleAuth`, startup `verifyConnection()` diagnostics, and Firestore atomic batch commits (`writeBatch`), with an automatic in-memory repository fallback (`TaskStore`) for local development without Firebase credentials. Supports the task lifecycle: **Draft -> Confirm -> Inline Edit -> Complete -> Delete**.

### 4. Structured Telemetry
* **Zero-PII Logging:** Structured JSON and console telemetry across both client and server (`debug`, `info`, `warn`, `error`) with correlation IDs and latency instrumentation, avoiding raw PII or key material in log outputs.

### 5. Responsive UI, Bundle Splitting & PWA Manifest
* **Mobile-First Atomic Design & Dark Mode:** Built down to `360px` viewports with a responsive CSS grid, `Light` / `Dark` / `System` theme support (`useTheme` + `data-theme` CSS variables with WCAG 2.1 AA dark mode contrast `--oscar-primary: #2563eb` / `--oscar-primary-hover: #1d4ed8`), Product Separation tabs (`Vault` / `Tasks` / `Privacy Lab` / `Settings`), compact `Privacy Lab` panes, `Vault Dial Hexagon` emblem (`BrandLogo.tsx`, `favicon.svg`, `icon-192.svg`, `icon-512.svg`), ephemeral-key warning banner and encrypted offline upload queue controls (`Retry Sync` / `Discard`) in `VaultView`, undecryptable/sync-error banners, installable PWA manifest (`manifest.webmanifest`) + `InstallPrompt`, manual task `Title` + `Description` fields and editable custom category tabs (`useTaskCategories.ts`, `oscar_task_categories`), and conditional **RFC 5545-style `.ics` iCalendar export** (without 75-octet line folding) for scheduled tasks.
* **Vite `manualChunks` Vendor Code-Splitting:** `client/vite.config.ts` splits third-party dependencies into `firebase`, `libphonenumber`, `zod`, and `react-vendor` chunks, keeping production bundles under Vite's `500 kB` chunk warning threshold (zero `> 500 kB` chunk warning).

---

## Known Limitations & Roadmap

### What Works Today
* **Single-User Confidential Document Vault (`v1.5` closing):** Whole-PDF (`application/pdf`) and EPUB (`application/epub+zip`) client-side `AES-256-GCM` encryption with `0x02` AAD binding (`oscar-blob-v1|<uid>|<docId>`), Firebase Cloud Storage resumable transfers (`storage.rules` with `contentType == 'application/octet-stream'` + `storage.cors.json.example`) or local `/api/vault/documents/:id/blob` fallback, server-side Cloud Storage blob cleanup on `DELETE /api/vault/documents/:id`, zero-knowledge encrypted offline upload queue (`OfflineUploadQueue.ts`, IndexedDB `oscar_offline_uploads` / `pending_uploads`, `tx.oncomplete` commit gating, auto-flush on `window 'online'` / mount / unlock, manual `"Retry Sync"` + `"Discard"`), and Browser-RAM Document Viewer with Blob URL revocation.
* **Cross-Device Zero-Knowledge Key Wrapping:** Direct physical YubiKey targeting (`authenticatorAttachment: 'cross-platform'`, `userVerification: 'required'`, optional `VITE_WEBAUTHN_RP_ID`, and `usb`+`nfc` transport augmentation preserving `['internal']`-only), `pbkdf2-recovery` passphrase slot (minimum 12-character passphrase; `PBKDF2_MIN_ITERATIONS` to `PBKDF2_MAX_ITERATIONS = 10_000_000` bounds enforced in `unwrapWithRecoveryPassphrase()`), `PUT /api/vault/keys` optimistic concurrency (`expectedUpdatedAt` -> HTTP `409 Conflict` `BUNDLE_CONFLICT`), optional "Trust This Device" `IndexedDB` key (`30`-day default TTL), strictly in-memory `DEK` (`KEY_STORE`), and ephemeral-key warning when no persistent bundle is enrolled.
* **Automated Test Suite:** Server verified at **`518` tests across `28` suites (`98.98%` Stmts / `95.46%` Branch / `97.82%` Funcs / `98.97%` Lines)**; client verified at **`331` tests across `41` suites (`97.16%` Stmts / `90.03%` Branch / `97.92%` Funcs / `98.02%` Lines)** — **`849` total standard Vitest tests across `69` suites**.
* **Isolated Adversarial Holdout Harness (`.eval-harness/`):** **`223 / 223` passing holdout tests across `5` suites** (`npm run eval:holdout`), physically excluded from standard unit test counts and coverage graphs.
* **Firebase Emulator Security Rules (`tests/firestore/`):** **`11 / 11` passing tests across `2` suites** (`firestore.rules.spec.ts` `5`, `storage.rules.spec.ts` `6`).
* **Playwright Chromium Browser E2E (`e2e/oscar.e2e.spec.ts`):** `3` deterministic browser E2E tests across `1` suite (`playwright.config.ts`, `npm run test:e2e:browser`) against local Express + Vite without `GEMINI_API_KEY`, exercising `DeterministicFallbackExtractor`, `PrivacyGuard`, `AES-256-GCM`, and `TaskStore`.
* **CI, Security Headers, Container & SAST Automation:** `.github/workflows/ci.yml` (SHA-pinned actions, `firebase-tools@16.0.1`) runs lint/typecheck/format, server/client Vitest with coverage, build verification, `eval-holdout`, `firestore-rules-emulator`, `security-audit` (blocking `npm audit --audit-level=high` across root, `server/`, and `client/`), and `e2e-playwright` (with a doc-only PR skip optimization); `.github/workflows/codeql.yml` runs CodeQL SAST (`javascript-typescript`, `queries: security-extended`); `.github/dependabot.yml` manages automated updates; `firebase.json` enforces Hosting CSP and HTTP security headers; `Dockerfile` (`node:24-slim`, `WORKDIR /app/server`, `USER node`, `PORT=8080`) + `.dockerignore` package the non-root Cloud Run API server.
* **Dark Mode, Tasks & Branding Polish:** `Light`/`Dark`/`System` theme toggle (`useTheme`) with WCAG 2.1 AA dark mode contrast, compact `Privacy Lab` panes, manual `Tasks` with `Title` + `Description` fields and editable custom category tabs (`useTaskCategories.ts`, `oscar_task_categories`), conditional `.ics` export, `Vault Dial Hexagon` emblem (`BrandLogo.tsx`, `favicon.svg`, `icon-192.svg`, `icon-512.svg`), and an installable `manifest.webmanifest`.

### Roadmap (Future Goals — v2.0)
* **Multi-Tenant Authentication:** Multi-user accounts and organization isolation beyond the current single-user `ALLOWED_USER_UID` allowlist.
* **Service Worker Asset Caching:** The PWA manifest is installable, but Service Worker offline asset caching is not yet implemented.
* **Optional, User-Consented Vision OCR / Image Analysis:** Strictly opt-in analysis for specific pages containing images, scans, or diagrams (never sending plain-text pages automatically).
* **Derived Document Workflows & Strict Grounded RAG:** Deadline/renewal tracking, document version diffing, auto-filing collections, chapter checklists, and cited RAG over masked chunks.

---

## Architecture

### End-to-End Sequence & Data Flow

```mermaid
sequenceDiagram
    autonumber
    actor User as User (Text Memo)
    participant UI as React 18 PWA Client<br/>(WebCrypto + Local Shield)
    participant GW as Express 5 Gateway<br/>(RateLimiter + Zod Guard)
    participant PG as PrivacyGuard Engine<br/>(Deterministic NER + Lemmatizer)
    participant AI as Gemini 2.5 Flash<br/>(or <5ms DeterministicFallbackExtractor)
    participant Crypto as AES-256-GCM Engine<br/>(Envelope Encryption)
    participant DB as Cloud Firestore<br/>(Atomic writeBatch)

    User->>UI: Input Multilingual Text Memo
    UI->>UI: Real-time Client Privacy Shield Preview ([PERSON_1], [EMAIL_1])
    UI->>GW: POST /api/memos (X-Oscar-Encryption-Key: HKDF Task Subkey)
    GW->>PG: mask(rawText) — Priority Overlap Resolution & RTL Substitution
    PG-->>GW: Sanitized Text + Ephemeral In-Memory Vault Map
    GW->>AI: Dispatch Sanitized Prompt (<user_memo>) + Strict JSON Schema
    alt Gemini 2.5 Flash Available (< 8000ms SLA)
        AI-->>GW: Structured Task Array (provenance: GEMINI_FLASH)
    else Quota Exhausted / Offline / Timeout
        AI-->>GW: DeterministicFallbackExtractor (< 5ms, provenance: DETERMINISTIC_FALLBACK)
    end
    GW->>PG: rehydrate(extractedTasks, vaultMap) — Single-Pass Atomic Unmask
    PG-->>GW: Cleartext Structured Tasks (In-Memory Only)
    GW->>Crypto: Encrypt Sensitive Payload (AES-256-GCM, 96-bit IV, 128-bit AuthTag)
    Crypto-->>GW: EncryptedPayload + Best-Effort Key Buffer Zeroing (.fill(0))
    GW->>DB: Atomic writeBatch Commit (MemoEntity + TaskEntities)
    DB-->>UI: 201 Created (Encrypted Tasks + PII Audit Telemetry)
```

### Pipeline Overview

```text
+---------------------------------------------------------------------------------------------------+
|                           OSCAR CONFIDENTIAL INTAKE PIPELINE (v1.5)                               |
+---------------------------------------------------------------------------------------------------+

  [1. Text Memo]
         │  "Meeting with John Doe (john@example.com, +49 600100200) tomorrow at 14:00. Note: 25 000 EUR"
         ▼
  [2. Local PrivacyGuard NER Masking & Morphological Lemmatization (PL / DE / EN)]
         │  ├── Priority Overlap Resolution: SECRET_KEY > IBAN > EMAIL > PHONE > AMOUNT > PERSON
         │  ├── Temporal Boundary Guard: Protects dates/times ("tomorrow at 14:00") from false NER capture
         │  └── Ephemeral Token Vault: [PERSON_1], [EMAIL_1], [PHONE_1], [AMOUNT_MONEY_1]
         ▼
  [3. Sanitized Cloud Prompt (<user_memo> XML Sandbox)]
         │  "Meeting with [PERSON_1] ([EMAIL_1], [PHONE_1]) tomorrow at 14:00. Note: [AMOUNT_MONEY_1]"
         ▼
  [4. Gemini 2.5 Flash Orchestrator  ───(8000ms timeout / error ─► <5ms Extractor)───►  DeterministicFallbackExtractor]
         │  ├── Strict JSON Schema (responseSchema) + Runtime Zod Contract Validation
         │  └── Multi-Intent Task Decomposition + EU AI Act Art. 13 Provenance Fields
         ▼
  [5. Local PII Rehydration & AES-256-GCM Envelope Encryption]
         │  ├── Depth-First Single-Pass Atomic Regex Unmasking
         │  ├── WebCrypto / Node Crypto AES-256-GCM (HKDF task subkey, 12-byte IV, 16-byte AuthTag)
         │  └── Ephemeral Vault Garbage-Collected & Best-Effort Key Buffer Zeroing (.fill(0))
         ▼
  [6. Google Cloud Firestore Atomic Batch Commit]
         ├── Ciphertext Blob: { ciphertext, iv, authTag, keyId } (Zero Cleartext PII at Rest)
         └── Queryable Metadata: { category, priority, status: "DRAFT", provenance, scheduledDate, tags }
```

---

## Verification & Metrics

OSCAR (`v1.5` closing) enforces strict V8 branch coverage thresholds (`>= 95%` on `server`, `>= 90%` on `client`), zero ESLint warnings/errors, and strict TypeScript compilation (`noImplicitAny`, `strictNullChecks`). Combined standard Vitest totals **849 tests across 69 suites**: `server` is at **518 tests across 28 suites (`98.98%` Stmts / `95.46%` Branch / `97.82%` Funcs / `98.97%` Lines)** and `client` is at **331 tests across 41 suites (`97.16%` Stmts / `90.03%` Branch / `97.92%` Funcs / `98.02%` Lines)**. Separately from standard Vitest counts, the physically isolated adversarial holdout harness (`.eval-harness/`, `npm run eval:holdout`) passes **223 / 223 tests across 5 suites**, Firebase Emulator security rules (`tests/firestore/`) pass **11 / 11 tests across 2 suites**, and the Playwright Chromium browser E2E suite (`e2e/oscar.e2e.spec.ts`, `playwright.config.ts`, `npm run test:e2e:browser`) runs **3 deterministic browser E2E tests across 1 suite** against local Express + Vite without `GEMINI_API_KEY`. In CI, `.github/workflows/ci.yml` (SHA-pinned actions, `firebase-tools@16.0.1`) runs `lint-and-typecheck`, `test-server`, `test-client`, `build-verification`, `eval-holdout`, `firestore-rules-emulator`, `security-audit` (blocking `npm audit --audit-level=high` across root, `server/`, and `client/`), and `e2e-playwright` (skipping Chromium install and Playwright execution on `pull_request` runs touching only `docs/`, `README.md`, `LICENSE`, or `.gitignore`), while `.github/workflows/codeql.yml` runs CodeQL SAST analysis (`javascript-typescript`, `queries: security-extended`).

| Verification Tier | Workspace | Test Suites | Passing Tests | Coverage Gate / Measured | Key Assurance Domains |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **Backend Unit, API & Adversarial** | `server` | 28 | 518 | `>= 95%` Gate (`98.98%` stmts / `95.46%` br. / `97.82%` funcs / `98.97%` lines) | Deterministic NER `PrivacyGuard`, `libphonenumber-js` `PHONE`, generalized `HEALTH_DATA`, `LinguisticNormalizer` (PL/DE/EN), `TemporalResolver`, `EncryptionService`, `GeminiOrchestrator`, `DeterministicFallbackExtractor`, `RateLimiter`, `rateLimit` (IP + post-auth UID), `firebaseAuth` (fail-closed `K_SERVICE`/`NODE_ENV=production` + explicit `OSCAR_ALLOW_AUTH_BYPASS=1`), `Firestore*Store`, `/api/memos`, `/api/tasks`, `/api/vault/keys` (`409 BUNDLE_CONFLICT`), `/api/vault/documents` (blob cleanup), `/api/health`, `/api/docs` (`!isProd`) |
| **Frontend Atomic UI, Hooks & Security** | `client` | 41 | 331 | `>= 90%` Gate (`97.16%` stmts / `90.03%` br. / `97.92%` funcs / `98.02%` lines) | Atomic Design hierarchy (`atoms`, `molecules`, `organisms`, `views`), `useTheme`, `useTaskCategories`, `VaultView` (PDF + EPUB + offline queue UI), `PdfViewerModal`, `PrivacyLabView` (local side-by-side inspector), `SettingsView`, `VaultKeyService` (`cross-platform`, `userVerification: 'required'`, `usb`+`nfc`, `PBKDF2_MAX_ITERATIONS`), `VaultStorageService` (`0x02` AAD), `OfflineUploadQueue` (`oscar_offline_uploads`), `DeviceTrustStorage`, `ClientCryptoService` (in-memory `KEY_STORE`, HKDF task subkey), `clientPiiMasker.ts`, `GatewayClient`, `.ics` Export, PWA `InstallPrompt`, `zeroPiiLeakage.test.tsx` |
| **Isolated Adversarial Holdout** | `.eval-harness/` | 5 | 223 | Isolated (`npm run eval:holdout`; excluded from unit coverage) | `223 / 223` adversarial holdout tests across `5` suites (`fallbackAndTemporal`, `privacyGuard`, `cryptoAndStorage`, `phoneHealthResilience`, plus 5th holdout suite) |
| **Firebase Emulator Security Rules** | `tests/firestore/` | 2 | 11 | Emulator (`@firebase/rules-unit-testing`) | `firestore.rules.spec.ts` (5), `storage.rules.spec.ts` (6 — owner-UID lock, `contentType == 'application/octet-stream'`, `<= 200 MB`) |
| **Playwright Browser E2E** | `e2e/` | 1 | 3 | Browser E2E (`npm run test:e2e:browser`; local Express + Vite, no `GEMINI_API_KEY`) | `e2e/oscar.e2e.spec.ts` (`playwright.config.ts`): Local PII Shield Preview & Real Confidential Intake, In-Memory / Reload Flow, Simulate Offline Toggle & Local Fallback Flow |
| **Static Analysis, Types & SAST** | `root` | — | **0 Errors / 0 Warnings** | **Strict TS + CodeQL + `npm audit`** | ESLint (`@typescript-eslint`), Prettier (`npm run format:check`), TypeScript 5.7 (`tsc --noEmit` & `vite build`), blocking `security-audit` (`npm audit --audit-level=high`), and `.github/workflows/codeql.yml` (CodeQL SAST `javascript-typescript`, `queries: security-extended`) |

---

## Project Structure

```text
OSCAR/
├── .github/
│   ├── dependabot.yml                 # Automated dependency & GitHub Actions update policy
│   └── workflows/
│       ├── ci.yml                     # SHA-pinned CI pipeline (firebase-tools@16.0.1): lint/typecheck/format, Vitest, build, eval-holdout, firestore-rules-emulator, security-audit, e2e-playwright
│       └── codeql.yml                 # SHA-pinned CodeQL SAST workflow (javascript-typescript, queries: security-extended)
├── tests/
│   └── firestore/                     # Firebase Emulator security rules (2 suites, 11 tests)
│       ├── firestore.rules.spec.ts    # Firestore owner-UID lock & default-deny tests (5)
│       └── storage.rules.spec.ts      # Storage owner-UID, contentType & <= 200 MB tests (6)
├── e2e/                               # Playwright Chromium browser E2E suite (1 suite, 3 tests)
│   └── oscar.e2e.spec.ts              # Browser E2E tests (PII shield intake, session reload, offline fallback)
├── .eval-harness/                     # Isolated adversarial holdout suite (5 suites, 223 tests)
│   ├── README.md                      # Holdout isolation rules & execution instructions
│   └── vitest.config.ts               # Holdout Vitest config targeting *.holdout.spec.ts (import.meta.dirname)
├── docs/
│   └── spec/                          # Specifications & Architecture Docs
│       ├── architecture.md            # System tiers, sequence flows, encryption, and rate limits
│       ├── codebase-map.md            # Verified repository tree, routing table & boundaries
│       ├── contracts.md               # Zod runtime schemas & JSON Schemas
│       ├── multi-agent-system.md      # Maker-Checker-Critic topology, PoLP matrix & 8 Pillars
│       ├── openapi.yaml               # OpenAPI 3.1.0 Gateway specification (v1.0.0)
│       ├── privacy-guard-spec.md      # PII detection rules, RTL substitution & atomic re-hydration
│       └── release-audit-checklist.md # 7-Area Release Audit Checklist
├── shared/                            # Shared workspace (@oscar/shared) consumed by server & client
│   ├── package.json                   # Subpath exports for shared contracts, normalizer, detector, fallback & temporal modules
│   ├── tsconfig.json                  # Strict TypeScript config for shared utilities
│   └── src/
│       ├── index.ts                   # Barrel re-export of shared modules
│       ├── contracts.ts               # Authoritative Zod schemas & inferred TypeScript types
│       ├── DeterministicFallbackExtractor.ts # Shared offline rule-based extractor & command/bullet cleaners
│       ├── LinguisticNormalizer.ts    # Deterministic PL/DE/EN name & address lemmatization
│       ├── PiiDetector.ts             # Shared deterministic 3-tier PII detection, validators & rehydration
│       └── TemporalResolver.ts        # Relative date/time parsing & TEMPORAL_STOP_WORDS set
├── client/                            # React 18 + TypeScript + Vite 6.4 PWA (41 suites, 331 tests)
│   ├── public/
│   │   ├── favicon.svg                # Vector favicon for browser tab branding
│   │   ├── manifest.webmanifest       # Web App Manifest for standalone installation
│   │   ├── icon-192.png / icon-512.png
│   │   ├── icon-maskable-512.png
│   │   └── icon-192.svg / icon-512.svg
│   ├── src/
│   │   ├── main.tsx                   # Client entry point mounting <App />
│   │   ├── App.tsx                    # Root shell: key init, theme hook, view switcher, footer
│   │   ├── index.css                  # Global responsive layout and light/dark CSS theme variables
│   │   ├── components/
│   │   │   ├── atoms/                 # Badge, BrandLogo, Button, Input, InstallPrompt, PrivacyShieldBadge
│   │   │   ├── molecules/             # CategoryBadge, PrioritySelector, SearchBox, TokenPreviewBadge
│   │   │   └── organisms/             # AuthGate, PdfViewerModal, TaskCard, TaskList, VaultUnlockModal
│   │   ├── hooks/                     # useTasks, useTaskCategories, usePrivacyShield, useTheme, useVaultDocuments
│   │   ├── services/                  # ClientCryptoService, DeviceTrustStorage, firebaseAuth, GatewayClient, OfflineUploadQueue, VaultKeyService, VaultStorageService
│   │   ├── utils/                     # calendarExport (.ics), clientPiiMasker.ts, logger
│   │   └── views/                     # VaultView (PDF + EPUB), TasksView, PrivacyLabView, SettingsView, TaskBoard
│   ├── tests/                         # Vitest + React Testing Library + Zero-PII DOM Security Suite
│   ├── package.json
│   └── package-lock.json
├── server/                            # Node.js + Express 5 + TypeScript Gateway (28 suites, 518 tests)
│   ├── src/
│   │   ├── index.ts                   # HTTP server bootstrap, prod key check, shutdown handlers
│   │   ├── app.ts                     # Express 5 application factory & middleware wiring
│   │   ├── agent/                     # GeminiOrchestrator (@google/genai), DeterministicFallbackExtractor
│   │   ├── gateway/                   # Token-bucket RateLimiter (12 RPM)
│   │   ├── middleware/                # errorHandler (zero stack-trace / PII leakage), firebaseAuth.ts, rateLimit.ts
│   │   ├── privacy/                   # PrivacyGuard (Deterministic Algorithmic + Regex NER)
│   │   ├── routes/                    # memos, tasks, vaultDocuments.ts, vaultKeys.ts, health, docs (OpenAPI / Scalar viewer)
│   │   ├── security/                  # EncryptionService (AES-256-GCM), requestKey derivation
│   │   ├── store/                     # ITaskRepository, FirestoreTaskStore (GoogleAuth + verifyConnection + writeBatch), TaskStore, IVaultDocumentRepository.ts, FirestoreVaultDocumentStore.ts, VaultDocumentStore.ts, IVaultKeyRepository.ts, FirestoreVaultKeyStore.ts, VaultKeyStore.ts
│   │   └── utils/                     # Structured logger
│   ├── tests/                         # Unit, Route Integration, Chaotic Multilingual & E2E Test Suites
│   ├── package.json
│   └── package-lock.json
├── .dockerignore                      # Docker build context exclusions
├── Dockerfile                         # Multi-stage non-root Cloud Run image (node:24-slim, WORKDIR /app/server, USER node, PORT=8080)
├── .env.example                       # Sanitized environment configuration template
├── storage.cors.json.example          # Identity-neutral Cloud Storage CORS template
├── storage.rules                      # Cloud Storage security rules (owner-UID locked, octet-stream, <= 200 MB)
├── firestore.rules                    # Cloud Firestore security rules (default-deny, owner-UID locked)
├── firebase.json                      # Firebase Hosting, CSP/security headers & SPA rewrite configuration
├── LICENSE                            # MIT license notice
├── package.json                       # Workspace root orchestrator (v1.0.0)
├── package-lock.json                  # Root workspace dependency lockfile
├── playwright.config.ts               # Playwright Chromium E2E configuration and local Express/Vite webServer setup
└── README.md                          # Project overview, architecture, and quickstart
```

---

## Quickstart

### Prerequisites
* **Node.js:** `>= 24.12.0` (matching `"engines": { "node": ">=24.12.0" }` across root, `server/`, `client/`, and `shared/` `package.json` files)
* **npm:** `>= 10.0.0`
* **Google Gemini API Key *(Optional)*:** Obtainable from [Google AI Studio](https://aistudio.google.com/app/apikey). If omitted, OSCAR automatically operates using the built-in `< 5ms` `DeterministicFallbackExtractor` rule engine.
* **Google Cloud Firestore / Cloud Storage *(Optional)*:** If `FIREBASE_PROJECT_ID` / credentials are omitted, the server automatically falls back to in-memory stores (`TaskStore`, `VaultKeyStore`, `VaultDocumentStore`). If `VITE_FIREBASE_STORAGE_BUCKET` is omitted, encrypted vault blobs route through the local `/api/vault/documents/:id/blob` fallback.

### 1. Installation & Environment Setup

```bash
# Clone the repository and enter the workspace
git clone https://github.com/lukasmatusiewicz/OSCAR.git
cd OSCAR

# Install dependencies across root, server, and client
npm install
npm --prefix server install
npm --prefix client install
```

OSCAR splits environment configuration into **two separate files** (see [`.env.example`](.env.example)):

#### A. Backend Gateway (`server/.env` — secrets & server config)
```env
FIREBASE_PROJECT_ID=your_project_id
ALLOWED_USER_UID=your_firebase_auth_uid
GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json
GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_MAX_OUTPUT_TOKENS=2048
PORT=3000
NODE_ENV=development
CORS_ORIGIN=http://localhost:5173
LOG_LEVEL=info
# Dev-only auth bypass (ignored in production when NODE_ENV=production or K_SERVICE is set):
# OSCAR_ALLOW_AUTH_BYPASS=1
# Optional when NODE_ENV=production without per-request X-Oscar-Encryption-Key:
# OSCAR_MASTER_KEY=your_64_char_hex_or_32_byte_base64_key
# Optional Firestore emulator:
# FIRESTORE_EMULATOR_HOST=localhost:8080
```

#### B. Frontend PWA (`client/.env` — public `VITE_*` variables only; NO secrets)
```env
VITE_LOG_LEVEL=info
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_STORAGE_BUCKET=
VITE_FIREBASE_MESSAGING_SENDER_ID=
VITE_FIREBASE_APP_ID=
```

#### C. One-Time Cloud Storage CORS Setup (for direct browser uploads)
When using Firebase Cloud Storage (`VITE_FIREBASE_STORAGE_BUCKET`), copy [`storage.cors.json.example`](storage.cors.json.example) to `storage.cors.json`, replace the placeholder origin with your Hosting domain, and apply it once:

```bash
cp storage.cors.json.example storage.cors.json
gcloud storage buckets update gs://<bucket> --cors-file=storage.cors.json
```

> [!IMPORTANT]
> **Security Invariant:** `.gitignore` blocks all `.env*` files (except `.env.example`), `*credentials*.json`, `*service-account*.json`, and `*firebase-adminsdk*.json`. Never commit live API keys or service account keys to version control.

### 2. Start Development Servers

Launch both the Express 5 Gateway (`http://localhost:3000`) and the React 18 Vite PWA (`http://localhost:5173`) concurrently with color-coded streaming logs:

```bash
npm run dev
```

* **Frontend Application:** `http://localhost:5173`
* **Interactive OpenAPI 3.1 Docs (Scalar UI — disabled in production):** `http://localhost:3000/api/docs`
* **Raw OpenAPI 3.1 YAML Specification (disabled in production):** `http://localhost:3000/api/docs/openapi.yaml`
* **Gateway Health Probe:** `http://localhost:3000/api/health`
* **Production Placeholder Origins:** `https://<your-project>.web.app` (Hosting) / `https://<your-cloud-run-service>.run.app` (Cloud Run API)

### 3. Running Tests, Linting & Production Builds

```bash
# Run all 849 standard automated tests across server (518) and client (331)
npm test

# Run server or client test suites individually
npm --prefix server test
npm --prefix client test

# Run full test coverage reports (V8 coverage provider)
npm run test:coverage

# Run full-stack server Vitest E2E test suite (server/tests/e2e/)
npm run test:e2e

# Run the 3 deterministic Playwright Chromium browser E2E tests (e2e/oscar.e2e.spec.ts via playwright.config.ts)
# Starts local Express + Vite without GEMINI_API_KEY, exercising DeterministicFallbackExtractor, PrivacyGuard, AES-256-GCM, and TaskStore
npm run test:e2e:browser

# Run the isolated adversarial holdout harness (223 tests across 5 suites in .eval-harness/)
npm run eval:holdout

# Verify zero ESLint errors/warnings across both workspaces
npm run lint

# Compile TypeScript and build production bundles
npm run build
```

### 4. PWA Installation Instructions

OSCAR includes a Web App Manifest ([`manifest.webmanifest`](client/public/manifest.webmanifest)) and an in-app installation banner ([`InstallPrompt.tsx`](client/src/components/atoms/InstallPrompt.tsx)):

* **Desktop (Chrome / Edge / Brave):** Open `http://localhost:5173` (or the deployed HTTPS URL). Click the **"Install App"** button in the OSCAR top bar or the browser address bar install icon to launch OSCAR in a standalone window.
* **iOS (Safari) & Android (Chrome):** Tap the browser **Share** menu (iOS) or **More Options** menu (Android) and select **"Add to Home Screen"**. OSCAR launches in `standalone` display mode without browser chrome.

---

## Specification Index

OSCAR follows **Spec-Driven Development (SDD)**—architectural boundaries, threat models, and data contracts are documented in `docs/spec/`:

* [**System Architecture Specification (`docs/spec/architecture.md`)**](docs/spec/architecture.md) — Tier architecture, end-to-end confidential sequences, AES-256-GCM envelope encryption, 12 RPM rate limiting, and fallback resilience.
* [**Codebase Map (`docs/spec/codebase-map.md`)**](docs/spec/codebase-map.md) — Verified repository tree, task-to-file routing table, entry points, and isolated boundaries.
* [**Privacy Guard Specification (`docs/spec/privacy-guard-spec.md`)**](docs/spec/privacy-guard-spec.md) — Deterministic algorithmic & regex NER PII detection, priority overlap resolution, Right-to-Left span substitution, atomic single-pass rehydration, and zero-leakage guarantees.
* [**OpenAPI 3.1 Gateway Contract (`docs/spec/openapi.yaml`)**](docs/spec/openapi.yaml) — REST API specification for `/api/memos`, `/api/tasks`, `/api/vault/keys`, `/api/vault/documents`, `/api/health`, and `/api/docs`.
* [**Domain & Data Schema Contracts (`docs/spec/contracts.md`)**](docs/spec/contracts.md) — Zod schemas, `EncryptedPayload`, `TaskEntity`, `MemoEntity`, and GDPR/EU AI Act provenance models.
* [**Multi-Agent System & 8 Pillars of Craftsmanship (`docs/spec/multi-agent-system.md`)**](docs/spec/multi-agent-system.md) — Maker-Checker-Critic topology, Principle of Least Privilege (PoLP) matrix, Human-in-the-Loop (HITL) checkpoints, mandatory Pre-Edit Auditors, Documentation Tone Standard, and Pillar 8 Structured Telemetry.
* [**Release Audit Checklist (`docs/spec/release-audit-checklist.md`)**](docs/spec/release-audit-checklist.md) — 7-Area Release Audit gate covering Crypto & Auth, Adversarial Privacy Probes, Spec Parity, Mutation Checks, Resilience, Offline UX, and CI Hygiene.

---

## License

This project is licensed under the [MIT License](LICENSE).
