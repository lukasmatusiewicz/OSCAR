# OSCAR — Orchestrated Secure Confidential Agent Runtime

> **A single-user confidential task assistant prototype exploring a spec-driven, multi-agent workflow, featuring local PII masking, Gemini structured-output extraction with a deterministic offline fallback, AES-256-GCM encryption at rest (per-request session key over TLS), and an installable PWA manifest.**

[![Release](https://img.shields.io/badge/Release-v1.0.0-blue.svg)](package.json)
[![Architecture](https://img.shields.io/badge/Architecture-Spec--Driven-0A66C2.svg)](docs/spec/architecture.md)
[![Testing](https://img.shields.io/badge/Testing-658%2F658%20Passing%20(100%25)-brightgreen.svg)](#verification--metrics)
[![Coverage](https://img.shields.io/badge/Coverage-Server%2096.05%25%20br.%20%7C%20Client%2090.58%25%20br.-brightgreen.svg)](#verification--metrics)
[![Regulatory](https://img.shields.io/badge/Regulatory-EU%20AI%20Act%20Art.%2013%20Provenance%20Fields-purple.svg)](docs/spec/multi-agent-system.md)
[![PWA](https://img.shields.io/badge/PWA-Installable%20Manifest-success.svg)](client/public/manifest.webmanifest)
[![CI / Vitest Pipeline](https://github.com/lukasmatusiewicz/OSCAR/actions/workflows/ci.yml/badge.svg)](https://github.com/lukasmatusiewicz/OSCAR/actions/workflows/ci.yml)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7%2B%20Strict-3178C6.svg)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

---

## Current Scope (v1.0 MVP)

OSCAR is currently an initial **v1.0 MVP prototype**.

* **What works today:** single-user task extraction from memos, local PII masking before LLM calls, Gemini structured outputs with a deterministic offline fallback, `AES-256-GCM` encryption at rest in Firestore, an installable PWA manifest, an isolated adversarial holdout harness (`.eval-harness/` via `npm run eval:holdout`), `3` deterministic Playwright Chromium browser E2E tests (`e2e/oscar.e2e.spec.ts` via `npm run test:e2e:browser`), and GitHub Actions CI (including blocking `security-audit` via `npm audit --audit-level=high`) + CodeQL SAST gates (`.github/workflows/ci.yml`, `.github/workflows/codeql.yml`).
* **Long-term goal:** evolving OSCAR into a privacy-first personal assistant capable of safely handling sensitive personal documents—including a **confidential personal knowledge base (Confidential RAG)** where users can ingest sensitive documents (e.g., medical results, contracts) and query them via Gemini without exposing PII (storing encrypted originals at rest while sending only masked context chunks to the LLM, alongside future multi-tenant auth, passphrase-derived cross-device E2EE keys, and Service Worker asset caching).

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
3. **Automated Verification (`server/tests/`, `client/tests/`, `.eval-harness/`, `e2e/`, & `.github/workflows/`):** `658` standard Vitest v5 unit, integration, adversarial, and DOM privacy tests across `51` suites (`408` server / `22` suites; `250` client / `29` suites), `28` isolated adversarial holdout tests across `3` suites in `.eval-harness/`, `3` deterministic Playwright Chromium browser E2E tests across `1` suite in `e2e/oscar.e2e.spec.ts`, and GitHub Actions CI (with blocking `security-audit` via `npm audit --audit-level=high`) + CodeQL SAST (`javascript-typescript`) workflows.
4. **Agent Governance (`docs/spec/multi-agent-system.md` & `docs/spec/release-audit-checklist.md`):** Maker-Checker-Critic roles, pre-edit auditors, and release audit checklist.

---

## Overview

OSCAR (**Orchestrated Secure Confidential Agent Runtime**) is a single-user prototype/showcase that masks sensitive PII locally before sending memos to a cloud LLM, then rehydrates extracted tasks and stores encrypted payloads at rest.

### 1. Privacy Guard & Encryption
* **Encryption at Rest (Session Key over TLS):** AES-256-GCM encryption at rest with a per-request 256-bit session key generated on the client (`crypto.getRandomValues`, persisted in tab-scoped `window.sessionStorage` across `F5` reloads within the same tab) and supplied over TLS, using random 96-bit IVs and 128-bit authentication tags. Server-side memory zeroing (`Buffer.fill(0)`) is applied as best-effort cleanup on key buffers (subject to JS runtime/GC semantics).
* **Multilingual Deterministic NER `PrivacyGuard`:** Deterministic algorithmic + regex NER heuristics combining regex scanners (`SECRET_KEY`, `IBAN`, `EMAIL`, `PHONE`, `AMOUNT_MONEY`, `NATIONAL_ID`, `ADDRESS`, `HEALTH_DATA`) with multilingual (PL/DE/EN) morphological lemmatization (`LinguisticNormalizer`), temporal boundary protection (`TemporalResolver`), deterministic bracketed token mapping (`[PERSON_1]`, `[PHONE_1]`, `[EMAIL_1]`), and an optional Tier-2 ML extension point (`maskAsync`, currently unused in production routes).

### 2. Gemini 2.5 Flash Gateway & Fallback Extractor
* **Structured Output Cloud Inference:** Built on the official Google GenAI SDK (`@google/genai`) targeting `gemini-2.5-flash` with JSON Schema output (`responseSchema`) and `<user_memo>` XML prompt-injection sandboxing.
* **Runtime Zod Validation & Deterministic Fallback:** API payloads and model outputs are validated with Zod contracts. When Gemini is unavailable, rate-limited (global 12-RPM token-bucket limiter), or times out (`8,000ms` `AbortSignal.timeout(8000)`), `DeterministicFallbackExtractor` executes in `< 5ms` to extract tasks locally.

### 3. Metadata Separation & Firestore Persistence
* **Encrypted Payload Storage:** Sensitive task fields (`title`, `summary`, `subtasks`, `location`, `contactPerson`, `amount`, `scheduledTime`) and raw memo contents are stored as `AES-256-GCM` encrypted blobs (`EncryptedPayload`, with `sanitizedContentPreview` omitted at rest on `MemoEntity`). Non-PII operational metadata (`category`, `priority`, `status`, `scheduledDate`, `provenance`, `tags`) remains queryable.
* **Atomic `writeBatch` Mutations & CRUD Lifecycle:** `FirestoreTaskStore` uses `GoogleAuth`, startup `verifyConnection()` diagnostics, and Firestore atomic batch commits (`writeBatch`), with an automatic in-memory repository fallback (`TaskStore`) for local development without Firebase credentials. Supports the task lifecycle: **Draft -> Confirm -> Inline Edit -> Complete -> Delete**.

### 4. Structured Telemetry
* **Zero-PII Logging:** Structured JSON and console telemetry across both client and server (`debug`, `info`, `warn`, `error`) with correlation IDs and latency instrumentation, avoiding raw PII or key material in log outputs.

### 5. Responsive UI & PWA Manifest
* **Mobile-First Atomic Design:** Built down to `360px` viewports with a responsive CSS grid, high-contrast light slate UI, segmented nav switcher (`Dashboard` / `Task Board`), `PrivacyAuditPanel` (`Simulate Offline` demo switch + Lock/Init Key control), undecryptable/sync-error banners, installable PWA manifest (`manifest.webmanifest`) + `InstallPrompt`, and 1-click **RFC 5545-style `.ics` iCalendar export** (without 75-octet line folding) for scheduled tasks.

---

## Known Limitations & Roadmap

### What Works Today
* **Single-User Prototype/Showcase:** Runs locally with the in-memory `TaskStore` or against Google Cloud Firestore.
* **Automated Test Suite:** `658` passing standard Vitest v5 tests across `51` suites (`408` `server` tests / `22` suites, `250` `client` tests / `29` suites).
* **Isolated Adversarial Holdout Harness (`.eval-harness/`):** `28` passing holdout tests across `3` suites (`npm run eval:holdout`), physically excluded from standard unit test counts and coverage graphs.
* **Playwright Chromium Browser E2E (`e2e/oscar.e2e.spec.ts`):** `3` deterministic browser E2E tests across `1` suite (`playwright.config.ts`, `npm run test:e2e:browser`) against local Express + Vite without `GEMINI_API_KEY`, exercising `DeterministicFallbackExtractor`, `PrivacyGuard`, `AES-256-GCM`, and `TaskStore`.
* **CI & SAST Automation (`.github/workflows/`):** `.github/workflows/ci.yml` runs lint/typecheck/format, server/client Vitest with coverage, build verification, `eval-holdout`, `security-audit` (blocking `npm audit --audit-level=high` across root, `server/`, and `client/`), and the `e2e-playwright` gate (with a doc-only PR skip optimization); `.github/workflows/codeql.yml` runs CodeQL SAST for `javascript-typescript`.
* **AES-256-GCM Encryption at Rest:** Per-request 256-bit session key supplied over TLS with 96-bit IVs and 128-bit auth tags.
* **Deterministic NER & Offline Fallback:** Algorithmic + regex NER heuristics (PL/DE/EN) and `< 5ms` `DeterministicFallbackExtractor` when Gemini is unreachable or omitted.
* **Demo Controls & PWA Manifest:** `Simulate Offline` demo switch in `PrivacyAuditPanel` and an installable `manifest.webmanifest`.

### Roadmap (Future Goals)
* **Multi-Tenant Authentication (v2.0):** User accounts, authentication, and per-tenant data isolation are not yet implemented.
* **Client-Side E2EE / Passphrase-Derived Keys (v2.0):** The 256-bit random session key is currently persisted in tab-scoped `window.sessionStorage` (`oscar_session_key`), surviving `F5` reloads within the same browser tab and cleared on `logout()` or tab close; cross-tab/cross-device passphrase-derived keys and user auth remain on the v2.0 roadmap.
* **Service Worker Asset Caching:** The PWA manifest is installable, but Service Worker offline asset caching is not yet implemented.
* **Confidential RAG (v2.0):** Encrypted personal document ingestion and masked-context retrieval via Gemini.

---

## Architecture

### End-to-End Sequence & Data Flow

```mermaid
sequenceDiagram
    autonumber
    actor User as User (Voice / Text Memo)
    participant UI as React 18 PWA Client<br/>(WebCrypto + Local Shield)
    participant GW as Express 5 Gateway<br/>(RateLimiter + Zod Guard)
    participant PG as PrivacyGuard Engine<br/>(Deterministic NER + Lemmatizer)
    participant AI as Gemini 2.5 Flash<br/>(or <5ms DeterministicFallbackExtractor)
    participant Crypto as AES-256-GCM Engine<br/>(Envelope Encryption)
    participant DB as Cloud Firestore<br/>(Atomic writeBatch)

    User->>UI: Input Multilingual Voice/Text Memo
    UI->>UI: Real-time Client Privacy Shield Preview ([PERSON_1], [EMAIL_1])
    UI->>GW: POST /api/memos (X-Oscar-Encryption-Key Header)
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
|                           OSCAR CONFIDENTIAL INTAKE PIPELINE (v1.0.0)                             |
+---------------------------------------------------------------------------------------------------+

  [1. Voice / Text Memo]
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
         │  ├── WebCrypto / Node Crypto AES-256-GCM (256-bit session key, 12-byte IV, 16-byte AuthTag)
         │  └── Ephemeral Vault Garbage-Collected & Best-Effort Key Buffer Zeroing (.fill(0))
         ▼
  [6. Google Cloud Firestore Atomic Batch Commit]
         ├── Ciphertext Blob: { ciphertext, iv, authTag, keyId } (Zero Cleartext PII at Rest)
         └── Queryable Metadata: { category, priority, status: "DRAFT", provenance, scheduledDate, tags }
```

---

## Verification & Metrics

OSCAR v1.0.0 currently passes **658 standard Vitest v5 tests across 51 test suites (100% pass rate)** with measured V8 coverage (`server`: **408 tests / 22 suites** @ `96.05%` branch, `99.22%` lines, `99.24%` statements, `99.13%` functions; `client`: **250 tests / 29 suites** @ `90.58%` branch, `95.79%` lines, `94.9%` statements, `96.15%` functions), zero ESLint warnings/errors, and strict TypeScript compilation (`noImplicitAny`, `strictNullChecks`). Separately from those standard Vitest counts, the physically isolated adversarial holdout harness (`.eval-harness/`, `npm run eval:holdout`) passes **28 / 28 tests across 3 suites**, and the Playwright Chromium browser E2E suite (`e2e/oscar.e2e.spec.ts`, `playwright.config.ts`, `npm run test:e2e:browser`) runs **3 deterministic browser E2E tests across 1 suite** against local Express + Vite without `GEMINI_API_KEY` (relying on `DeterministicFallbackExtractor`, `PrivacyGuard`, `AES-256-GCM`, and `TaskStore`). In CI, `.github/workflows/ci.yml` runs `lint-and-typecheck`, `test-server`, `test-client`, `build-verification`, `eval-holdout`, `security-audit` (blocking `npm audit --audit-level=high` across root, `server/`, and `client/`), and `e2e-playwright` (skipping Chromium install and Playwright execution on `pull_request` runs touching only `docs/`, `README.md`, `LICENSE`, or `.gitignore`), while `.github/workflows/codeql.yml` runs CodeQL SAST analysis for `javascript-typescript`.

| Verification Tier | Workspace | Test Suites | Passing Tests | Coverage Gate / Measured | Key Assurance Domains |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **Backend Unit, API & Adversarial** | `server` | 22 | 408 | `>= 95%` Gate (`96.05%` br., `99.22%` lines, `99.24%` stmts, `99.13%` funcs) | Deterministic NER `PrivacyGuard`, `LinguisticNormalizer` (PL/DE/EN), `TemporalResolver`, `EncryptionService` (AES-256-GCM & best-effort memory zeroing), `GeminiOrchestrator`, `DeterministicFallbackExtractor`, `RateLimiter`, `FirestoreTaskStore` (`GoogleAuth` + `verifyConnection()`), `/api/memos`, `/api/tasks`, `/api/health`, `/api/docs`, chaotic multilingual & E2E suites |
| **Frontend Atomic UI, Hooks & Security** | `client` | 29 | 250 | `>= 90%` Gate (`90.58%` br., `95.79%` lines, `94.9%` stmts, `96.15%` funcs) | Atomic Design hierarchy (`atoms`, `molecules`, `organisms`, `views`), `ClientCryptoService` (WebCrypto 256-bit session key in tab-scoped `window.sessionStorage` + AES-GCM), `clientPiiMasker.ts`, `GatewayClient`, `PrivacyAuditPanel`, RFC 5545-style `.ics` Calendar Export, PWA `InstallPrompt`, `zeroPiiLeakage.test.tsx` |
| **Isolated Adversarial Holdout** | `.eval-harness/` | 3 | 28 | Isolated (`npm run eval:holdout`; excluded from unit coverage) | `fallbackAndTemporal.holdout.spec.ts` (9), `privacyGuard.holdout.spec.ts` (11), `cryptoAndStorage.holdout.spec.ts` (8) |
| **Playwright Browser E2E** | `e2e/` | 1 | 3 | Browser E2E (`npm run test:e2e:browser`; local Express + Vite, no `GEMINI_API_KEY`) | `e2e/oscar.e2e.spec.ts` (`playwright.config.ts`): Local PII Shield Preview & Real Confidential Intake, Tab-Scoped Session Key Persistence Across F5 Reload, Simulate Offline Toggle & Local Fallback Flow (`DeterministicFallbackExtractor`, `PrivacyGuard`, `AES-256-GCM`, `TaskStore`) |
| **Static Analysis, Types & SAST** | `root` | — | **0 Errors / 0 Warnings** | **Strict TS + CodeQL + `npm audit`** | ESLint (`@typescript-eslint`), Prettier (`npm run format:check`), TypeScript 5.7 (`tsc --noEmit` & `vite build`), blocking `security-audit` (`npm audit --audit-level=high`), and `.github/workflows/codeql.yml` (CodeQL SAST for `javascript-typescript`) |
| **TOTAL VERIFIED (Standard Suites)** | `server` + `client` | **51 Suites** | **658 / 658 (100%)** | **Server 96.05% br. / 99.22% lines \| Client 90.58% br. / 95.79% lines** | **v1.0.0 Baseline** (+ `28` isolated holdout tests across `3` suites in `.eval-harness/`, and `3` Playwright Chromium browser E2E tests across `1` suite in `e2e/`) |

---

## Project Structure

```text
OSCAR/
├── .github/
│   └── workflows/
│       ├── ci.yml                     # CI pipeline: lint/typecheck/format, Vitest, build, eval-holdout, security-audit, e2e-playwright (skips E2E on doc-only PRs)
│       └── codeql.yml                 # CodeQL SAST workflow (javascript-typescript)
├── e2e/                               # Playwright Chromium browser E2E suite (1 suite, 3 tests)
│   └── oscar.e2e.spec.ts              # Browser E2E tests (PII shield intake, session reload, offline fallback)
├── .eval-harness/                     # Isolated adversarial holdout suite (3 suites, 28 tests)
│   ├── README.md                      # Holdout isolation rules & execution instructions
│   ├── vitest.config.ts               # Holdout Vitest config targeting *.holdout.spec.ts
│   ├── cryptoAndStorage.holdout.spec.ts
│   ├── fallbackAndTemporal.holdout.spec.ts
│   └── privacyGuard.holdout.spec.ts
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
├── client/                            # React 18 + TypeScript + Vite 6.4 PWA (29 suites, 250 tests)
│   ├── public/
│   │   ├── manifest.webmanifest       # Web App Manifest for standalone installation
│   │   ├── icon-192.png / icon-512.png
│   │   ├── icon-maskable-512.png
│   │   └── icon-192.svg / icon-512.svg
│   ├── src/
│   │   ├── main.tsx                   # Client entry point mounting <App />
│   │   ├── App.tsx                    # Root shell: key init, view switcher, footer
│   │   ├── index.css                  # Global responsive layout and component styles
│   │   ├── components/
│   │   │   ├── atoms/                 # Badge, Button, Input, InstallPrompt, PrivacyShieldBadge
│   │   │   ├── molecules/             # CategoryBadge, PrioritySelector, SearchBox, TokenPreviewBadge
│   │   │   └── organisms/             # MemoEditor, PrivacyAuditPanel, TaskCard, TaskList
│   │   ├── hooks/                     # useTasks, useMemos, usePrivacyShield
│   │   ├── services/                  # ClientCryptoService (WebCrypto), GatewayClient
│   │   ├── utils/                     # calendarExport (.ics), clientPiiMasker.ts, logger
│   │   └── views/                     # Dashboard, TaskBoard
│   ├── tests/                         # Vitest + React Testing Library + Zero-PII DOM Security Suite
│   ├── package.json
│   └── package-lock.json
├── server/                            # Node.js + Express 5 + TypeScript Gateway (22 suites, 408 tests)
│   ├── src/
│   │   ├── index.ts                   # HTTP server bootstrap, prod key check, shutdown handlers
│   │   ├── app.ts                     # Express 5 application factory & middleware wiring
│   │   ├── agent/                     # GeminiOrchestrator (@google/genai), DeterministicFallbackExtractor
│   │   ├── gateway/                   # Token-bucket RateLimiter (12 RPM)
│   │   ├── middleware/                # Defensive errorHandler (zero stack-trace / PII leakage)
│   │   ├── privacy/                   # PrivacyGuard (Deterministic Algorithmic + Regex NER)
│   │   ├── routes/                    # memos, tasks, health, docs (OpenAPI / Scalar viewer)
│   │   ├── security/                  # EncryptionService (AES-256-GCM), requestKey derivation
│   │   ├── store/                     # ITaskRepository, FirestoreTaskStore (GoogleAuth + verifyConnection + writeBatch), TaskStore (In-Memory)
│   │   └── utils/                     # Structured logger
│   ├── tests/                         # Unit, Route Integration, Chaotic Multilingual & E2E Test Suites
│   ├── package.json
│   └── package-lock.json
├── .env.example                       # Sanitized environment configuration template
├── firebase.json                      # Firebase Hosting & SPA rewrite configuration
├── LICENSE                            # MIT license notice
├── package.json                       # Workspace root orchestrator (v1.0.0)
├── package-lock.json                  # Root workspace dependency lockfile
├── playwright.config.ts               # Playwright Chromium E2E configuration and local Express/Vite webServer setup
└── README.md                          # Project overview, architecture, and quickstart
```

---

## Quickstart

### Prerequisites
* **Node.js:** `>= 22.0.0` (matching `"engines": { "node": ">=22.0.0" }` across root, `server/`, `client/`, and `shared/` `package.json` files)
* **npm:** `>= 10.0.0`
* **Google Gemini API Key *(Optional)*:** Obtainable from [Google AI Studio](https://aistudio.google.com/app/apikey). If omitted, OSCAR automatically operates using the built-in `< 5ms` `DeterministicFallbackExtractor` rule engine.
* **Google Cloud Firestore *(Optional)*:** If `FIREBASE_PROJECT_ID` / credentials are omitted, the server automatically falls back to the in-memory `TaskStore`.

### 1. Installation & Environment Setup

```bash
# Clone the repository and enter the workspace
git clone https://github.com/lukasmatusiewicz/OSCAR.git
cd OSCAR

# Install dependencies across root, server, and client
npm install
npm --prefix server install
npm --prefix client install

# Copy the sanitized environment template
cp .env.example server/.env
```

Edit `server/.env` as needed (all fields have safe local defaults; `OSCAR_MASTER_KEY` is required only when `NODE_ENV=production` and optional in `NODE_ENV=development`; `FIREBASE_*` and `FIRESTORE_EMULATOR_HOST` are optional when using the in-memory `TaskStore` fallback):

```env
GEMINI_API_KEY=your_gemini_api_key_here
PORT=3000
NODE_ENV=development
CORS_ORIGIN=http://localhost:5173
LOG_LEVEL=info
# Required when NODE_ENV=production (64-char hex or 32-byte Base64):
# OSCAR_MASTER_KEY=your_64_char_hex_or_32_byte_base64_key
# Optional Firestore / Emulator configuration:
# FIREBASE_PROJECT_ID=your_project_id
# FIRESTORE_EMULATOR_HOST=localhost:8080
```

Optionally configure client-side logging in `client/.env`:

```env
VITE_LOG_LEVEL=info
```

> [!IMPORTANT]
> **Security Invariant:** `.gitignore` blocks all `.env*` files (except `.env.example`), `*credentials*.json`, `*service-account*.json`, and `*firebase-adminsdk*.json`. Never commit live API keys or service account keys to version control.

### 2. Start Development Servers

Launch both the Express 5 Gateway (`http://localhost:3000`) and the React 18 Vite PWA (`http://localhost:5173`) concurrently with color-coded streaming logs:

```bash
npm run dev
```

* **Frontend Application:** `http://localhost:5173`
* **Interactive OpenAPI 3.1 Docs (Scalar UI):** `http://localhost:3000/api/docs`
* **Raw OpenAPI 3.1 YAML Specification:** `http://localhost:3000/api/docs/openapi.yaml`
* **Gateway Health Probe:** `http://localhost:3000/api/health`

### 3. Running Tests, Linting & Production Builds

```bash
# Run all 658 standard automated tests across server (408) and client (250)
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

# Run the isolated adversarial holdout harness (28 tests across 3 suites in .eval-harness/)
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
* [**OpenAPI 3.1 Gateway Contract (`docs/spec/openapi.yaml`)**](docs/spec/openapi.yaml) — REST API specification for `/api/memos`, `/api/tasks`, `/api/health`, and `/api/docs` (`v1.0.0`).
* [**Domain & Data Schema Contracts (`docs/spec/contracts.md`)**](docs/spec/contracts.md) — Zod schemas, `EncryptedPayload`, `TaskEntity`, `MemoEntity`, and GDPR/EU AI Act provenance models.
* [**Multi-Agent System & 8 Pillars of Craftsmanship (`docs/spec/multi-agent-system.md`)**](docs/spec/multi-agent-system.md) — Maker-Checker-Critic topology, Principle of Least Privilege (PoLP) matrix, Human-in-the-Loop (HITL) checkpoints, mandatory Pre-Edit Auditors, Documentation Tone Standard, and Pillar 8 Structured Telemetry.
* [**Release Audit Checklist (`docs/spec/release-audit-checklist.md`)**](docs/spec/release-audit-checklist.md) — 7-Area Release Audit gate covering Crypto & Auth, Adversarial Privacy Probes, Spec Parity, Mutation Checks, Resilience, Offline UX, and CI Hygiene.

---

## License

This project is licensed under the [MIT License](LICENSE).
