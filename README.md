# OSCAR — Confidential Document Vault & Privacy Assistant

> **A single-user Confidential Document Vault, manual zero-AI E2EE Tasks workspace, and local-by-default Privacy Lab featuring client-side AES-256-GCM encryption for PDF and EPUB documents, cross-device WebAuthn PRF / PBKDF2 key wrapping, an encrypted IndexedDB offline upload queue, and an installable PWA manifest.**

[![Release](https://img.shields.io/badge/Release-v2.1-blue.svg)](package.json)
[![Architecture](https://img.shields.io/badge/Architecture-Spec--Driven-0A66C2.svg)](docs/spec/architecture.md)
[![Testing](https://img.shields.io/badge/Client%20Tests-469%20(50%20suites)-brightgreen.svg)](#verification--metrics)
[![Coverage](https://img.shields.io/badge/Coverage-Server%2095.37%25%20%7C%20Client%2090.02%25%20br.-brightgreen.svg)](#verification--metrics)
[![Regulatory](https://img.shields.io/badge/Regulatory-EU%20AI%20Act%20Art.%2013%20Provenance%20Fields-purple.svg)](docs/spec/multi-agent-system.md)
[![PWA](https://img.shields.io/badge/PWA-Installable%20Manifest-success.svg)](client/public/manifest.webmanifest)
[![CI / Vitest Pipeline](https://github.com/lukasmatusiewicz/OSCAR/actions/workflows/ci.yml/badge.svg)](https://github.com/lukasmatusiewicz/OSCAR/actions/workflows/ci.yml)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7%2B%20Strict-3178C6.svg)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

---

## Current Scope (v2.1)

OSCAR is currently at **v2.1**, covering the single-user Confidential Document Vault, local BM25 and hybrid semantic document search, Strict Grounded RAG with explicit-consent single-page Vision, standalone Tier-2 GLiNER ONNX NER & embedding worker, encrypted offline upload queue, manual zero-AI E2EE tasks, and v2.1 security/grounding audit fixes.

* **What works today:**
  * **Confidential Document Vault (`VaultView`):** Whole-file client-side `AES-256-GCM` encryption (`0x02` AAD-bound format with `oscar-blob-v1|<uid>|<docId>` additional authenticated data) for **PDF (`application/pdf`)** and **EPUB (`application/epub+zip`)** documents with encrypted metadata, collections, an accessible English drag-and-drop PDF/EPUB dropzone in a responsive 2-column upload layout, direct resumable Firebase Cloud Storage transfer (`storage.rules`, `<= 200 MB`, `contentType == 'application/octet-stream'`, one-time CORS setup via `storage.cors.json.example`) or local/dev `/api/vault/documents/:id/blob` fallback, fail-closed `VaultStorageService` when Firebase is initialized and `currentUser` is `null`, server-side Cloud Storage blob cleanup on `DELETE /api/vault/documents/:id`, a Browser-RAM Document Viewer (`PdfViewerModal`) that revokes ephemeral Blob URLs on close, unmount, or Vault Lock, a locked-vault banner directing users to `Settings` only, and a **zero-knowledge encrypted offline upload queue** (`OfflineUploadQueue.ts`, IndexedDB `oscar_offline_uploads` / `pending_uploads` store) that persists only AES-256-GCM encrypted metadata and `0x02` AAD-bound blobs with `tx.oncomplete` commit gating, auto-flush on `window 'online'` / mount / unlock, 5 s auto-dismiss of the sync success banner when `pendingUploads.length === 0`, and manual `"Retry Sync"` + `"Discard"` controls.
  * **Cross-Device Zero-Knowledge Key Wrapping (`VaultKeyService` & `DeviceTrustStorage`):** Client-generated 256-bit `DEK` held strictly **in-memory** (`KEY_STORE` in `ClientCryptoService.ts`, never persisted to `window.sessionStorage` or Web Storage), wrapped by `webauthn-prf` hardware security keys (`authenticatorAttachment: 'cross-platform'`, `userVerification: 'required'`, optional `VITE_WEBAUTHN_RP_ID`, and `usb`+`nfc` transport augmentation preserving `['internal']`-only) and/or a `pbkdf2-recovery` passphrase slot (`>= 600,000` iterations, `MIN_RECOVERY_PASSPHRASE_LENGTH = 12` enforced on enrollment, with defense-in-depth `PBKDF2_MIN_ITERATIONS` to `PBKDF2_MAX_ITERATIONS = 10_000_000` bounds enforced in `unwrapWithRecoveryPassphrase()`), optimistic concurrency on `PUT /api/vault/keys` (`expectedUpdatedAt` -> HTTP `409 Conflict` `BUNDLE_CONFLICT`), optional "Trust This Device" non-extractable `CryptoKey` in `IndexedDB` (`30`-day default TTL), and an **ephemeral-key warning banner** in `VaultView`.
  * **Theme, Dark Mode & Branding (`useTheme`, `BrandLogo`):** `System` / `Light` / `Dark` color mode selector rendered as accessible segmented `<fieldset>`/`<legend>` radio buttons in `SettingsView`, persisted in `localStorage` (`oscar_theme`) and synchronized with `prefers-color-scheme`, WCAG 2.1 AA dark mode contrast (`--oscar-primary: #2563eb` / `--oscar-primary-hover: #1d4ed8` in dark mode), compact `Privacy Lab` panes, and the `Vault Dial Hexagon` emblem (`BrandLogo.tsx`, `favicon.svg`, `icon-192.svg`, `icon-512.svg`).
  * **Local & Hybrid Document Search (EPUB/PDF BM25 + Semantic Embeddings):** Client-only full-text search inside `VaultView` (`VaultSearchPanel.tsx`) with a persistent upfront `Classic` / `AI` mode toggle (visible before searching, defaulting to `Classic` local BM25, zero AI calls before submit in `AI` mode, and displaying an honest AI-mode disclosure in `AI` mode distinguishing unmasked chunk/query embedding requests sent to the self-hosted embedding worker `oscar-ner-worker` / `POST /api/embed` from masked top-5 excerpts sent to Google Gemini / `POST /api/rag/ask`), plus direct single-document `Ask AI` when a specific document is selected, using lazily loaded `fflate ^0.8.4` (`EpubParserService.ts` with `DOMParser`, `10 MB` per-entry / `50 MB` total zip-bomb caps, `MAX_EPUB_COMPRESSED_BYTES = 25 MB`, `MAX_EPUB_ENTRY_COUNT = 2,000`, and path traversal guard) and `pdfjs-dist ^6.5.438` (`PdfParserService.ts` with injectable loader, `isEvalSupported: false`, `MAX_PDF_PAGES = 500`, `MAX_PDF_CANVAS_DIMENSION = 4,096`, and `hasImages` flag). Extracted chunks validated against `DocumentChunkSchema`, `DocumentIndexSchema` (with optional backwards-compatible `embeddings` and `embeddingModelId`), and `ChunkSearchResultSchema` (`@oscar/shared`) are encrypted with `0x02` AAD in IndexedDB `oscar_doc_index` (`DocumentIndexCache.ts`, fail-closed when Firebase is initialized and `currentUser` is `null`) and ranked locally via `LocalBm25Search.ts` with PL/DE/EN diacritic folding. `Classic` mode remains 100% local BM25. `AI` mode switches the heading to `"Hybrid Content Search (BM25 + Semantic)"`: when `VITE_NER_WORKER_URL` is configured, `EmbedClient.ts` requests batched embeddings (`EMBED_MAX_TEXTS_PER_BATCH = 32`, `EMBED_MAX_TEXT_LENGTH = 2_000`) from `POST /api/embed` on the standalone worker (`server/src/worker/embeddingPipeline.ts` defaulting to `Xenova/multilingual-e5-small`, configurable via `EMBED_MODEL_ID`, reusing `NER_CACHE_DIR` and `NER_ALLOW_REMOTE_MODELS`, offline-by-default safe downloads with sibling traversal blocked in `resolveSafeEmbedPath`, Bearer ID token only, never `X-Oscar-Encryption-Key`, zero DB persistence), caches passage vectors inside the existing `0x02` AAD-encrypted `DocumentIndexCache`, verifies cross-document and query `embeddingModelId` consistency, filters weak semantic matches below `MIN_SEMANTIC_SIMILARITY = 0.2`, fuses BM25 and semantic rankings via `HybridSearch.ts` (`reciprocalRankFusion`, `RRF_DEFAULT_K = 60`), and sends the top 5 excerpts to `POST /api/rag/ask`. When `VITE_NER_WORKER_URL` is unset, `/api/embed` fails or times out, or model IDs mismatch, `AI` mode falls back to pure local BM25 with an inline note. `server/src/app.ts` and the root `Dockerfile` remain free of embedding/ONNX code.
  * **Strict Grounded RAG & Optional Single-Page Vision:** On-demand, zero-persistence question answering over top matched local excerpts (`POST /api/rag/ask` via `RagClient.ts` -> `createRagRouter` -> `RagOrchestrator`, max 5 excerpts in UI / 6 in schema, `<= 2,000` chars each, opaque `Doc N` / `Section N` labels replacing raw `documentTitle` / `chapterTitle` sent to Gemini in both `askGrounded()` and `analyzeVisionPage()`, literal `[TYPE_N]` neutralization to `[LITERAL:TYPE_N]`, two-pass cross-segment PII propagation via `propagateKnownPii` in `RagOrchestrator.ts`, XML sandboxing, Unicode token-boundary citation quote verification with `MIN_QUOTE_CHARS = 16` / `MIN_NUMERIC_QUOTE_CHARS = 3`, stop-word/token-only rejection, deduplication & cap, answer digit-support check, refusal when absent, in-RAM rehydration, `DEFAULT_GEMINI_API_VERSION = 'v1beta'` [fixes `@google/genai@3.0.0` `v1` default returning `404`], optional `GEMINI_MODEL` env override defaulting to `gemini-helium`, `503 AI_UNAVAILABLE` without `GEMINI_API_KEY`, safe non-PII error handling for `RateLimitError`→`429 AI_RATE_LIMITED`, `TimeoutError`→`503 AI_UNAVAILABLE`, `AiUpstreamPayloadError`→`502 AI_UPSTREAM_ERROR`, and `@google/genai` `ApiError` logging [`upstreamStatus`, bounded `upstreamCode`, `model`] and status mapping [`401`/`403`→`502 AI_AUTH_ERROR`, `404`→`502 AI_MODEL_NOT_FOUND`, `429`→`429 AI_RATE_LIMITED`, `503`/`504`→`503 AI_UNAVAILABLE`, other→`502 AI_UPSTREAM_ERROR`], never sends `X-Oscar-Encryption-Key`). Avoid the **Gemini API Free Tier** for private documents (Google may use submitted prompts to improve its models) and use the **Paid Tier** instead (where Google does not use submitted prompts to improve its models). OSCAR masks detected PII before sending excerpts. Optional single-page Vision (`POST /api/rag/vision-page`) runs strictly after an explicit `consentConfirmed: true` dialog on PDF pages flagged with `hasImages` (`<= 2 MB` decoded PNG/JPEG, route-scoped `4mb` JSON parser), and does **not** rehydrate Vision `extractedText` against question tokens.
  * **Single-User Auth, Security Hardening & Rules:** Firebase Auth `Google Sign-In` + server-side `firebase-admin` `ALLOWED_USER_UID` allowlist enforcement with fail-closed production detection (`K_SERVICE` / `NODE_ENV=production`) and explicit dev-only `OSCAR_ALLOW_AUTH_BYPASS=1` opt-in, `app.set('trust proxy', 1)` (`server/src/app.ts`), post-auth UID rate limiting (`apiRateLimiter -> authMiddleware -> uidRateLimiter`), `/api/docs` disabled in production (`!isProd`) and rate-limited with `apiRateLimiter`, linear regex ReDoS hardening on user-controlled text parsing (including tightened `moneyRegex` and `emailRegex` lookbehinds in `shared/src/PiiDetector.ts` for linear-time scaling), owner-UID locked `firestore.rules` and `storage.rules` (`11 / 11` Firebase Emulator rules tests), Firebase Hosting CSP and security headers, `GEMINI_MAX_OUTPUT_TOKENS` FinOps bounds, and a multi-stage non-root Cloud Run `Dockerfile` (`node:24-slim`, `WORKDIR /app/server`, `USER node`, `PORT=8080`) + `.dockerignore`.
  * **Privacy Lab & Manual Tasks (`v2.0` + Tier-2 GLiNER Worker):** Local-by-default, zero-persistence side-by-side PII inspector (`PrivacyLabView` — zero automatic API calls, compact single/two-row Tier-1 counter pill bar above `Input Text`, and round-trip rehydration check), with a unified top **`Apply Tier-2 (GLiNER ONNX)`** `role="switch"` toggle as the sole Tier-2 trigger (`OFF` by default; `ON` overlays non-overlapping GLiNER spans directly onto `Live Masked Output` with exact round-trip rehydration, `Tier-1: X` / `Tier-2: +Y` badges, `600 ms` debounce, `AbortController`, inline loading pill next to the toggle, and immediate revert on `OFF`; comparison results panel retained while the redundant lower `Check with Tier-2 (ONNX NER)` button is removed) that sends text strictly to `VITE_NER_WORKER_URL/api/ner/analyze` via `NerWorkerClient.ts` (Bearer ID token only, zero persistence, zero Gemini calls, never attaches `X-Oscar-Encryption-Key`). Tier-2 runs **`onnx-community/gliner_multi-v2.1`** via pure **`onnxruntime-node` + `AutoTokenizer` from `@huggingface/transformers@4.3.2`** (`glinerRunner.ts` enforces a streaming `ReadableStream` byte cap abort via `MAX_GLINER_MODEL_BYTES` and `redirect: 'manual'` allowlist for `huggingface.co`, `cdn-lfs*.huggingface.co`, and `*.hf.co` with `MAX_REDIRECTS = 5`, HTTPS-only; no `gliner` npm package, avoiding legacy `@xenova/transformers@2.17.2` high-severity advisories and keeping `npm audit --audit-level=high` at `0 vulnerabilities`), returning expanded zero-shot entity types (`PER`, `LOC`, `ORG`, `ADDR`, `DATE`, `ID`, `CONTACT`, `MISC`) across `13` `NER_ENTITY_LABELS` and displaying Tier-2 duration in rounded seconds (e.g. `16.1 s`). Tier-1 `PiiDetector.ts` covers exact character-for-character round-trip rehydration on plain strings, horizontal `[ \t]` whitespace, Unicode boundaries, double-labeled `SECRET_KEY`, structural `PERSON` precision with coordinated-list propagation, labeled `PESEL:` -> `NATIONAL_ID`, labeled `PIN` -> `SECRET_KEY`, labeled deterministic fields (DOB, VIN/FIN, License Plate, Policy/Insurance ID, HSN/TSN), expanded EN/DE/PL labeled `PERSON` triggers, institutional noun guard, corporate legal-entity suffix guard, lowercase English preposition morphological guard, initialed names (`FirstName L.`), expanded DE street suffixes (`*allee`, `*weg`, `*platz`, `*ring`, `*gasse`, `*damm`, `*ufer`, `*chaussee`), US/EN street/unit/ZIP+4 addresses, and `libphonenumber-js` street-number/ZIP+4 false-positive exclusions, flight number exclusion from `PHONE` (1–4 digit codes after a 2-letter uppercase IATA designator and horizontal space), German multi-word city names with lowercase geographic prepositions (`am`, `im`, `an der`, `in der`, `vor dem`, `ob der`, `bei`, `auf`) in the `ADDRESS` postal-city suffix, labeled booking/reservation references (`Booking Reference`, `Reservation Code`, `PNR`, `Buchungscode`, `Reservierungsnummer`, `Nr rezerwacji`, `Kod rezerwacji`) and `PNR-` alphanumeric codes -> `CUSTOMER_ID`, valid IPv4 addresses (`0–255` octets, strict boundaries rejecting version strings/5-octet decimals) -> `CUSTOMER_ID`, general labeled calendar dates (`Check-In`, `Check-Out`, `Mietbeginn`, `Mietende`, `Vertragsbeginn`, `Vertragsende`, `Effective Date`, `Untersuchungsdatum`, `Termin`, `Departure`, `Arrival`, `Data`, `Datum`) reusing `isValidCalendarDate()` -> `NATIONAL_ID`, and a lowercase `PERSON` pronoun/demonstrative/conjunction guard in second-token position for `z`/`ze` phrases (fixing `z maila to`). Also includes server-side `PrivacyGuard` + Gemini structured outputs with a deterministic offline fallback (`DeterministicFallbackExtractor`), manual zero-AI E2EE tasks (`TasksView`) with explicit `Title` + `Description` + `Scheduled Date (optional)` fields, editable custom category tabs (`useTaskCategories.ts`, `oscar_task_categories`), conditional `.ics` export, `"Review: "` prefix removed from manual task default subtask display, obsolete `Action Checklist` subtask list removed from `TaskCard` (`Edit`, `Mark Done` / `Reopen`, `Delete`, and conditional `.ics` preserved), `Review (Drafts)` column/tab removed, unwrapped priority pills (`white-space: nowrap`), `List View` / `Board View` switcher moved to the `Tasks (N found)` results header row, and removal of legacy AI/fallback clutter from manual cards, an installable PWA manifest, an isolated adversarial holdout harness (`.eval-harness/` via `npm run eval:holdout`), `5` Playwright Chromium browser E2E tests across `2` suites (`e2e/oscar.e2e.spec.ts` `3/3` and `e2e/privacyLabCorpus.e2e.spec.ts` `2/2` via `npm run test:e2e:browser`), an opt-in live NER smoke script (`scripts/test-ner-live.mjs` via `npm run test:ner:live`, not run in CI), SHA-pinned GitHub Actions (`firebase-tools@16.0.1`), grouped weekly Dependabot PRs (`minor-and-patch`, `open-pull-requests-limit: 5` in `.github/dependabot.yml`), and CodeQL SAST (`queries: security-extended`).
* **Remaining future goals (not yet implemented):** derived document workflows (renewal tracking, version diffing, auto-filing collections, chapter checklists), multi-tenant authentication, and Service Worker offline asset caching.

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
3. **Automated Verification (`server/tests/`, `client/tests/`, `tests/firestore/`, `.eval-harness/`, `e2e/`, `scripts/`, & `.github/workflows/`):** Standard Vitest v5 unit, integration, adversarial, and DOM privacy tests (`server`: `662` tests / `34` suites @ `95.37%` branch; `client`: `469` tests / `50` suites @ `90.02%` branch; `1,131` total across `84` suites), `415` isolated adversarial holdout tests across `8` suites in `.eval-harness/`, `11` Firebase Emulator security rules tests across `2` suites in `tests/firestore/`, `5` deterministic Playwright Chromium browser E2E tests across `2` suites in `e2e/` (`e2e/oscar.e2e.spec.ts` `3/3` + `e2e/privacyLabCorpus.e2e.spec.ts` `2/2`), an opt-in live NER smoke script (`scripts/test-ner-live.mjs`, not run in CI), and SHA-pinned GitHub Actions CI (including `firebase-tools@16.0.1` and blocking `security-audit` via `npm audit --audit-level=high`) + CodeQL SAST (`javascript-typescript`, `queries: security-extended`) + report-only SonarCloud (`.github/workflows/sonarcloud.yml`, `continue-on-error: true`) workflows + `.github/dependabot.yml`.
4. **Agent Governance (`docs/spec/multi-agent-system.md` & `docs/spec/release-audit-checklist.md`):** Maker-Checker-Critic roles, pre-edit auditors, and release audit checklist.

---

## Overview

OSCAR (**Confidential Document Vault & Privacy Assistant**) is a single-user, zero-knowledge web application centered on a client-encrypted document vault, manual encrypted task management, and a local-by-default PII inspector with an optional Tier-2 ONNX NER worker check.

### 1. Confidential Document Vault (`VaultView`)
* **Whole-File Client-Side Encryption (`AES-256-GCM`):** PDF (`application/pdf`) and EPUB (`application/epub+zip`) files are encrypted in the browser before leaving the device using `0x02` AAD-bound ciphertext (`oscar-blob-v1|<uid>|<docId>`), with random 96-bit IVs and 128-bit authentication tags.
* **Direct Cloud Storage & Fail-Closed Rules:** Encrypted blobs upload directly to Firebase Cloud Storage (`storage.rules`: owner-UID locked, `contentType == 'application/octet-stream'`, `<= 200 MB`), with a local/dev `/api/vault/documents/:id/blob` fallback when `VITE_FIREBASE_STORAGE_BUCKET` is unset. `VaultStorageService` fails closed when Firebase is initialized and `currentUser` is `null`. Deleting a document cleans up the corresponding Cloud Storage object server-side.
* **Browser-RAM Viewer (`PdfViewerModal`):** Decrypted documents render strictly from in-memory `Blob` URLs, with `URL.revokeObjectURL` called on modal close, unmount, or Vault Lock.
* **Zero-Knowledge Offline Upload Queue (`OfflineUploadQueue.ts`):** When offline, encrypted metadata and `0x02` AAD-bound blobs are persisted in IndexedDB (`oscar_offline_uploads` / `pending_uploads`), with automatic flush on reconnect/mount/unlock plus manual `"Retry Sync"` and `"Discard"` controls.
* **Local & Hybrid Encrypted Search (`VaultSearchPanel.tsx`):** Persistent upfront `Classic` / `AI` mode toggle (visible before searching, defaults to `Classic` local BM25, zero AI calls before submit in `AI` mode, and displays an honest AI-mode disclosure distinguishing unmasked chunks/query sent to the self-hosted embedding worker `oscar-ner-worker` / `POST /api/embed` from masked top-5 excerpts sent to Google Gemini / `POST /api/rag/ask`), with direct single-document `Ask AI` when a specific document is selected. EPUB (`EpubParserService.ts` via lazy `fflate ^0.8.4` + `DOMParser`, `10 MB` per-entry / `50 MB` total zip-bomb caps, `MAX_EPUB_COMPRESSED_BYTES = 25 MB`, `MAX_EPUB_ENTRY_COUNT = 2,000`, path traversal guard) and PDF (`PdfParserService.ts` via lazy `pdfjs-dist ^6.5.438`, injectable loader, `isEvalSupported: false`, `MAX_PDF_PAGES = 500`, `MAX_PDF_CANVAS_DIMENSION = 4,096`, `hasImages` flag) documents are parsed locally in browser memory into chunks validated by `DocumentChunkSchema`, `DocumentIndexSchema` (optional `embeddings` and `embeddingModelId`), and `ChunkSearchResultSchema` (`@oscar/shared`). Indexes are encrypted with `0x02` AAD in IndexedDB `oscar_doc_index` (`DocumentIndexCache.ts`, fail-closed when Firebase is initialized and `currentUser` is `null`) and queried locally with `LocalBm25Search.ts` (PL/DE/EN diacritic folding). `Classic` mode remains 100% local BM25. `AI` mode displays `"Hybrid Content Search (BM25 + Semantic)"`: when `VITE_NER_WORKER_URL` is configured, `EmbedClient.ts` calls `${VITE_NER_WORKER_URL}/api/embed` (Bearer ID token only, never `X-Oscar-Encryption-Key`, batched at `EMBED_MAX_TEXTS_PER_BATCH = 32`, `EMBED_MAX_TEXT_LENGTH = 2_000`), caches passage embeddings inside `DocumentIndexCache`, verifies cross-document and query `embeddingModelId` consistency, filters weak matches below `MIN_SEMANTIC_SIMILARITY = 0.2`, fuses BM25 + semantic rankings via `HybridSearch.ts` (`cosineSimilarity`, `rankChunksBySemanticSimilarity`, `reciprocalRankFusion` with `RRF_DEFAULT_K = 60`, `searchChunksHybrid`), and falls back to pure local BM25 with an inline note when `VITE_NER_WORKER_URL` is unset, `/api/embed` fails/times out, or model IDs mismatch.
* **Strict Grounded RAG (`POST /api/rag/ask`):** From local BM25 results, users can ask a question against the top 3–5 excerpts (max 5 in UI / 6 in schema, `<= 2,000` chars each). `RagOrchestrator` neutralizes literal `[TYPE_N]` shapes to `[LITERAL:TYPE_N]`, masks PII across the question and chunks using two-pass cross-segment propagation (`propagateKnownPii`), replaces raw `documentTitle` / `chapterTitle` with opaque `Doc N` / `Section N` labels sent to Gemini in both `askGrounded()` and `analyzeVisionPage()`, wraps inputs in XML boundary tags, calls Gemini (`DEFAULT_GEMINI_API_VERSION = 'v1beta'`, fixing `@google/genai@3.0.0` `v1` default returning `404`; default `gemini-helium`, overridable via `GEMINI_MODEL`), verifies every citation `chunkId` and quote on Unicode token boundaries (`MIN_QUOTE_CHARS = 16`, `MIN_NUMERIC_QUOTE_CHARS = 3`, stop-word/token-only rejection, deduplication & cap), performs an answer digit-support check, refuses when the answer is absent, and rehydrates tokens strictly in RAM. Requests are zero-persistence (no DB writes), never attach `X-Oscar-Encryption-Key`, and return HTTP `503 AI_UNAVAILABLE` if `GEMINI_API_KEY` is unset. Upstream errors map safely: `RateLimitError`→`429 AI_RATE_LIMITED`, `TimeoutError`→`503 AI_UNAVAILABLE`, `AiUpstreamPayloadError`→`502 AI_UPSTREAM_ERROR`, and `@google/genai` `ApiError` logs only non-PII fields (`upstreamStatus`, bounded `upstreamCode`, `model`) mapping `401`/`403`→`502 AI_AUTH_ERROR`, `404`→`502 AI_MODEL_NOT_FOUND`, `429`→`429 AI_RATE_LIMITED`, `503`/`504`→`503 AI_UNAVAILABLE`, and other statuses→`502 AI_UPSTREAM_ERROR`. Avoid the **Gemini API Free Tier** for private documents (Google may use submitted prompts to improve its models) and use the **Paid Tier** instead (where Google does not use submitted prompts to improve its models). OSCAR masks detected PII before sending excerpts.
* **Optional Single-Page Vision (`POST /api/rag/vision-page`):** Strictly opt-in via an explicit `consentConfirmed: true` dialog on PDF pages flagged with `hasImages` only (never sent automatically for plain-text pages). Uses `PdfParserService.renderPageToPngBase64` (`<= 2 MB` decoded PNG/JPEG), a route-scoped `4mb` JSON parser on `/api/rag/vision-page`, Bearer-only auth (never `X-Oscar-Encryption-Key`), PII masking on the optional question, opaque `Doc N` / `Section N` labels, no rehydration of Vision `extractedText` against question tokens, and zero DB persistence.
* **Cross-Device Key Wrapping & Single-User Auth:** A client-generated 256-bit Vault `DEK` stays strictly in memory (`KEY_STORE` in `ClientCryptoService.ts`, never persisted to `window.sessionStorage`). It is wrapped using `2× YubiKey WebAuthn PRF` slots (`authenticatorAttachment: 'cross-platform'`, `userVerification: 'required'`, `usb`+`nfc` transports, optional `VITE_WEBAUTHN_RP_ID`) and/or a `PBKDF2-SHA256` recovery passphrase (`>= 600,000` iterations, `MIN_RECOVERY_PASSPHRASE_LENGTH = 12` enforced on enrollment). Server access is gated by single-user `ALLOWED_USER_UID` fail-closed authentication.

### 2. Manual Zero-AI E2EE Tasks (`TasksView`)
* **Explicit Manual Entry:** Tasks are created manually with explicit `Title`, `Description`, and `Scheduled Date (optional)` fields and encrypted client-side before storage. Legacy AI/fallback badges and clutter, the `"Review: "` prefix on manual task default subtask display, the obsolete `Action Checklist` subtask list on `TaskCard` (`Edit`, `Mark Done` / `Reopen`, `Delete`, and conditional `.ics` preserved), and the `Review (Drafts)` column/tab have been removed. Priority pills stay unwrapped (`white-space: nowrap`), and the `List View` / `Board View` switcher lives in the `Tasks (N found)` results header row.
* **Custom Category Tabs & Calendar Export:** Editable custom category tabs are persisted via `useTaskCategories.ts` (`oscar_task_categories`). Scheduled tasks conditionally expose RFC 5545-style `.ics` calendar export (without 75-octet line folding).

### 3. Local-by-Default Side-by-Side Privacy Lab (`PrivacyLabView`)
* **Local by Default, Zero Persistence:** All masking runs locally in the browser by default using the shared deterministic `PrivacyGuard` engine (`@oscar/shared`). Zero automatic API calls are made, and nothing is saved to disk or storage.
* **Optional Tier-2 Overlay (`Apply Tier-2 (GLiNER ONNX)`):** When `VITE_NER_WORKER_URL` is configured, the top **`Apply Tier-2 (GLiNER ONNX)`** `role="switch"` toggle is the sole Tier-2 trigger (`OFF` by default; the redundant lower `Check with Tier-2 (ONNX NER)` button has been removed while the comparison results panel is retained). Enabling it overlays non-overlapping GLiNER spans directly onto `Live Masked Output` with exact round-trip rehydration, `Tier-1: X` / `Tier-2: +Y` badges, `600 ms` debounce, `AbortController`, and an inline loading pill next to the toggle; switching it `OFF` reverts immediately. Requests go via `NerWorkerClient.ts` to `VITE_NER_WORKER_URL/api/ner/analyze` with the Firebase Bearer ID token only—zero persistence, zero Gemini calls, and `X-Oscar-Encryption-Key` is never attached. The worker executes **`onnx-community/gliner_multi-v2.1`** via pure **`onnxruntime-node` + `AutoTokenizer` from `@huggingface/transformers@4.3.2`** (zero `gliner` npm package, avoiding legacy `@xenova/transformers@2.17.2` high-severity advisories and keeping `npm audit --audit-level=high` at `0 vulnerabilities`). It supports `NER_ENTITY_LABELS` (`13` zero-shot labels) mapped to `8` entity types (`PER`, `LOC`, `ORG`, `ADDR`, `DATE`, `ID`, `CONTACT`, `MISC`) with configurable `NER_CONFIDENCE_THRESHOLD` (default `0.4`).
* **Compact Counter Bar, Duration & Rehydration Check:** Displays a compact single/two-row Tier-1 counter pill bar above **`Input Text`** (with counters summing to the exact total), `Tier-1: X` / `Tier-2: +Y` badges, and an opt-in `"Verify Rehydration"` round-trip check. Tier-2 analysis duration is displayed in rounded seconds (e.g. `16.1 s`).
* **Detection Scope, Tier-1 Hardening & Worker Operational Notes:** Uses `libphonenumber-js` (`PHONE`, with street-number/ZIP+4 false-positive exclusions), generalized PL/DE/EN `HEALTH_DATA`, and structured validators (`SECRET_KEY`, `IBAN`, `NATIONAL_ID`, `CUSTOMER_ID`, `EMAIL`, `AMOUNT_MONEY`, `ADDRESS`). Tier-1 `PiiDetector.ts` hardening covers exact character-for-character round-trip rehydration on plain strings, horizontal `[ \t]` whitespace matching, Unicode boundaries, double-labeled `SECRET_KEY`, structural `PERSON` precision with coordinated-list propagation, labeled `PESEL:` -> `NATIONAL_ID`, labeled `PIN` -> `SECRET_KEY`, labeled deterministic fields (DOB, VIN/FIN, License Plate, Policy/Insurance ID, HSN/TSN), expanded EN/DE/PL labeled `PERSON` triggers, institutional noun guard, corporate legal-entity suffix guard, lowercase English preposition morphological guard, initialed names (`FirstName L.`), expanded DE street suffixes (`*allee`, `*weg`, `*platz`, `*ring`, `*gasse`, `*damm`, `*ufer`, `*chaussee`), and US/EN street/unit/ZIP+4 addresses, flight number exclusion from `PHONE` (1–4 digit codes after a 2-letter uppercase IATA designator and horizontal space), German multi-word city names with lowercase geographic prepositions (`am`, `im`, `an der`, `in der`, `vor dem`, `ob der`, `bei`, `auf`) in the `ADDRESS` postal-city suffix, labeled booking/reservation references (`Booking Reference`, `Reservation Code`, `PNR`, `Buchungscode`, `Reservierungsnummer`, `Nr rezerwacji`, `Kod rezerwacji`) and `PNR-` alphanumeric codes -> `CUSTOMER_ID`, valid IPv4 addresses (`0–255` octets, strict boundaries rejecting version strings/5-octet decimals) -> `CUSTOMER_ID`, general labeled calendar dates (`Check-In`, `Check-Out`, `Mietbeginn`, `Mietende`, `Vertragsbeginn`, `Vertragsende`, `Effective Date`, `Untersuchungsdatum`, `Termin`, `Departure`, `Arrival`, `Data`, `Datum`) reusing `isValidCalendarDate()` -> `NATIONAL_ID`, and a lowercase `PERSON` pronoun/demonstrative/conjunction guard in second-token position for `z`/`ze` phrases (fixing `z maila to`). Because Tier-1 is rule-based, lowercase or standalone un-cued names and multi-word cities without street context may still be missed unless the `Apply Tier-2 (GLiNER ONNX)` switch toggle is enabled. Operational considerations for the Tier-2 worker: ONNX weights (`MODEL_CANDIDATES`: primary `onnx/model_fp16.onnx`, fallback `onnx/model.onnx`) are large and add cold-start latency on Cloud Run, tokenizer files must be downloaded/cached alongside the ONNX model in `NER_CACHE_DIR`, and `NER_ALLOW_REMOTE_MODELS=true` is required when weights are not pre-baked into the container image. For manual verification outside CI, `scripts/test-ner-live.mjs` (`npm run test:ner:live`) reads `VITE_NER_WORKER_URL` and optional `NER_WORKER_AUTH_TOKEN` without printing tokens or real deployment URLs.

### 4. Backend / Legacy Memo Intake Pipeline (`POST /api/memos`)
* **Secondary Backend Capability:** OSCAR retains the earlier `POST /api/memos` server pipeline (`GeminiOrchestrator` with `@google/genai` `DEFAULT_GEMINI_API_VERSION = 'v1beta'` [fixing `@google/genai@3.0.0` `v1` default returning `404`] and `gemini-helium` structured outputs, overridable via `GEMINI_MODEL`, + `<user_memo>` XML sandboxing, falling back in `< 5ms` to `DeterministicFallbackExtractor` on timeout or quota exhaustion).
* **Domain-Separated HKDF Subkey:** When invoked, `/api/memos` and `/api/tasks` derive an `HKDF-SHA-256` task subkey (`oscar-task-v1` / `oscar-task-subkey-salt-v1`) sent over TLS in `X-Oscar-Encryption-Key`. The raw Vault `DEK` is never sent to the server or stored in `window.sessionStorage`.

### 5. Structured Telemetry, Responsive UI & PWA Manifest
* **Zero-PII Logging:** Structured console/JSON telemetry (`debug`, `info`, `warn`, `error`) with correlation IDs and latency metrics across client and server, avoiding raw PII or key material.
* **Mobile-First UI & Bundle Splitting:** Responsive down to `360px` with `Light` / `Dark` / `System` theme support (`useTheme`), Product Separation tabs (`Vault` / `Tasks` / `Privacy Lab` / `Settings`), `Vault Dial Hexagon` emblem (`BrandLogo.tsx`), and Vite `6.4` `manualChunks` splitting (`firebase`, `libphonenumber`, `zod`, `react-vendor`, `fflate`, `pdfjs`).

---

## Known Limitations & Roadmap

### What Works Today
* **Single-User Confidential Document Vault (`v2.1`):** Whole-PDF (`application/pdf`) and EPUB (`application/epub+zip`) client-side `AES-256-GCM` encryption with `0x02` AAD binding (`oscar-blob-v1|<uid>|<docId>`), Firebase Cloud Storage resumable transfers (`storage.rules` with `contentType == 'application/octet-stream'` + `storage.cors.json.example`) or local `/api/vault/documents/:id/blob` fallback, fail-closed `VaultStorageService` and `DocumentIndexCache` when Firebase is initialized and `currentUser` is `null`, server-side Cloud Storage blob cleanup on `DELETE /api/vault/documents/:id`, zero-knowledge encrypted offline upload queue (`OfflineUploadQueue.ts`, IndexedDB `oscar_offline_uploads` / `pending_uploads`, `tx.oncomplete` commit gating, auto-flush on `window 'online'` / mount / unlock, manual `"Retry Sync"` + `"Discard"`), and Browser-RAM Document Viewer with Blob URL revocation.
* **Cross-Device Zero-Knowledge Key Wrapping:** Direct physical YubiKey targeting (`authenticatorAttachment: 'cross-platform'`, `userVerification: 'required'`, optional `VITE_WEBAUTHN_RP_ID`, and `usb`+`nfc` transport augmentation preserving `['internal']`-only), `pbkdf2-recovery` passphrase slot (`MIN_RECOVERY_PASSPHRASE_LENGTH = 12` enforced on enrollment; `PBKDF2_MIN_ITERATIONS` to `PBKDF2_MAX_ITERATIONS = 10_000_000` bounds enforced in `unwrapWithRecoveryPassphrase()`), `PUT /api/vault/keys` optimistic concurrency (`expectedUpdatedAt` -> HTTP `409 Conflict` `BUNDLE_CONFLICT`), optional "Trust This Device" `IndexedDB` key (`30`-day default TTL), strictly in-memory `DEK` (`KEY_STORE`), and ephemeral-key warning when no persistent bundle is enrolled.
* **Automated Test Suite:** Server verified at **`662` tests across `34` suites (`95.37%` branch coverage)**; client verified at **`469` tests across `50` suites (`90.02%` branch coverage)** — **`1,131` total standard Vitest tests across `84` suites**.
* **Isolated Adversarial Holdout Harness (`.eval-harness/`):** **`415 / 415` passing holdout tests across `8` suites** (`npm run eval:holdout`), physically excluded from standard unit test counts and coverage graphs.
* **Firebase Emulator Security Rules (`tests/firestore/`):** **`11 / 11` passing tests across `2` suites** (`firestore.rules.spec.ts` `5`, `storage.rules.spec.ts` `6`).
* **Playwright Chromium Browser E2E (`e2e/`):** `5` deterministic browser E2E tests across `2` suites (`e2e/oscar.e2e.spec.ts` `3/3` + `e2e/privacyLabCorpus.e2e.spec.ts` `2/2` using `e2e/fixtures/piiCorpus10.ts`; `playwright.config.ts` sets `VITE_NER_WORKER_URL: 'http://127.0.0.1:4199'` in `buildClientEnv()` so mocked Tier-2 E2E runs in CI without skipping) via `npm run test:e2e:browser` against local Express + Vite without `GEMINI_API_KEY`, exercising `DeterministicFallbackExtractor`, `PrivacyGuard`, `AES-256-GCM`, and `TaskStore`.
* **CI, Security Headers, Container & SAST Automation:** `.github/workflows/ci.yml` (SHA-pinned actions, `firebase-tools@16.0.1`) runs lint/typecheck/format, server/client Vitest with coverage, build verification, `eval-holdout`, `firestore-rules-emulator`, `security-audit` (blocking `npm audit --audit-level=high` across root, `server/`, and `client/`), and `e2e-playwright` (with a doc-only PR skip optimization); `.github/workflows/codeql.yml` runs CodeQL SAST (`javascript-typescript`, `queries: security-extended`); `.github/workflows/sonarcloud.yml` runs report-only SonarCloud analysis (`continue-on-error: true`, skipped if `SONAR_TOKEN` is unset); `.github/dependabot.yml` manages automated updates; `firebase.json` enforces Hosting CSP and HTTP security headers; `Dockerfile` (`node:24-slim`, `WORKDIR /app/server`, `USER node`, `PORT=8080`) + `.dockerignore` package the non-root Cloud Run API server.
* **Strict Grounded RAG & Optional Single-Page Vision (Step A2 + v2.1 Audit Fixes):** Stateless, zero-persistence `POST /api/rag/ask` (top 3–5 excerpts, max 5 UI / 6 schema, `<= 2,000` chars each, literal `[TYPE_N]` neutralization, two-pass cross-segment `propagateKnownPii`, XML sandboxing, Unicode token-boundary quote matching with `MIN_QUOTE_CHARS = 16` / `MIN_NUMERIC_QUOTE_CHARS = 3`, answer digit-support check, dedup & cap, refusal when absent, in-RAM rehydration, `503 AI_UNAVAILABLE` without key, Bearer-only auth) and opt-in `POST /api/rag/vision-page` (`consentConfirmed: true` dialog on PDF `hasImages` pages only, `<= 2 MB` decoded PNG/JPEG, route-scoped `4mb` JSON parser, no `extractedText` rehydration).
* **Dark Mode, Tasks & Branding Polish:** `Light`/`Dark`/`System` theme toggle (`useTheme`) with WCAG 2.1 AA dark mode contrast, compact `Privacy Lab` panes, manual `Tasks` with `Title` + `Description` fields and editable custom category tabs (`useTaskCategories.ts`, `oscar_task_categories`), conditional `.ics` export, `Vault Dial Hexagon` emblem (`BrandLogo.tsx`, `favicon.svg`, `icon-192.svg`, `icon-512.svg`), and an installable `manifest.webmanifest`.

### Roadmap (Future Goals — Post-v2.1)
* **Multi-Tenant Authentication:** Multi-user accounts and organization isolation beyond the current single-user `ALLOWED_USER_UID` allowlist.
* **Service Worker Asset Caching:** The PWA manifest is installable, but Service Worker offline asset caching is not yet implemented.
* **Derived Document Workflows:** Deadline/renewal tracking, document version diffing, auto-filing collections, and chapter checklists.

---

## Architecture

### Vault, Key Wrapping & Offline Queue Flow (`v2.1`)

```mermaid
sequenceDiagram
    autonumber
    actor User as Single Owner
    participant Client as React 18 PWA<br/>(In-Memory DEK / KEY_STORE)
    participant KeyWrap as WebAuthn PRF (2x YubiKey)<br/>/ PBKDF2-SHA256
    participant IDB as IndexedDB Queue<br/>(oscar_offline_uploads)
    participant API as Express 5 Gateway<br/>(ALLOWED_USER_UID + RateLimit)
    participant FS as Cloud Firestore<br/>(Metadata & Key Bundle)
    participant GCS as Firebase Cloud Storage<br/>(octet-stream, <= 200 MB)

    User->>Client: Unlock Vault (YubiKey or Recovery Passphrase)
    Client->>API: GET /api/vault/keys (Bearer Firebase ID Token)
    API->>FS: Fetch encrypted key bundle
    FS-->>API: Wrapped DEK slots + updatedAt
    API-->>Client: Wrapped bundle
    Client->>KeyWrap: Unwrap 256-bit DEK strictly in RAM
    KeyWrap-->>Client: Raw DEK in KEY_STORE (never sessionStorage)

    User->>Client: Upload PDF / EPUB
    Client->>Client: Encrypt blob (AES-256-GCM, 0x02 AAD: oscar-blob-v1|uid|docId)
    Client->>Client: Encrypt document metadata (AES-256-GCM)

    alt Online
        Client->>API: POST /api/vault/documents (encrypted metadata)
        API->>FS: Persist metadata record
        Client->>GCS: Direct resumable PUT (application/octet-stream)
        Note over Client,GCS: Local dev fallback: PUT /api/vault/documents/:id/blob
        GCS-->>Client: 200 OK
    else Offline
        Client->>IDB: Persist ciphertext blob + encrypted metadata (tx.oncomplete)
        Note over Client,IDB: Auto-flush on online / mount / unlock or manual Retry Sync / Discard
    end

    User->>Client: View Document (RAM)
    Client->>GCS: Download ciphertext blob
    Client->>Client: Decrypt in RAM -> URL.createObjectURL(blob)
    User->>Client: Close Viewer / Unmount / Lock Vault
    Client->>Client: URL.revokeObjectURL(blobUrl)
```

### Vault Pipeline Overview

```text
+---------------------------------------------------------------------------------------------------+
|                            OSCAR v2.1 VAULT & KEY-WRAPPING ARCHITECTURE                           |
+---------------------------------------------------------------------------------------------------+

  [Client Browser (In-Memory Only)]
    ├── 256-bit Vault DEK (KEY_STORE) ──► Never stored in window.sessionStorage or sent to server
    ├── Key Wrapping: 2x YubiKey WebAuthn PRF (cross-platform, usb+nfc) | PBKDF2-SHA256 (>= 600k)
    ├── Optional Device Trust: non-extractable CryptoKey in IndexedDB (30-day default TTL)
    ├── PDF / EPUB Ciphertext: AES-256-GCM with 0x02 AAD ("oscar-blob-v1|<uid>|<docId>")
    ├── Browser-RAM Viewer: PdfViewerModal with strict URL.revokeObjectURL on close/unmount/lock
    └── Offline Queue: IndexedDB "oscar_offline_uploads" (ciphertext only, auto-flush + Retry/Discard)
               │                                                    │
               ▼ (Encrypted Metadata + Bearer Token)                ▼ (Encrypted Octet-Stream Blob)
  [Express 5 Gateway (Cloud Run)]                      [Firebase Cloud Storage]
    ├── ALLOWED_USER_UID fail-closed auth                ├── Owner-UID storage.rules
    ├── post-auth UID rate limiter                       ├── contentType == 'application/octet-stream'
    └── Cloud Firestore (keys, vault docs, tasks)        └── Server-side blob cleanup on DELETE

  Strict Grounded RAG & Optional Single-Page Vision (Step A2, stateless / zero DB persistence):
    Client (RagClient.ts) ──[Bearer ID Token ONLY, never X-Oscar-Encryption-Key]──►
      POST /api/rag/ask | POST /api/rag/vision-page (route-scoped 4mb JSON parser)
      -> createRagRouter -> RagOrchestrator -> PrivacyGuard.mask -> Gemini Flash
      -> citation chunkId verification (or refusal) -> in-RAM rehydration

  Optional Tier-2 GLiNER ONNX NER & Embedding Worker:
    Client (NerWorkerClient) ──[Bearer ID Token ONLY, no X-Oscar-Encryption-Key]──►
      VITE_NER_WORKER_URL/api/ner/analyze (Dockerfile.worker, onnx-community/gliner_multi-v2.1)
      Pure onnxruntime-node + AutoTokenizer (@huggingface/transformers@4.3.2); zero gliner npm pkg.
      Zero persistence, zero Gemini calls; results reconciled locally via NerReconciler.
    Client (EmbedClient) ──[Bearer ID Token ONLY, no X-Oscar-Encryption-Key]──►
      VITE_NER_WORKER_URL/api/embed (embeddingPipeline.ts, Xenova/multilingual-e5-small default)
      apiRateLimiter -> authMiddleware (checkRevoked: true) -> uidRateLimiter -> json(256kb).
      Zero DB persistence, zero raw text/vector logs; server/src/app.ts & Dockerfile free of ONNX.

  Secondary / Legacy Backend Pipeline (POST /api/memos):
    Uses an HKDF-SHA-256 domain-separated task subkey ("oscar-task-v1") over TLS with
    PrivacyGuard + GeminiOrchestrator (or <5ms DeterministicFallbackExtractor).
    The raw Vault DEK never leaves client memory.
```

---

## Verification & Metrics

OSCAR (`v2.1`) enforces strict V8 branch coverage thresholds (`>= 95%` on `server`, `>= 90%` on `client`), zero ESLint warnings/errors, and strict TypeScript compilation (`noImplicitAny`, `strictNullChecks`). Combined standard Vitest totals **1,131 tests across 84 suites**: `server` is at **662 tests across 34 suites (`95.37%` branch coverage)** and `client` is at **469 tests across 50 suites (`90.02%` branch coverage)**. Separately from standard Vitest counts, the physically isolated adversarial holdout harness (`.eval-harness/`, `npm run eval:holdout`) passes **415 / 415 tests across 8 suites**, Firebase Emulator security rules (`tests/firestore/`) pass **11 / 11 tests across 2 suites**, and the Playwright Chromium browser E2E suite (`e2e/`, `playwright.config.ts`, `npm run test:e2e:browser`) runs **5 deterministic browser E2E tests across 2 suites** (`e2e/oscar.e2e.spec.ts` `3/3` + `e2e/privacyLabCorpus.e2e.spec.ts` `2/2` using `e2e/fixtures/piiCorpus10.ts`; `playwright.config.ts` sets `VITE_NER_WORKER_URL: 'http://127.0.0.1:4199'` in `buildClientEnv()` so mocked Tier-2 E2E runs in CI without skipping) against local Express + Vite without `GEMINI_API_KEY`. In CI, `.github/workflows/ci.yml` (SHA-pinned actions, `firebase-tools@16.0.1`) runs `lint-and-typecheck`, `test-server`, `test-client`, `build-verification`, `eval-holdout`, `firestore-rules-emulator`, `security-audit` (blocking `npm audit --audit-level=high` across root, `server/`, and `client/`), and `e2e-playwright` (skipping Chromium install and Playwright execution on `pull_request` runs touching only `docs/`, `README.md`, `LICENSE`, or `.gitignore`), `.github/workflows/codeql.yml` runs CodeQL SAST analysis (`javascript-typescript`, `queries: security-extended`), and `.github/workflows/sonarcloud.yml` runs report-only SonarCloud analysis (`continue-on-error: true`, skipped if `SONAR_TOKEN` is unset).

| Verification Tier | Workspace | Test Suites | Passing Tests | Coverage Gate / Measured | Key Assurance Domains |
| :--- | :--- | :---: | :---: | :---: | :--- |
| **Backend Unit, API & Adversarial** | `server` | 34 | 662 | `>= 95%` Gate (`95.37%` br.) | Deterministic NER `PrivacyGuard`, `libphonenumber-js` `PHONE`, generalized `HEALTH_DATA`, `LinguisticNormalizer` (PL/DE/EN), `TemporalResolver`, `EncryptionService`, `GeminiOrchestrator`, `RagOrchestrator`, `DeterministicFallbackExtractor`, `RateLimiter`, `rateLimit` (IP + post-auth UID), `firebaseAuth` (fail-closed `K_SERVICE`/`NODE_ENV=production` + explicit `OSCAR_ALLOW_AUTH_BYPASS=1`), `Firestore*Store`, Tier-2 GLiNER & embedding worker (`glinerRunner`, `embeddingPipeline`, `nerApp`), `/api/memos`, `/api/tasks`, `/api/rag/ask`, `/api/rag/vision-page`, `/api/vault/keys` (`409 BUNDLE_CONFLICT`), `/api/vault/documents` (blob cleanup), `/api/health`, `/api/docs` (`!isProd`) |
| **Frontend Atomic UI, Hooks & Security** | `client` | 50 | 469 | `>= 90%` Gate (`90.02%` br.) | Atomic Design hierarchy (`atoms`, `molecules`, `organisms`, `views`), `useTheme`, `useTaskCategories`, `VaultView` (PDF + EPUB + offline queue UI), `VaultSearchPanel` (`LocalBm25Search`, `HybridSearch`, `EmbedClient`, `DocumentIndexCache`, `EpubParserService`, `PdfParserService`, `RagClient`), `PdfViewerModal`, `PrivacyLabView` (local side-by-side inspector with unified `Apply Tier-2 (GLiNER ONNX)` switch toggle), `SettingsView`, `VaultKeyService` (`cross-platform`, `userVerification: 'required'`, `usb`+`nfc`, `MIN_RECOVERY_PASSPHRASE_LENGTH = 12`, `PBKDF2_MAX_ITERATIONS`), `VaultStorageService` (`0x02` AAD, fail-closed without `currentUser`), `OfflineUploadQueue` (`oscar_offline_uploads`), `DeviceTrustStorage`, `ClientCryptoService` (in-memory `KEY_STORE`, HKDF task subkey), `clientPiiMasker.ts`, `GatewayClient`, `.ics` Export, PWA `InstallPrompt`, `zeroPiiLeakage.test.tsx` |
| **Isolated Adversarial Holdout** | `.eval-harness/` | 8 | 415 | Isolated (`npm run eval:holdout`; excluded from unit coverage) | `415 / 415` adversarial holdout tests across `8` suites |
| **Firebase Emulator Security Rules** | `tests/firestore/` | 2 | 11 | Emulator (`@firebase/rules-unit-testing`) | `firestore.rules.spec.ts` (5), `storage.rules.spec.ts` (6 — owner-UID lock, `contentType == 'application/octet-stream'`, `<= 200 MB`) |
| **Playwright Browser E2E** | `e2e/` | 2 | 5 | Browser E2E (`npm run test:e2e:browser`; local Express + Vite, no `GEMINI_API_KEY`) | `e2e/oscar.e2e.spec.ts` (3/3: `Vault` PDF E2EE + collection filter + RAM preview, manual `Tasks` + custom category tabs + F5 reload persistence, local side-by-side `Privacy Lab` with rehydration check) + `e2e/privacyLabCorpus.e2e.spec.ts` (2/2 using `e2e/fixtures/piiCorpus10.ts` with mocked Tier-2 NER worker via `VITE_NER_WORKER_URL: 'http://127.0.0.1:4199'` in `buildClientEnv()`) |
| **Static Analysis, Types & SAST** | `root` | — | **0 Errors / 0 Warnings** | **Strict TS + CodeQL + SonarCloud + `npm audit`** | ESLint (`@typescript-eslint`), Prettier (`npm run format:check`), TypeScript 5.7 (`tsc --noEmit` & `vite build`), blocking `security-audit` (`npm audit --audit-level=high`), `.github/workflows/codeql.yml` (CodeQL SAST `javascript-typescript`, `queries: security-extended`), and report-only `.github/workflows/sonarcloud.yml` |

---

## Project Structure

```text
OSCAR/
├── .github/
│   ├── dependabot.yml                 # Weekly minor-and-patch update groups (open-pull-requests-limit: 5) for npm & GitHub Actions
│   └── workflows/
│       ├── ci.yml                     # SHA-pinned CI pipeline (firebase-tools@16.0.1): lint/typecheck/format, Vitest, build, eval-holdout, firestore-rules-emulator, security-audit, e2e-playwright
│       ├── codeql.yml                 # SHA-pinned CodeQL SAST workflow (javascript-typescript, queries: security-extended)
│       └── sonarcloud.yml             # SHA-pinned report-only SonarCloud scan (continue-on-error: true, skips if SONAR_TOKEN unset)
├── tests/
│   └── firestore/                     # Firebase Emulator security rules (2 suites, 11 tests)
│       ├── firestore.rules.spec.ts    # Firestore owner-UID lock & default-deny tests (5)
│       └── storage.rules.spec.ts      # Storage owner-UID, contentType & <= 200 MB tests (6)
├── e2e/                               # Playwright Chromium browser E2E suite (2 suites, 5 tests)
│   ├── fixtures/
│   │   └── piiCorpus10.ts             # 10-document PII corpus fixture for Privacy Lab E2E tests
│   ├── oscar.e2e.spec.ts              # Browser E2E tests (Vault PDF E2EE + RAM preview, manual Tasks + custom categories, local Privacy Lab) (3)
│   └── privacyLabCorpus.e2e.spec.ts   # Privacy Lab corpus & mocked Tier-2 switch toggle E2E tests (2)
├── scripts/
│   └── test-ner-live.mjs              # Opt-in live NER worker smoke script (npm run test:ner:live; not run in CI)
├── .eval-harness/                     # Isolated adversarial holdout suite (8 suites, 415 tests)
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
│       ├── contracts.ts               # Authoritative Zod schemas (incl. DocumentChunkSchema, DocumentIndexSchema, ChunkSearchResultSchema, EmbedModeSchema, EmbedRequestSchema, EmbedResponseSchema) & inferred TypeScript types
│       ├── DeterministicFallbackExtractor.ts # Shared offline rule-based extractor & command/bullet cleaners
│       ├── LinguisticNormalizer.ts    # Deterministic PL/DE/EN name & address lemmatization
│       ├── NerReconciler.ts           # Tier-1 vs Tier-2 NER reconciliation helper
│       ├── PiiDetector.ts             # Shared deterministic 3-tier PII detection, validators & rehydration
│       └── TemporalResolver.ts        # Relative date/time parsing & TEMPORAL_STOP_WORDS set
├── client/                            # React 18 + TypeScript + Vite 6.4 PWA (50 suites, 469 tests)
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
│   │   │   └── organisms/             # AuthGate, PdfViewerModal, TaskCard, TaskList, VaultSearchPanel, VaultUnlockModal
│   │   ├── hooks/                     # useTasks, useTaskCategories, usePrivacyShield, useTheme, useVaultDocuments
│   │   ├── services/                  # ClientCryptoService, DeviceTrustStorage, DocumentIndexCache, EmbedClient, EpubParserService, firebaseAuth, GatewayClient, HybridSearch, LocalBm25Search, NerWorkerClient, OfflineUploadQueue, PdfParserService, RagClient, VaultKeyService, VaultStorageService
│   │   ├── utils/                     # calendarExport (.ics), clientPiiMasker.ts, logger
│   │   └── views/                     # VaultView (PDF + EPUB), TasksView, PrivacyLabView, SettingsView, TaskBoard
│   ├── tests/                         # Vitest + React Testing Library + Zero-PII DOM Security Suite
│   ├── package.json
│   └── package-lock.json
├── server/                            # Node.js + Express 5 + TypeScript Gateway (34 suites, 662 tests)
│   ├── src/
│   │   ├── index.ts                   # HTTP server bootstrap, prod key check, shutdown handlers
│   │   ├── app.ts                     # Express 5 application factory & middleware wiring
│   │   ├── agent/                     # GeminiOrchestrator (@google/genai), RagOrchestrator, DeterministicFallbackExtractor
│   │   ├── gateway/                   # Token-bucket RateLimiter (12 RPM)
│   │   ├── middleware/                # errorHandler (zero stack-trace / PII leakage), firebaseAuth.ts, rateLimit.ts
│   │   ├── privacy/                   # PrivacyGuard (Deterministic Algorithmic + Regex NER)
│   │   ├── routes/                    # memos, tasks, rag.ts, vaultDocuments.ts, vaultKeys.ts, health, docs (OpenAPI / Scalar viewer)
│   │   ├── security/                  # EncryptionService (AES-256-GCM), requestKey derivation
│   │   ├── store/                     # ITaskRepository, FirestoreTaskStore (GoogleAuth + verifyConnection + writeBatch), TaskStore, IVaultDocumentRepository.ts, FirestoreVaultDocumentStore.ts, VaultDocumentStore.ts, IVaultKeyRepository.ts, FirestoreVaultKeyStore.ts, VaultKeyStore.ts
│   │   ├── utils/                     # Structured logger
│   │   └── worker/                    # Standalone Tier-2 GLiNER ONNX NER & embedding worker (embeddingPipeline.ts, glinerRunner.ts, index.ts, nerApp.ts, nerPipeline.ts)
│   ├── tests/                         # Unit, Route Integration, Chaotic Multilingual, Worker & E2E Test Suites
│   │   ├── shared/                    # contracts, DeterministicFallbackExtractor, NerReconciler.spec.ts, PiiDetector
│   │   └── worker/                    # embeddingPipeline.spec.ts, glinerRunner.spec.ts, nerApp.spec.ts (Tier-2 GLiNER runner, POST /api/embed & POST /api/ner/analyze tests)
│   ├── package.json
│   └── package-lock.json
├── .dockerignore                      # Docker build context exclusions
├── Dockerfile                         # Multi-stage non-root Cloud Run image (node:24-slim, WORKDIR /app/server, USER node, PORT=8080)
├── Dockerfile.worker                  # Multi-stage non-root Cloud Run image for Tier-2 ONNX NER worker (node:24-slim, PORT=8080, USER node, optional PRELOAD_NER_MODEL)
├── .env.example                       # Sanitized environment configuration template
├── storage.cors.json.example          # Identity-neutral Cloud Storage CORS template
├── storage.rules                      # Cloud Storage security rules (owner-UID locked, octet-stream, <= 200 MB)
├── firestore.rules                    # Cloud Firestore security rules (default-deny, owner-UID locked)
├── firebase.json                      # Firebase Hosting, CSP/security headers & SPA rewrite configuration
├── LICENSE                            # MIT license notice
├── package.json                       # Workspace root orchestrator (v1.0.0; includes test:e2e:browser, eval:holdout, test:ner:live)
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
# Optional Gemini model override (defaults to gemini-helium on v1beta):
# GEMINI_MODEL=gemini-helium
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
VITE_API_URL=http://localhost:3000
# Optional standalone Tier-2 ONNX NER worker URL for Privacy Lab's Apply Tier-2 (GLiNER ONNX) switch toggle:
# VITE_NER_WORKER_URL=<your-ner-worker-url>
# Optional custom WebAuthn Relying Party ID (defaults to window.location.hostname):
VITE_WEBAUTHN_RP_ID=
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_STORAGE_BUCKET=
VITE_FIREBASE_MESSAGING_SENDER_ID=
VITE_FIREBASE_APP_ID=
```

#### C. Optional Tier-2 GLiNER ONNX NER Worker (`Dockerfile.worker` env & build args)
Used only by the standalone Tier-2 ONNX NER worker (`server/src/worker/`). Runs **`onnx-community/gliner_multi-v2.1`** via pure **`onnxruntime-node` + `AutoTokenizer` from `@huggingface/transformers@4.3.2`** (zero `gliner` npm package, avoiding legacy `@xenova/transformers@2.17.2` high-severity advisories):
```env
NER_MODEL_ID=onnx-community/gliner_multi-v2.1
NER_CACHE_DIR=/app/.cache/transformers
NER_CONFIDENCE_THRESHOLD=0.4
NER_ALLOW_REMOTE_MODELS=false
# Optional embedding model override for POST /api/embed (reuses NER_CACHE_DIR & NER_ALLOW_REMOTE_MODELS):
# EMBED_MODEL_ID=Xenova/multilingual-e5-small
# Build args for Dockerfile.worker (set PRELOAD_NER_MODEL=true to pre-bake both GLiNER [onnx/model_fp16.onnx or onnx/model.onnx] and Xenova/multilingual-e5-small [onnx/model_quantized.onnx or onnx/model.onnx] + tokenizer files):
# PRELOAD_NER_MODEL=false
```
> **Operational notes:** ONNX weights (`MODEL_CANDIDATES`: primary `onnx/model_fp16.onnx`, fallback `onnx/model.onnx`) are large and add cold-start latency on Cloud Run. Tokenizer files are downloaded and cached alongside the model inside `NER_CACHE_DIR`. Set `NER_ALLOW_REMOTE_MODELS=true` when weights are not pre-baked into the container image.

#### D. One-Time Cloud Storage CORS Setup (for direct browser uploads)
When using Firebase Cloud Storage (`VITE_FIREBASE_STORAGE_BUCKET`), copy [`storage.cors.json.example`](storage.cors.json.example) to `storage.cors.json`, replace the placeholder origin with your Hosting domain, and apply it once:

```bash
cp storage.cors.json.example storage.cors.json
gcloud storage buckets update gs://<your-bucket> --cors-file=storage.cors.json
```

#### E. Production Deployment (Cloud Run + Firebase Hosting)
Use identity-neutral placeholders substituted with your own project values. Before running Firebase CLI commands, copy [`.firebaserc.example`](.firebaserc.example) to `.firebaserc` (gitignored) and replace `<YOUR_FIREBASE_PROJECT_ID>` with your Firebase project ID.

```bash
# 0. Create local gitignored Firebase CLI alias file
cp .firebaserc.example .firebaserc

# 1. Replace REPLACE_WITH_OWNER_UID in firestore.rules and storage.rules with <your-uid>

# 2. Deploy Cloud Run API server from the multi-stage non-root Dockerfile
gcloud run deploy oscar-api \
  --source . \
  --project <your-project> \
  --region <your-region> \
  --allow-unauthenticated \
  --set-env-vars "NODE_ENV=production,FIREBASE_PROJECT_ID=<your-project>,ALLOWED_USER_UID=<your-uid>,CORS_ORIGIN=https://<your-project>.web.app"

# 3. (Optional) Build & deploy standalone Tier-2 ONNX NER worker from Dockerfile.worker
gcloud run deploy oscar-ner-worker \
  --project <your-project> \
  --region <your-region> \
  --image <your-region>-docker.pkg.dev/<your-project>/<your-repo>/oscar-ner-worker:latest \
  --allow-unauthenticated \
  --set-env-vars "NODE_ENV=production,FIREBASE_PROJECT_ID=<your-project>,ALLOWED_USER_UID=<your-uid>,CORS_ORIGIN=https://<your-project>.web.app,NER_MODEL_ID=onnx-community/gliner_multi-v2.1,NER_CACHE_DIR=/app/.cache/transformers,NER_CONFIDENCE_THRESHOLD=0.4,NER_ALLOW_REMOTE_MODELS=false"

# 4. Apply one-time Cloud Storage CORS (after replacing <your-project> in storage.cors.json)
gcloud storage buckets update gs://<your-bucket> --cors-file=storage.cors.json

# 5. Build client with VITE_API_URL=<your-cloud-run-url> (and optional VITE_NER_WORKER_URL=<your-ner-worker-url>)
#    and deploy Hosting (firebase.json CSP) + rules
npm --prefix client run build
npx firebase deploy --project <your-project> --only hosting,firestore:rules,storage
```

> **Optional deploy-time hardening notes:**
> - **CSP `connect-src` tightening:** At deploy time, you can optionally narrow `connect-src` in `firebase.json` from broader Cloud Run patterns to your exact API and worker service origins (for example, `https://<your-api-service>.run.app` and `https://<your-ner-worker>.run.app`).
> - **Docker base image digest pinning:** `Dockerfile` and `Dockerfile.worker` use `node:24-slim`. For release builds, you can optionally pin the base image by SHA-256 digest (`node:24-slim@sha256:<digest>`) once verified against the container registry.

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
# Run all 1,131 standard automated tests across server (662) and client (469)
npm test

# Run server or client test suites individually
npm --prefix server test
npm --prefix client test

# Run full test coverage reports (V8 coverage provider)
npm run test:coverage

# Run full-stack server Vitest E2E test suite (server/tests/e2e/)
npm run test:e2e

# Run the 5 deterministic Playwright Chromium browser E2E tests across 2 suites (e2e/oscar.e2e.spec.ts 3/3 + e2e/privacyLabCorpus.e2e.spec.ts 2/2)
# playwright.config.ts sets VITE_NER_WORKER_URL: 'http://127.0.0.1:4199' in buildClientEnv() so mocked Tier-2 E2E runs in CI without skipping
npm run test:e2e:browser

# Run the isolated adversarial holdout harness (415 tests across 8 suites in .eval-harness/)
npm run eval:holdout

# Optional opt-in live NER worker smoke check (NOT run in CI; reads VITE_NER_WORKER_URL and optional NER_WORKER_AUTH_TOKEN)
npm run test:ner:live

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
* [**OpenAPI 3.1 Gateway Contract (`docs/spec/openapi.yaml`)**](docs/spec/openapi.yaml) — REST API specification for `/api/memos`, `/api/tasks`, `/api/rag/ask`, `/api/rag/vision-page`, `/api/vault/keys`, `/api/vault/documents`, `/api/health`, and `/api/docs`.
* [**Domain & Data Schema Contracts (`docs/spec/contracts.md`)**](docs/spec/contracts.md) — Zod schemas, `EncryptedPayload`, `TaskEntity`, `MemoEntity`, and GDPR/EU AI Act provenance models.
* [**Multi-Agent System & 8 Pillars of Craftsmanship (`docs/spec/multi-agent-system.md`)**](docs/spec/multi-agent-system.md) — Maker-Checker-Critic topology, Principle of Least Privilege (PoLP) matrix, Human-in-the-Loop (HITL) checkpoints, mandatory Pre-Edit Auditors, Documentation Tone Standard, and Pillar 8 Structured Telemetry.
* [**Release Audit Checklist (`docs/spec/release-audit-checklist.md`)**](docs/spec/release-audit-checklist.md) — 7-Area Release Audit gate covering Crypto & Auth, Adversarial Privacy Probes, Spec Parity, Mutation Checks, Resilience, Offline UX, and CI Hygiene.

---

## License

This project is licensed under the [MIT License](LICENSE).
