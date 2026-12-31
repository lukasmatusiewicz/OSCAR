# OSCAR Codebase Map

## 1. Header & Scope Note

- **Last Verified:** `2026-12-30`
- **Branch / Baseline:** `feat/v2.1-semantic-rag-embeddings`
- **Scope Exclusions:** Generated, dependency, cache, and VCS directories (`node_modules/`, `.git/`, `dist/`, `build/`, `coverage/`, `.vite/`, `playwright-report/`, `test-results/`) and local secret/credential files (`.env`, `.env.*` except `.env.example`, `*.pem`, `*.key`, `*credentials*.json`, `*service-account*.json`, `*firebase-adminsdk*.json`) are intentionally omitted.
- **Note on Existing Docs:** `README.md` and `docs/spec/*` are aligned with `"engines": { "node": ">=24.12.0" }` across root, `server/`, `client/`, and `shared/` `package.json`, shared schemas/utilities in `shared/src/`, and the isolated `.eval-harness/` suite.

---

## 2. Annotated Project File Tree

```text
OSCAR/
├── .dockerignore                                 # Docker build context exclusions (secrets, node_modules, tests, docs)
├── .env.example                                  # Sanitized runtime environment template
├── .firebaserc.example                           # Placeholder Firebase CLI project alias template (local .firebaserc gitignored)
├── .gitattributes                                # Git line-ending normalization rules
├── .gitignore                                    # Secret, credential, dependency, and build exclusions
├── AGENTS.md                                     # Session bootstrap: required spec reads and core MAS non-negotiables
├── Dockerfile                                    # 3-stage non-root Cloud Run image (node:24-slim, prod-deps with --omit=dev, WORKDIR /app/server, USER node, PORT=8080, node dist/server/src/index.js)
├── Dockerfile.worker                             # 3-stage non-root Cloud Run image for Tier-2 GLiNER ONNX NER worker (node:24-slim, prod-deps with --omit=dev, PORT=8080, USER node, 0700 cache dir, MAX_GLINER_MODEL_BYTES preload cap, node dist/server/src/worker/index.js, optional PRELOAD_NER_MODEL build arg)
├── firebase.json                                 # Firebase Hosting config (client/dist SPA rewrites, CSP & HTTP security headers)
├── firestore.rules                               # Cloud Firestore security rules (default-deny, owner-UID locked users/{userId})
├── storage.cors.json.example                     # Identity-neutral Cloud Storage CORS template for direct browser uploads
├── storage.rules                                 # Firebase Cloud Storage security rules (owner-UID locked, contentType == 'application/octet-stream', <= 200 MB)
├── LICENSE                                       # MIT license notice
├── package.json                                  # Root script orchestrator (dev, build, test, test:e2e:browser, test:ner:live, lint, format:check, eval:holdout)
├── package-lock.json                             # Root workspace dependency lockfile
├── playwright.config.ts                          # Playwright Chromium E2E configuration and local webServer launchers (sets VITE_NER_WORKER_URL: 'http://127.0.0.1:4199' in buildClientEnv())
├── README.md                                     # Project overview, metrics, and quickstart guide
├── tests/                                        # Cross-cutting infrastructure tests
│   └── firestore/
│       ├── firestore.rules.spec.ts               # Firebase Emulator Firestore security rules tests (@firebase/rules-unit-testing)
│       └── storage.rules.spec.ts                 # Firebase Emulator Cloud Storage security rules tests (@firebase/rules-unit-testing)
├── .github/                                      # GitHub configuration and automation
│   ├── dependabot.yml                            # Weekly minor-and-patch update groups (open-pull-requests-limit: 5) for npm & GitHub Actions
│   └── workflows/
│       ├── ci.yml                                # SHA-pinned CI pipeline (firebase-tools@16.0.1): lint/typecheck/format, Vitest, build, eval-holdout, firestore-rules-emulator, security-audit, e2e-playwright (skips E2E on doc-only PRs)
│       └── codeql.yml                            # SHA-pinned CodeQL SAST workflow (javascript-typescript, build-mode: none, queries: security-extended)
├── e2e/                                          # Playwright Chromium browser E2E suite (2 suites, 5 tests)
│   ├── fixtures/
│   │   └── piiCorpus10.ts                        # 10-document PII corpus fixture for Privacy Lab E2E tests
│   ├── oscar.e2e.spec.ts                         # Browser E2E specs (Vault PDF E2EE + collection + RAM preview, manual Tasks + custom category tabs, local side-by-side Privacy Lab) (3)
│   └── privacyLabCorpus.e2e.spec.ts              # Privacy Lab 10-document corpus & mocked Tier-2 switch toggle E2E specs (2)
├── scripts/
│   └── test-ner-live.mjs                         # Opt-in live NER worker smoke script (npm run test:ner:live; not run in CI; reads VITE_NER_WORKER_URL and optional NER_WORKER_AUTH_TOKEN; never prints tokens or real deployment URLs)
├── .eval-harness/                                # Isolated adversarial holdout suite (6 suites, 257 tests; outside app/build graphs)
│   ├── README.md                                 # Holdout isolation rules and execution instructions
│   └── vitest.config.ts                          # Holdout Vitest config targeting *.holdout.spec.ts (uses import.meta.dirname)
├── docs/                                         # Project documentation
│   └── spec/                                     # Authoritative Spec-Driven Development (SDD) specifications
│       ├── architecture.md                       # System tiers, sequence flows, crypto, and rate-limit rules
│       ├── codebase-map.md                       # Verified repository tree, routing table, and boundaries
│       ├── contracts.md                          # Zod runtime schemas and JSON Schema definitions
│       ├── multi-agent-system.md                 # MAS topology, PoLP matrix, governance gates, and 8 Pillars
│       ├── openapi.yaml                          # OpenAPI 3.1.0 contract for the Express gateway
│       ├── privacy-guard-spec.md                 # NER PII detection, RTL substitution, and rehydration rules
│       └── release-audit-checklist.md            # 7-area release verification checklist
├── shared/                                       # Shared workspace (@oscar/shared) consumed by server and client
│   ├── package.json                              # Subpath exports (incl. libphonenumber-js ^1.13.19) + lint, format:check, and typecheck scripts (via server tooling)
│   ├── tsconfig.json                             # Strict TS config (noUnusedLocals/Parameters) for shared modules
│   └── src/
│       ├── index.ts                              # Barrel re-export of shared modules
│       ├── contracts.ts                          # Authoritative Zod schemas (incl. NER_ENTITY_LABELS [13 labels], DEFAULT_NER_CONFIDENCE_THRESHOLD=0.4, NerEntityTypeSchema [PER, LOC, ORG, ADDR, DATE, ID, CONTACT, MISC], DocumentChunkSchema, DocumentIndexSchema [optional backwards-compatible embeddings & embeddingModelId], ChunkSearchResultSchema, EMBED_MAX_TEXTS_PER_BATCH=32, EMBED_MAX_TEXT_LENGTH=2_000, EmbedModeSchema, EmbedRequestSchema, EmbedResponseSchema, RagChunkInputSchema, RagAskRequestSchema, RagCitationSchema, RagAskResponseSchema, VisionPageRequestSchema, VisionPageResponseSchema), shared constants/errors, and TypeScript types
│       ├── DeterministicFallbackExtractor.ts     # Shared offline rule-based extractor and command/bullet cleaners
│       ├── LinguisticNormalizer.ts               # Deterministic PL/DE/EN name & address lemmatization
│       ├── NerReconciler.ts                      # Tier-1 vs Tier-2 GLiNER NER reconciliation helper across 8 entity types (PER, LOC, ORG, ADDR, DATE, ID, CONTACT, MISC)
│       ├── PiiDetector.ts                        # Shared deterministic 3-tier PII detection (tightened moneyRegex and emailRegex lookbehinds for linear-time scaling; libphonenumber-js PHONE with street-number/ZIP+4 & IATA flight-number exclusions, generalized HEALTH_DATA & CUSTOMER_ID, labeled DOB/VIN/FIN/License Plate/Policy ID/HSN/TSN, booking/PNR refs & valid IPv4 -> CUSTOMER_ID, general labeled calendar dates via isValidCalendarDate() -> NATIONAL_ID, expanded EN/DE/PL labeled PERSON triggers, institutional/corporate/preposition & z/ze pronoun guards, initialed names, expanded DE street suffixes with multi-word city prepositions, US/EN street/unit/ZIP+4 addresses), validators, and rehydration
│       └── TemporalResolver.ts                   # Relative date/time parsing and TEMPORAL_STOP_WORDS set
├── server/                                       # Node.js + Express 5 + TypeScript backend gateway
│   ├── .prettierrc                               # Server Prettier formatting rules (endOfLine: auto)
│   ├── eslint.config.mjs                         # Server ESLint flat config covering src/ and tests/ (no-console, no-explicit-any)
│   ├── package.json                              # Server dependencies (incl. libphonenumber-js ^1.13.19, @huggingface/transformers ^4.3.2) and dev/build/test/lint/format:check scripts
│   ├── package-lock.json                         # Server dependency lockfile
│   ├── tsconfig.build.json                         # Production build config emitting server/src and shared/src to server/dist
│   ├── tsconfig.json                             # Strict NodeNext TS config (noUnusedLocals/Parameters) mapping @oscar/shared
│   ├── vitest.config.ts                          # Node Vitest config with 95% V8 coverage thresholds
│   ├── src/
│   │   ├── index.ts                              # HTTP server bootstrap, prod key check, shutdown handlers
│   │   ├── app.ts                                # Express 5 app factory (trust proxy=1, CORS, logging, /api/health public -> apiRateLimiter -> JSON body parser [100kb, skipping POST /api/rag/vision-page] and !isProd /api/docs -> authMiddleware -> uidRateLimiter -> protected routes, error wiring)
│   │   ├── agent/                                # Task extraction & RAG/Vision orchestrators
│   │   │   ├── DeterministicFallbackExtractor.ts # Thin server re-export barrel from @oscar/shared
│   │   │   ├── GeminiOrchestrator.ts             # @google/genai structured output client with <user_memo> sandbox (DEFAULT_GEMINI_API_VERSION = 'v1beta', DEFAULT_GEMINI_MODEL = 'gemini-helium', GEMINI_MODEL env override)
│   │   │   └── RagOrchestrator.ts                # Strict Grounded RAG & single-page Vision orchestrator (opaque Doc N / Section N labels, PrivacyGuard.mask, XML sandboxing, citation chunkId + normalized verbatim quote substring verification [L10], in-RAM rehydration, DEFAULT_GEMINI_API_VERSION = 'v1beta', DEFAULT_GEMINI_MODEL = 'gemini-helium', GEMINI_MODEL env override, safe ApiError model tagging, 503 AI_UNAVAILABLE without key)
│   │   ├── gateway/                              # Gateway traffic protection
│   │   │   └── RateLimiter.ts                    # 12-RPM token-bucket limiter, 8000ms timeout, backoff retries
│   │   ├── middleware/                           # Express middleware
│   │   │   ├── errorHandler.ts                   # Maps Zod, key, decryption, HTTP, and @google/genai ApiError (safe non-PII logging: upstreamStatus, bounded upstreamCode, model; 401/403->502 AI_AUTH_ERROR, 404->502 AI_MODEL_NOT_FOUND, 429->429 AI_RATE_LIMITED, 503/504->503 AI_UNAVAILABLE, other->502 AI_UPSTREAM_ERROR) without PII/stacks
│   │   │   ├── firebaseAuth.ts                   # firebase-admin ID token verification (checkRevoked: true, L8), fail-closed prod (K_SERVICE/NODE_ENV=production), explicit dev-only OSCAR_ALLOW_AUTH_BYPASS=1
│   │   │   └── rateLimit.ts                      # Inbound express-rate-limit middleware (IP apiRateLimiter + post-auth uidRateLimiter, 429 RATE_LIMIT_EXCEEDED)
│   │   ├── privacy/                              # Server PII sanitization boundary
│   │   │   └── PrivacyGuard.ts                   # Server wrapper delegating deterministic 10-category PII engine to @oscar/shared + Tier-2 NER hook
│   │   ├── routes/                               # REST API route factories under /api
│   │   │   ├── docs.ts                           # Scalar API viewer and raw openapi.yaml endpoint
│   │   │   ├── health.ts                         # GET /api/health readiness probe
│   │   │   ├── memos.ts                          # POST /api/memos sanitize -> extract -> encrypt -> persist
│   │   │   ├── rag.ts                            # POST /api/rag/ask & POST /api/rag/vision-page (route-scoped 4mb JSON parser, zero DB persistence, 503 AI_UNAVAILABLE)
│   │   │   ├── tasks.ts                          # GET/POST/PATCH/DELETE /api/tasks encrypted CRUD routes (manual task creation without "Review: " default subtask prefix)
│   │   │   ├── vaultDocuments.ts                 # GET/POST/PATCH/DELETE /api/vault/documents (blob cleanup on DELETE) & local/dev/E2E /blob fallback routes
│   │   │   └── vaultKeys.ts                      # GET/PUT /api/vault/keys zero-knowledge wrapped key bundle routes (expectedUpdatedAt -> 409 BUNDLE_CONFLICT)
│   │   ├── security/                             # Server-side envelope cryptography
│   │   │   ├── EncryptionService.ts              # WebCrypto AES-256-GCM encrypt/decrypt and key buffer zeroing
│   │   │   └── requestKey.ts                     # X-Oscar-Encryption-Key, OSCAR_MASTER_KEY, dev fallback
│   │   ├── store/                                # Task/memo/audit/vault-key/vault-document persistence adapters
│   │   │   ├── FirestoreTaskStore.ts             # Cloud Firestore adapter (GoogleAuth, verifyConnection, batch)
│   │   │   ├── FirestoreVaultDocumentStore.ts    # Cloud Firestore adapter for users/{uid}/vault_documents/{docId}
│   │   │   ├── FirestoreVaultKeyStore.ts         # Cloud Firestore adapter for users/{uid}/vault/keyBundle
│   │   │   ├── ITaskRepository.ts                # Repository interface including atomic batch persistence
│   │   │   ├── IVaultDocumentRepository.ts       # Repository interface for encrypted vault document metadata
│   │   │   ├── IVaultKeyRepository.ts            # Repository interface for wrapped VaultKeyBundle persistence
│   │   │   ├── TaskStore.ts                      # In-memory repository fallback for local dev and tests
│   │   │   ├── VaultDocumentStore.ts             # In-memory encrypted document metadata repository fallback
│   │   │   └── VaultKeyStore.ts                  # In-memory VaultKeyBundle repository fallback for local dev and tests
│   │   ├── utils/
│   │   │   └── logger.ts                         # Structured zero-PII JSON/console server logger
│   │   └── worker/                               # Standalone Tier-2 GLiNER ONNX NER & embedding worker service (server/src/app.ts and root Dockerfile remain free of embedding/ONNX code)
│   │       ├── embeddingPipeline.ts              # Lazy, DI-injectable @huggingface/transformers feature-extraction pipeline (default Xenova/multilingual-e5-small, EMBED_MODEL_ID override, reuses NER_CACHE_DIR & NER_ALLOW_REMOTE_MODELS, E5 "query: " / "passage: " prefixing, pooling: 'mean', normalize: true, zero DB persistence, zero raw text/vector logs)
│   │       ├── glinerRunner.ts                   # Pure onnxruntime-node + AutoTokenizer (@huggingface/transformers@4.3.2) GLiNER multilingual zero-shot runner (onnx-community/gliner_multi-v2.1, Unicode tokenization, prompt encoding, streaming ReadableStream byte cap abort via MAX_GLINER_MODEL_BYTES, redirect: 'manual' HTTPS-only allowlist for huggingface.co / cdn-lfs*.huggingface.co / *.hf.co with MAX_REDIRECTS = 5)
│   │       ├── index.ts                          # Worker HTTP bootstrap & shutdown handlers
│   │       ├── nerApp.ts                         # Express app factory for POST /api/ner/analyze (64kb JSON) & POST /api/embed (/api/health public -> apiRateLimiter -> authMiddleware [checkRevoked: true] -> uidRateLimiter -> express.json({ limit: '256kb' }))
│   │       └── nerPipeline.ts                    # Lazy GLiNER runner pipeline wrapper, NER_CONFIDENCE_THRESHOLD resolution, and BIO/zero-shot label normalization
│   └── tests/                                    # Server Vitest suite (tests/**/*.spec.ts)
│       ├── setup.ts                              # Vitest global test setup
│       ├── index.spec.ts                         # Server startup, prod master-key check, shutdown tests
│       ├── agent/                                # GeminiOrchestrator, RagOrchestrator.spec.ts, FallbackExtractor, TemporalResolver specs
│       ├── e2e/                                  # Full-stack confidential roundtrip & GDPR draft editing specs
│       ├── gateway/                              # RateLimiter token-bucket and timeout specs
│       ├── helpers/                              # Shared test helper (inProcessApp.ts)
│       ├── middleware/                           # Middleware unit & integration specs (errorHandler, firebaseAuth, rateLimit)
│       │   └── rateLimit.spec.ts                 # Inbound express-rate-limit 429 RATE_LIMIT_EXCEEDED and mounting specs
│       ├── privacy/                              # PrivacyGuard, LinguisticNormalizer, chaotic multilingual specs
│       ├── routes/                               # Express route integration specs (docs, health, memos, rag.spec.ts, tasks)
│       ├── security/                             # EncryptionService and requestKey specs
│       ├── shared/                               # Shared contracts, PiiDetector, and DeterministicFallbackExtractor specs
│       │   ├── contracts.spec.ts                 # Shared Zod contracts validation specs
│       │   ├── DeterministicFallbackExtractor.spec.ts # Direct @oscar/shared fallback extractor specs
│       │   ├── NerReconciler.spec.ts             # Tier-1 vs Tier-2 NER reconciler specs
│       │   └── PiiDetector.spec.ts               # Direct @oscar/shared PII detector & validator specs
│       ├── store/                                # FirestoreTaskStore batch and PII-omission specs
│       ├── utils/                                # Server logger specs
│       └── worker/                               # Tier-2 GLiNER ONNX NER & embedding worker specs
│           ├── embeddingPipeline.spec.ts         # Embedding pipeline (E5 prefixing, pooling/normalization, DI, zero-log) & POST /api/embed route specs
│           ├── glinerRunner.spec.ts              # GLiNER Unicode tokenization, prompt encoding, and runner specs
│           └── nerApp.spec.ts                    # Worker POST /api/ner/analyze route & auth specs
└── client/                                       # React 18 + Vite 6.4 + TypeScript PWA frontend
    ├── .prettierrc                               # Client Prettier formatting rules (endOfLine: auto)
    ├── eslint.config.mjs                         # Client ESLint flat config covering src/ and tests/ (React hooks, no-console, strict TS)
    ├── index.html                                # Vite HTML shell mounting #root
    ├── package.json                              # Client dependencies (incl. libphonenumber-js ^1.13.19, fflate ^0.8.4, pdfjs-dist ^6.5.438) and Vite/Vitest/lint/format:check scripts
    ├── package-lock.json                         # Client dependency lockfile
    ├── tsconfig.json                             # Strict bundler TS config mapping @oscar/shared
    ├── vite.config.ts                            # Vite build config, manualChunks vendor splitting (firebase, libphonenumber, zod, react-vendor, fflate, pdfjs), and /api proxy to localhost:3000
    ├── vitest.config.ts                          # jsdom Vitest config with 90% V8 coverage thresholds
    ├── public/                                   # Static PWA assets
    │   ├── favicon.svg                           # Vector favicon for browser tab branding
    │   ├── manifest.webmanifest                  # Web App Manifest for standalone installation
    │   └── icon-*.png / icon-*.svg               # App icons (192, 512, maskable-512)
    ├── src/
    │   ├── main.tsx                              # Client entry point mounting <App />
    │   ├── App.tsx                               # Root shell: key init, theme hook, view switcher, footer
    │   ├── index.css                             # Global responsive layout and light/dark CSS theme variables
    │   ├── vite-env.d.ts                         # Vite client type declarations
    │   ├── components/
    │   │   ├── atoms/                            # Pure UI primitives (Badge, BrandLogo, Button, Input, InstallPrompt, PrivacyShieldBadge)
    │   │   ├── molecules/                        # Composed UI units (CategoryBadge, PrioritySelector, SearchBox, TokenPreviewBadge)
    │   │   └── organisms/                        # Feature panels (AuthGate, PdfViewerModal, TaskCard [obsolete Action Checklist subtask list removed; Edit, Mark Done / Reopen, Delete, conditional .ics preserved; unwrapped priority pills, no "Review: " prefix on manual checklist display], TaskList, VaultSearchPanel [persistent upfront Classic/AI mode toggle defaulting to Classic 100% local BM25; AI mode heading "Hybrid Content Search (BM25 + Semantic)", zero AI calls before submit in AI mode, Free Tier disclosure shown in AI mode; caches passage embeddings in DocumentIndexCache, checks cross-document/query embeddingModelId consistency, fuses BM25 + semantic rankings via RRF, sends top 5 excerpts to POST /api/rag/ask, falls back to local BM25 with inline note when VITE_NER_WORKER_URL unset / embed fails or times out / model IDs mismatch; direct Ask AI when a specific document is selected; per-page Vision consent UI], VaultUnlockModal)
    │   ├── hooks/                                # Stateful client domain logic (usePrivacyShield, useTasks, useTaskCategories, useTheme, useVaultDocuments [5 s auto-dismiss of sync success banner when pendingUploads.length === 0])
    │   ├── services/                             # Client crypto, auth, key-wrapping, local doc search & HTTP transport
    │   │   ├── ClientCryptoService.ts            # WebCrypto 256-bit AES-GCM service (strictly in-memory KEY_STORE DEK; mandatory 0x02 AAD, exportKeyForHeader removed [L3]; HKDF-SHA256 task subkey derivation)
    │   │   ├── DeviceTrustStorage.ts             # Optional "Trust This Device" non-extractable CryptoKey in IndexedDB with configurable TTL
    │   │   ├── DocumentIndexCache.ts             # Encrypted IndexedDB cache (oscar_doc_index) for 0x02 AAD-bound DocumentIndex payloads incl. optional embeddings & embeddingModelId (fail-closed when Firebase is initialized and currentUser is null)
    │   │   ├── EmbedClient.ts                    # Batched HTTP client for ${VITE_NER_WORKER_URL}/api/embed (EMBED_MAX_TEXTS_PER_BATCH, Firebase Bearer ID token only, never X-Oscar-Encryption-Key)
    │   │   ├── EpubParserService.ts              # Lazy fflate + DOMParser EPUB chunk extractor (zip-bomb caps 10 MB / 50 MB, MAX_EPUB_COMPRESSED_BYTES = 25 MB, MAX_EPUB_ENTRY_COUNT = 2,000, path traversal guard)
    │   │   ├── firebaseAuth.ts                   # Firebase Auth Google Sign-In (GoogleAuthProvider + signInWithPopup) & ID token provider
    │   │   ├── GatewayClient.ts                  # Typed fetch client attaching Bearer ID token & HKDF-SHA256 task subkey in X-Oscar-Encryption-Key
    │   │   ├── HybridSearch.ts                   # Hybrid semantic + lexical helpers (cosineSimilarity, rankChunksBySemanticSimilarity, reciprocalRankFusion with RRF_DEFAULT_K = 60, searchChunksHybrid)
    │   │   ├── LocalBm25Search.ts                # In-memory BM25 search with PL/DE/EN diacritic folding over DocumentChunk arrays
    │   │   ├── NerWorkerClient.ts                # Optional explicit client for VITE_NER_WORKER_URL/api/ner/analyze (Bearer ID token only, never X-Oscar-Encryption-Key)
    │   │   ├── OfflineUploadQueue.ts             # Zero-knowledge IndexedDB queue (oscar_offline_uploads / pending_uploads; tx.oncomplete gating; ciphertext only; safe short error codes [L5])
    │   │   ├── PdfParserService.ts               # Lazy pdfjs-dist PDF page chunk extractor (injectable loader, isEvalSupported: false, MAX_PDF_PAGES = 500, MAX_PDF_CANVAS_DIMENSION = 4,096, hasImages flag, renderPageToPngBase64)
    │   │   ├── RagClient.ts                      # Stateless HTTP client for POST /api/rag/ask & POST /api/rag/vision-page (Bearer ID token only, never X-Oscar-Encryption-Key)
    │   │   ├── VaultKeyService.ts                # Cross-device DEK generation & WebAuthn PRF (cross-platform, userVerification: 'required', usb+nfc) / PBKDF2-SHA256 (MIN_RECOVERY_PASSPHRASE_LENGTH = 12 enforced on enrollment, PBKDF2_MAX_ITERATIONS = 10_000_000)
    │   │   └── VaultStorageService.ts            # Whole-PDF & EPUB AES-256-GCM binary encryption (0x02 AAD binding) & Firebase Cloud Storage / gateway blob transfer (fail-closed when Firebase is initialized and currentUser is null)
    │   ├── utils/                                # Client utilities
    │   │   ├── calendarExport.ts                 # RFC 5545-style .ics task calendar export
    │   │   ├── clientPiiMasker.ts                # Deterministic offline client PII preview/masker
    │   │   └── logger.ts                         # Structured client console logger
    │   └── views/                                # Top-level views (Product Separation)
    │       ├── PrivacyLabView.tsx                # Local-by-default side-by-side PII inspector (zero automatic API calls, compact single/two-row Tier-1 counter pill bar above Input Text, round-trip rehydration check, unified top "Apply Tier-2 (GLiNER ONNX)" role="switch" toggle as sole Tier-2 trigger [OFF by default, 600 ms debounce, AbortController, inline loading pill, immediate revert on OFF; redundant lower button removed, comparison results panel retained] with Tier-1: X / Tier-2: +Y badges and duration in rounded seconds)
    │       ├── SettingsView.tsx                  # Vault key management, WebAuthn/recovery enrollment, Trust This Device TTL, and accessible segmented <fieldset>/<legend> Theme radio selector (System/Light/Dark)
    │       ├── TaskBoard.tsx                     # Kanban/status board view across active task lifecycle states (Review (Drafts) column removed)
    │       ├── TasksView.tsx                     # Manual, zero-AI E2EE encrypted tasks view (Title + Description + Scheduled Date (optional), custom category tabs, conditional .ics, Review (Drafts) tab removed, List/Board switcher in Tasks (N found) header row, unwrapped priority pills)
    │       └── VaultView.tsx                     # Primary tab: Confidential Document Vault (PDF + EPUB), accessible drag-and-drop PDF/EPUB dropzone in responsive 2-column upload layout, collections, offline queue (Retry Sync / Discard + 5 s auto-dismiss success banner), locked banner (Settings only), ephemeral-key warning, and RAM Document Viewer
    └── tests/                                    # Client Vitest + React Testing Library suite
        ├── setup.ts                              # jsdom & testing-library setup
        ├── vitest-jest-dom.d.ts                  # Vitest v5 Matchers<R, T> type augmentation for jest-dom matchers
        ├── App.test.tsx                          # Root shell and navigation tests
        ├── main.test.ts                          # Entry bootstrap and unhandledrejection tests
        ├── components/                           # Unit tests for atoms/, molecules/, and organisms/ (incl. VaultSearchPanel.test.tsx; MemoEditor & PrivacyAuditPanel retired)
        ├── features/                             # Offline banner, key-loss recovery, and PWA manifest tests
        ├── hooks/                                # hooks.test.tsx, useTaskCategories.test.ts & useTheme.test.ts covering useTasks, useTaskCategories, usePrivacyShield, useTheme
        ├── security/                             # zeroPiiLeakage.test.tsx DOM & network leakage verification
        ├── services/                             # ClientCryptoService, DeviceTrustStorage, DocumentIndexCache, EmbedClient.test.ts, EpubParserService, firebaseAuth, GatewayClient, HybridSearch.test.ts, LocalBm25Search, NerWorkerClient, OfflineUploadQueue.test.ts, PdfParserService, RagClient.test.ts, VaultKeyService, and VaultStorageService tests
        ├── utils/                                # calendarExport, clientPiiMasker, linguisticNormalizer, logger, temporalResolver tests
        └── views/                                # Dashboard and TaskBoard view tests
```

---

## 3. Task-to-File Routing Table ("Where to Look First")

| Engineering Task | Start Here (Exact Minimal Files) |
| :--- | :--- |
| Add/modify REST API routes or middleware | `server/src/app.ts`, `server/src/routes/memos.ts`, `server/src/routes/tasks.ts`, `server/src/routes/rag.ts`, `server/src/routes/vaultDocuments.ts`, `server/src/routes/vaultKeys.ts`, `server/src/routes/health.ts`, `server/src/routes/docs.ts`, `server/src/middleware/rateLimit.ts`, `server/src/middleware/firebaseAuth.ts`, `server/src/middleware/errorHandler.ts`, `server/src/gateway/RateLimiter.ts` |
| Modify `PrivacyGuard`, `PiiDetector`, `LinguisticNormalizer`, or `TemporalResolver` | `shared/src/PiiDetector.ts`, `server/src/privacy/PrivacyGuard.ts`, `shared/src/LinguisticNormalizer.ts`, `shared/src/TemporalResolver.ts`, `client/src/utils/clientPiiMasker.ts` |
| Modify Strict Grounded RAG, hybrid semantic search, or single-page Vision | `shared/src/contracts.ts`, `server/src/agent/RagOrchestrator.ts`, `server/src/routes/rag.ts`, `server/src/app.ts`, `server/src/worker/embeddingPipeline.ts`, `server/src/worker/nerApp.ts`, `client/src/services/EmbedClient.ts`, `client/src/services/HybridSearch.ts`, `client/src/services/RagClient.ts`, `client/src/services/DocumentIndexCache.ts`, `client/src/services/PdfParserService.ts`, `client/src/components/organisms/VaultSearchPanel.tsx`, `server/tests/agent/RagOrchestrator.spec.ts`, `server/tests/routes/rag.spec.ts`, `server/tests/worker/embeddingPipeline.spec.ts`, `client/tests/services/EmbedClient.test.ts`, `client/tests/services/HybridSearch.test.ts`, `client/tests/services/RagClient.test.ts` |
| Modify Tier-2 ONNX NER worker or reconciliation | `Dockerfile.worker`, `shared/src/contracts.ts`, `shared/src/NerReconciler.ts`, `server/src/worker/glinerRunner.ts`, `server/src/worker/index.ts`, `server/src/worker/nerApp.ts`, `server/src/worker/nerPipeline.ts`, `client/src/services/NerWorkerClient.ts`, `server/tests/shared/NerReconciler.spec.ts`, `server/tests/worker/glinerRunner.spec.ts`, `server/tests/worker/nerApp.spec.ts`, `client/tests/services/NerWorkerClient.test.ts` |
| Modify `GeminiOrchestrator` or `DeterministicFallbackExtractor` | `shared/src/DeterministicFallbackExtractor.ts`, `server/src/agent/GeminiOrchestrator.ts`, `server/src/agent/DeterministicFallbackExtractor.ts`, `server/src/gateway/RateLimiter.ts` |
| Modify `AES-256-GCM` encryption, key wrapping, or `Firestore*Store` / security rules | `server/src/security/EncryptionService.ts`, `server/src/security/requestKey.ts`, `server/src/store/ITaskRepository.ts`, `server/src/store/FirestoreTaskStore.ts`, `server/src/store/TaskStore.ts`, `server/src/store/IVaultKeyRepository.ts`, `server/src/store/FirestoreVaultKeyStore.ts`, `server/src/store/VaultKeyStore.ts`, `server/src/store/IVaultDocumentRepository.ts`, `server/src/store/FirestoreVaultDocumentStore.ts`, `server/src/store/VaultDocumentStore.ts`, `firestore.rules`, `storage.rules`, `tests/firestore/firestore.rules.spec.ts`, `tests/firestore/storage.rules.spec.ts` |
| Modify shared Zod/TypeScript contracts or shared engines (`shared/`, `server/`, `client/`) | `shared/src/contracts.ts`, `shared/src/PiiDetector.ts`, `shared/src/DeterministicFallbackExtractor.ts`, `shared/src/index.ts`, `shared/package.json`, `server/tests/shared/` |
| Add/update React Atomic Design UI (`atoms/`, `molecules/`, `organisms/`, `views/`), hooks, local doc search, or WebCrypto/Auth/Vault/Gateway services | `client/src/components/atoms/` (incl. `BrandLogo.tsx`), `client/src/components/molecules/`, `client/src/components/organisms/` (incl. `AuthGate.tsx`, `PdfViewerModal.tsx`, `VaultSearchPanel.tsx`, `VaultUnlockModal.tsx`), `client/src/views/VaultView.tsx`, `client/src/views/TasksView.tsx`, `client/src/views/PrivacyLabView.tsx`, `client/src/views/SettingsView.tsx`, `client/src/hooks/` (incl. `useTheme.ts`, `useVaultDocuments.ts`), `client/src/services/ClientCryptoService.ts`, `client/src/services/DocumentIndexCache.ts`, `client/src/services/EpubParserService.ts`, `client/src/services/LocalBm25Search.ts`, `client/src/services/OfflineUploadQueue.ts`, `client/src/services/PdfParserService.ts`, `client/src/services/VaultKeyService.ts`, `client/src/services/VaultStorageService.ts`, `client/src/services/DeviceTrustStorage.ts`, `client/src/services/firebaseAuth.ts`, `client/src/services/GatewayClient.ts` |
| Run or add unit, E2E, live smoke, or isolated holdout tests | `package.json`, `playwright.config.ts`, `e2e/oscar.e2e.spec.ts`, `e2e/privacyLabCorpus.e2e.spec.ts`, `e2e/fixtures/piiCorpus10.ts`, `scripts/test-ner-live.mjs`, `server/vitest.config.ts`, `server/tests/`, `server/tests/middleware/rateLimit.spec.ts`, `server/tests/e2e/`, `client/vitest.config.ts`, `client/tests/`, `.eval-harness/vitest.config.ts`, `.eval-harness/` |
| Edit CI/CD, linting, TypeScript, or workspace build configs | `.github/workflows/ci.yml`, `.github/workflows/codeql.yml`, `.github/dependabot.yml`, `Dockerfile`, `.dockerignore`, `package.json`, `playwright.config.ts`, `server/package.json`, `client/package.json`, `shared/package.json`, `server/tsconfig.json`, `client/tsconfig.json`, `shared/tsconfig.json`, `server/eslint.config.mjs`, `client/eslint.config.mjs`, `client/vite.config.ts` |
| Update specifications or OpenAPI contract | `docs/spec/architecture.md`, `docs/spec/contracts.md`, `docs/spec/privacy-guard-spec.md`, `docs/spec/openapi.yaml`, `docs/spec/multi-agent-system.md`, `docs/spec/release-audit-checklist.md`, `docs/spec/codebase-map.md` |

---

## 4. Entry Points & Architecture Wiring

- **Server Boot:** `server/src/index.ts` calls `startServer(app)`. In production (`K_SERVICE` or `NODE_ENV=production`), `createApp()` enforces `CORS_ORIGIN`, `ALLOWED_USER_UID`, and `FIREBASE_PROJECT_ID`/`GOOGLE_CLOUD_PROJECT`, and `startServer()` validates `OSCAR_MASTER_KEY` via `parseMasterKey()` (`server/src/security/requestKey.ts`) and zeroes the temporary buffer; if the active store implements `verifyConnection()`, it runs it before listening on `PORT` (default `3000` locally, `8080` in Cloud Run `Dockerfile`). `server/src/app.ts` (`createApp`) sets `app.set('trust proxy', 1)`, wires CORS (allowing `Authorization` and `X-Oscar-Encryption-Key`), logs request duration, selects `FirestoreTaskStore` / `FirestoreVaultKeyStore` / `FirestoreVaultDocumentStore` when `FIREBASE_PROJECT_ID` is set or falls back to `TaskStore` / `VaultKeyStore` / `VaultDocumentStore`, keeps `/api/health` public, and then applies `apiRateLimiter` -> default `100kb` `express.json()` parser (skipping `POST /api/rag/vision-page`, which mounts a route-scoped `4mb` JSON parser in `server/src/routes/rag.ts`, and serving `/api/docs` only when `!isProd`) -> `authMiddleware` -> `uidRateLimiter` -> protected `/api/memos`, `/api/tasks`, `/api/vault/keys`, `/api/vault/documents`, and `/api/rag` routes (L9), and registers `errorHandler` last.
- **Client Boot:** `client/index.html` loads `client/src/main.tsx`, which mounts `<App />` (`client/src/App.tsx`) in `React.StrictMode`. When `VITE_FIREBASE_API_KEY` is configured, `AuthGate` (`client/src/components/organisms/AuthGate.tsx`) gates access behind Firebase Auth `Google Sign-In` (`client/src/services/firebaseAuth.ts`). On mount, `App.tsx` checks `GET /api/vault/keys`: if a `VaultKeyBundle` is enrolled, it attempts local unwrap via `DeviceTrustStorage` (`IndexedDB` non-extractable `CryptoKey`) or prompts `VaultUnlockModal` (`webauthn-prf` or `pbkdf2-recovery`). The active Vault `DEK` is held strictly **in-memory** (`KEY_STORE` in `ClientCryptoService.ts`, never persisted to `window.sessionStorage` or Web Storage); gateway `/api/memos` and `/api/tasks` requests attach only an **HKDF-SHA-256 domain-separated task subkey** (`oscar-task-v1` / `oscar-task-subkey-salt-v1`) in `X-Oscar-Encryption-Key`. `App.tsx` fetches vault documents through `useVaultDocuments` and tasks through `useTasks`, and renders `InstallPrompt`, the `VaultView`/`TasksView`/`PrivacyLabView`/`SettingsView` view switcher, and offline/key-control state. Inside `VaultView`, `VaultSearchPanel` provides local-only BM25 document search by lazily loading `fflate` (`EpubParserService.ts`) or `pdfjs-dist` (`PdfParserService.ts`, including `renderPageToPngBase64` for explicit single-page Vision) to extract chunks validated by `DocumentChunkSchema`/`DocumentIndexSchema`/`ChunkSearchResultSchema` (`shared/src/contracts.ts`), caching encrypted indexes in IndexedDB `oscar_doc_index` (`DocumentIndexCache.ts`, `0x02` AAD), and ranking queries via `LocalBm25Search.ts`. From search results, `VaultSearchPanel` optionally invokes `RagClient.ts` (Bearer ID token only, never `X-Oscar-Encryption-Key`) for `POST /api/rag/ask` (Strict Grounded RAG over top matched excerpts) and—only on PDF `hasImages` pages after an explicit Vision consent modal (`consentConfirmed: true`)—`POST /api/rag/vision-page`.
- **Worker Boot:** `server/src/worker/index.ts` boots the standalone Tier-2 GLiNER ONNX NER & embedding worker Express app (`server/src/worker/nerApp.ts`) backed by `server/src/worker/nerPipeline.ts`, `server/src/worker/glinerRunner.ts` (`onnx-community/gliner_multi-v2.1` via pure `onnxruntime-node` + `AutoTokenizer` from `@huggingface/transformers@4.3.2`, no `gliner` npm package), and `server/src/worker/embeddingPipeline.ts` (lazy, DI-injectable `@huggingface/transformers` `feature-extraction` pipeline defaulting to `Xenova/multilingual-e5-small`, configurable via `EMBED_MODEL_ID`, reusing `NER_CACHE_DIR` & `NER_ALLOW_REMOTE_MODELS`, E5 `"query: "` / `"passage: "` prefixing, `pooling: 'mean'`, `normalize: true`, zero DB persistence, zero raw text or vectors logged), packaged via the 3-stage `Dockerfile.worker` (`node:24-slim`, `prod-deps` with `--omit=dev`, `PORT=8080`, `USER node`, `0700` cache dir, `MAX_GLINER_MODEL_BYTES` preload cap, `node dist/server/src/worker/index.js`, optional `PRELOAD_NER_MODEL` build arg). It exposes `/api/health` publicly and applies `apiRateLimiter -> authMiddleware (checkRevoked: true) -> uidRateLimiter` followed by `express.json({ limit: '64kb' })` on `POST /api/ner/analyze` and `express.json({ limit: '256kb' })` on `POST /api/embed` (L9), with no Firestore/Gemini/encryption-key handling. `server/src/app.ts` and the root `Dockerfile` remain free of embedding/ONNX code.
- **Request, Privacy, Encryption & Persistence Flow:**
  1. `GatewayClient` (`client/src/services/GatewayClient.ts`) handles HTTP transport for `/api/memos` and `/api/tasks` requests and attaches the `X-Oscar-Encryption-Key` header via `ClientCryptoService`. `PrivacyLabView` (`client/src/views/PrivacyLabView.tsx`) runs locally by default in browser memory via `maskDeterministicPii` and `rehydrateTokens` from `@oscar/shared` with zero automatic API calls and zero persistence; users can optionally enable the top `Apply Tier-2 (GLiNER ONNX)` `role="switch"` toggle (sole Tier-2 trigger, `OFF` by default, `600 ms` debounce, `AbortController`, inline loading pill, immediate revert on `OFF`; redundant lower button removed, comparison results panel retained) via `NerWorkerClient` (`client/src/services/NerWorkerClient.ts`) to `VITE_NER_WORKER_URL/api/ner/analyze` (Bearer ID token only, never `X-Oscar-Encryption-Key`).
  2. `POST /api/memos` (`server/src/routes/memos.ts`) validates `MemoInputSchema`, masks PII locally with `PrivacyGuard.mask()` (backed by `PiiDetector` in `@oscar/shared`), sends `<user_memo>`-sandboxed text to `GeminiOrchestrator` (rate-limited at 12 RPM / 8,000ms SLA timeout via `RateLimiter`, with automatic `DeterministicFallbackExtractor` fallback), rehydrates PII tokens in memory with `PrivacyGuard.rehydrate()`, encrypts sensitive fields via `EncryptionService.encrypt()` (AES-256-GCM, 12-byte IV, 16-byte authTag), zeroes the key buffer in `finally`, and persists `MemoEntity`, `TaskEntity`, and `PrivacyAuditLog` atomically via `ITaskRepository.commitBatch()`.
  3. `POST /api/rag/ask` and `POST /api/rag/vision-page` (`server/src/routes/rag.ts` -> `RagOrchestrator`) validate `RagAskRequestSchema` / `VisionPageRequestSchema` (`consentConfirmed: true` required for Vision; route-scoped `4mb` JSON parser), mask PII in question and chunks via `PrivacyGuard.mask()`, sandbox inputs in XML tags, call Gemini Flash (returning `503 AI_UNAVAILABLE` if `GEMINI_API_KEY` is unset), verify citation `chunkId` values against the request chunks (refusing if absent), rehydrate tokens strictly in RAM, and perform zero DB persistence.
- **Shared Contracts & Engines Wiring:** Authoritative Zod schemas and shared deterministic modules live in `shared/src/` (`contracts.ts`, `PiiDetector.ts`, `DeterministicFallbackExtractor.ts`, `LinguisticNormalizer.ts`, `TemporalResolver.ts`, re-exported by `shared/src/index.ts` and `shared/package.json`). `server/` and `client/` resolve `@oscar/shared` via `tsconfig.json` `paths` and Vitest/Vite `resolve.alias` (`server/vitest.config.ts`, `client/vitest.config.ts`, `client/vite.config.ts`, `.eval-harness/vitest.config.ts`).
- **Test & CI Roots:** `server/vitest.config.ts` runs `server/tests/**/*.spec.ts` (Node, 95% coverage gate; `server/tests/e2e/` via `npm run test:e2e`); `client/vitest.config.ts` runs `client/tests/` (`jsdom`, 90% coverage gate); `tests/firestore/firestore.rules.spec.ts` verifies `firestore.rules` against the Firebase Emulator via `@firebase/rules-unit-testing`; `playwright.config.ts` sets `VITE_NER_WORKER_URL: 'http://127.0.0.1:4199'` in `buildClientEnv()` and runs `e2e/oscar.e2e.spec.ts` (3/3) and `e2e/privacyLabCorpus.e2e.spec.ts` (2/2, using `e2e/fixtures/piiCorpus10.ts`) in Chromium against local `server/` and `client/` via `npm run test:e2e:browser`; `scripts/test-ner-live.mjs` provides an opt-in live NER worker smoke script via `npm run test:ner:live` (NOT run in CI); `.eval-harness/vitest.config.ts` runs holdout specs (6 suites, 257 tests) via `npm run eval:holdout`; `.github/workflows/ci.yml` (actions pinned to commit SHAs) executes `lint-and-typecheck` (server/shared/client typecheck & lint plus root `npm run format:check`), `test-server`, `test-client`, `build-verification` (server, shared typecheck, and client production build), `eval-holdout`, `firestore-rules-emulator`, `security-audit` (blocking `npm audit --audit-level=high` across root, `server/`, and `client/`), and `e2e-playwright` (Playwright Chromium browser E2E gate with a doc-only PR skip optimization: `pull_request` events touching only `docs/`, `README.md`, `LICENSE`, or `.gitignore` skip Chromium installation and Playwright execution, while `push` to `main` and all other changes run the full E2E suite) on Node 24; `.github/workflows/codeql.yml` (actions pinned to commit SHAs) runs CodeQL SAST analysis (`javascript-typescript`, `build-mode: none`, `queries: security-extended`) on `push` and `pull_request` to `main` plus a weekly Monday `03:00 UTC` schedule.
- **Hybrid Semantic Search Notes (`feat/v2.1-semantic-rag-embeddings`):** Added `EMBED_MAX_TEXTS_PER_BATCH` (`32`), `EMBED_MAX_TEXT_LENGTH` (`2_000`), `EmbedModeSchema`, `EmbedRequestSchema`, `EmbedResponseSchema`, and optional backwards-compatible `embeddings` / `embeddingModelId` on `DocumentIndexSchema` in `shared/src/contracts.ts`. Added `server/src/worker/embeddingPipeline.ts` (`Xenova/multilingual-e5-small` default, `EMBED_MODEL_ID` override, E5 `"query: "` / `"passage: "` prefixing, `pooling: 'mean'`, `normalize: true`, reusing `NER_CACHE_DIR` / `NER_ALLOW_REMOTE_MODELS`, zero DB persistence, zero raw text/vector logs) and `POST /api/embed` in `server/src/worker/nerApp.ts` (`apiRateLimiter -> authMiddleware (checkRevoked: true) -> uidRateLimiter -> express.json({ limit: '256kb' })`). Added `client/src/services/EmbedClient.ts` (Bearer-only, batched) and `client/src/services/HybridSearch.ts` (`cosineSimilarity`, `rankChunksBySemanticSimilarity`, `reciprocalRankFusion` with `RRF_DEFAULT_K = 60`, `searchChunksHybrid`), and wired `VaultSearchPanel.tsx` so `Classic` mode remains 100% local BM25 while `AI` mode (`"Hybrid Content Search (BM25 + Semantic)"`) caches embeddings inside `DocumentIndexCache` (`0x02` AAD), checks cross-document/query `embeddingModelId` consistency, sends top 5 RRF-fused excerpts to `POST /api/rag/ask`, and falls back to local BM25 with an inline note when `VITE_NER_WORKER_URL` is unset, `/api/embed` fails/times out, or model IDs mismatch. `server/src/app.ts` and root `Dockerfile` remain free of embedding/ONNX code. Live verified test counts on this branch: `server` (`34` suites, `648` tests, `95.47%` branch coverage), `client` (`50` suites, `465` tests, `90.20%` branch coverage), `eval:holdout` (`6` suites, `257` tests), Playwright Chromium E2E (`2` suites, `5` tests, `5/5` passed).
- **Security Hardening Notes (`feat/v2.1-hardening-and-direct-ask-ai`):** Replaced tracked `.firebaserc` with identity-neutral `.firebaserc.example` and gitignored local `.firebaserc` (**L1**). Enforced mandatory `0x02` AAD and removed `exportKeyForHeader` in `ClientCryptoService.ts` (**L3**). Replaced verbose offline queue error messages with safe short error codes in `OfflineUploadQueue.ts` (**L5**). Enabled `checkRevoked: true` on `verifyIdToken` in `firebaseAuth.ts` (**L8**). Ordered middleware to keep `/api/health` public, then `apiRateLimiter` -> JSON body parser (and `!isProd` `/api/docs` in `app.ts`) -> `authMiddleware` -> `uidRateLimiter` -> protected routes; `nerApp.ts` applies `apiRateLimiter -> authMiddleware -> uidRateLimiter -> express.json({ limit: '64kb' })` on `POST /api/ner/analyze` (**L9**). Added normalized verbatim quote substring verification alongside citation `chunkId` checks in `RagOrchestrator.ts` (**L10**). Switched `Dockerfile` and `Dockerfile.worker` to 3-stage compiled JS runtimes (`prod-deps` with `--omit=dev`, `server/tsconfig.build.json`, `node dist/...`), added `MAX_GLINER_MODEL_BYTES` preload cap and `0700` cache directory in `Dockerfile.worker`, and documented optional SHA-256 digest pinning for `node:24-slim` (**L12**). Documented optional deploy-time `connect-src` CSP tightening in `firebase.json` (**L13**). Added direct single-document `Ask AI` in `VaultSearchPanel.tsx` when a specific document is selected. Live verified test counts on this branch: `server` (`33` suites, `633` tests), `client` (`48` suites, `435` tests), holdout (`6` suites, `257` tests), Playwright Chromium E2E (`2` suites, `5` tests).
- **Security Hardening Notes (`fix/v2.0-claude-audit-remediation`):** Added linear-time `moneyRegex` and `emailRegex` lookbehinds in `shared/src/PiiDetector.ts`, opaque `Doc N` / `Section N` labels replacing raw `documentTitle` / `chapterTitle` sent to Gemini in `RagOrchestrator.ts` (`askGrounded()` and `analyzeVisionPage()`), streaming `ReadableStream` byte cap abort (`MAX_GLINER_MODEL_BYTES`) and `redirect: 'manual'` HTTPS-only Hugging Face allowlist (`MAX_REDIRECTS = 5`) in `glinerRunner.ts`, fail-closed auth checks in `VaultStorageService.ts` and `DocumentIndexCache.ts` when Firebase is initialized and `currentUser` is `null`, `MIN_RECOVERY_PASSPHRASE_LENGTH = 12` enrollment enforcement in `VaultKeyService.ts`, `MAX_EPUB_COMPRESSED_BYTES = 25 MB` & `MAX_EPUB_ENTRY_COUNT = 2,000` in `EpubParserService.ts`, and `isEvalSupported: false`, `MAX_PDF_PAGES = 500`, & `MAX_PDF_CANVAS_DIMENSION = 4,096` in `PdfParserService.ts`. Live verified test counts on this branch: `server` (`33` suites, `628` tests), `client` (`48` suites, `429` tests), holdout (`6` suites, `257` tests), Playwright Chromium E2E (`2` suites, `5` tests).
- **Security Hardening Notes (PR S2 / `fix/security-audit-s2-and-pii`):** CI/CodeQL GitHub Actions workflows are documented as SHA-pinned with `queries: security-extended` for CodeQL, alongside `Dockerfile`, `.dockerignore`, and `.github/dependabot.yml` additions. Prior PR S1 (`fix/security-audit-s1-blockers`) added Hosting CSP headers, owner-UID locked `firestore.rules` / `storage.rules`, HKDF task subkey derivation, removal of `sessionStorage` DEK persistence, and raised the minimum recovery passphrase length to 12 characters.

---

## 5. Restricted, Isolated & Sensitive Zones

- **Isolated Holdout Harness (`.eval-harness/`):** Physically excluded from `shared/tsconfig.json`, `server/tsconfig.json`, `client/tsconfig.json`, `client/vite.config.ts`, `server/vitest.config.ts`, and `client/vitest.config.ts` so holdout tests do not share build or coverage graphs with Maker tests. Execute solely via `npm run eval:holdout`.
- **Environment & Credential Files:** `.gitignore` blocks all `.env` / `.env.*` files (except `.env.example`), `*.pem`, `*.key`, `*credentials*.json`, `*service-account*.json`, and `*firebase-adminsdk*.json`. Never read, search inside, log, or commit secret files; use `.env.example` as the template.
- **Lockfiles:** `package-lock.json`, `server/package-lock.json`, and `client/package-lock.json` pin installed dependencies (`npm ci` in `.github/workflows/ci.yml`); do not edit them manually outside approved dependency updates.
- **Specification Governance (`docs/spec/multi-agent-system.md`):**
  - **§4.2 Continuous Specification Regression Audit Gate:** Changes to `docs/` or domain schemas require Architecture & Security Critic review (crypto soundness, ECMAScript RegExp validity, Zod/OpenAPI/Firestore sync, zero PII).
  - **§4.5 Pre-Edit Verification Gate:** Major restructures or new architectural/security claims in `README.md` or `docs/spec/` require a read-only Auditor baseline first (not required for trivial fixes).
  - **§4.6 Documentation Tone & Engineering Humility:** Use plain, factual engineering language without promotional superlatives, and keep implemented scope distinct from future goals.
  - **§7.2 Protected `main` Branch:** `main` is immutable to agent automation; work occurs on task branches and merges require human Supervisor approval.
