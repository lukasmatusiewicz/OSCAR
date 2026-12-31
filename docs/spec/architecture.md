# OSCAR System Architecture Specification

## 1. Purpose & System Scope
**OSCAR** (**O**rchestrated **S**ecure **C**onfidential **A**gent **R**untime) is currently implemented in **v1.0 + v1.5a + v1.5b + v1.5c (v1.5 closing)** as a single-user privacy-first Confidential Document Vault & Privacy Assistant with Firebase Authentication (`Google Sign-In` + `ALLOWED_USER_UID` allowlist), default-deny owner-isolated `firestore.rules` and `storage.rules`, `maxOutputTokens` FinOps bounds, and cross-device zero-knowledge key wrapping. It combines whole-PDF (`application/pdf`) and EPUB (`application/epub+zip`) client-side `AES-256-GCM` binary encryption, direct Firebase Cloud Storage resumable transfer (with a local/dev/E2E gateway blob fallback), a Browser-RAM Document Viewer (`PdfViewerModal` with ephemeral Blob URL preview for PDFs and RAM-decrypted Blob URL download for EPUBs), `Light`/`Dark`/`System` theme support (`useTheme`), manual zero-AI E2EE tasks, and a redesigned **Privacy Lab** (`PrivacyLabView.tsx`) providing a 100% local, zero-persistence side-by-side PII inspector (zero API calls, 10-category breakdown, and round-trip rehydration check), alongside server-side `PrivacyGuard` + Google Gemini structured extraction (`DeterministicFallbackExtractor` failover).

The foundational principle of OSCAR is **Confidentiality by Design**: no sensitive user data—such as personal names, email addresses, monetary amounts, phone numbers, international bank account numbers (IBANs), health data, customer/contract identifiers, confidential PDFs, or tokens/keys—ever leaves the private, trusted execution boundary in plaintext, and unencrypted cleartext PII or cleartext documents are **never persisted** to public cloud storage.

> [!NOTE]
> **Implemented Scope (`v1.0` + `v1.5a` + `v1.5b` + `v1.5c` — v1.5 closing) vs. Planned Roadmap (`v2.0`):**
> The current codebase implements:
> - **`v1.0`**: Privacy Guard local PII masking, Gemini structured extraction with `DeterministicFallbackExtractor` failover, and `AES-256-GCM` envelope encryption at rest.
> - **`v1.5a`**: Single-user Firebase Auth (`Google Sign-In` + `firebase-admin` `ALLOWED_USER_UID` verification), `firestore.rules` verified against the Firebase Emulator, and the `GEMINI_MAX_OUTPUT_TOKENS` FinOps cap.
> - **`v1.5b`**: Cross-Device Zero-Knowledge Key Wrapping (client-generated 256-bit `AES-GCM` `DEK` held strictly in-memory in `KEY_STORE` — never persisted to `window.sessionStorage` or Web Storage — wrapped by `webauthn-prf` hardware key slots using `authenticatorAttachment: 'cross-platform'`, `userVerification: 'required'`, optional `VITE_WEBAUTHN_RP_ID`, and `usb`+`nfc` transport augmentation preserving `['internal']`-only, and/or a `pbkdf2-recovery` passphrase slot with `>= 600,000` iterations and minimum 12-character passphrase, plus defense-in-depth `PBKDF2_MIN_ITERATIONS` to `PBKDF2_MAX_ITERATIONS = 10_000_000` bounds in `unwrapWithRecoveryPassphrase()`, `users/{uid}/vault/keyBundle` storage with `expectedUpdatedAt` optimistic concurrency returning HTTP `409 Conflict` `BUNDLE_CONFLICT`, optional "Trust This Device" `non-extractable CryptoKey` in `IndexedDB` with a `30`-day default TTL configurable in `SettingsView`, and an in-UI ephemeral-key warning).
> - **`v1.5c` (v1.5 closing & PR S1/S2 security hardening)**: Confidential Document Vault (whole-PDF `application/pdf` and EPUB `application/epub+zip` client-side `AES-256-GCM` binary encryption using `0x02` AAD binding `oscar-blob-v1|<uid>|<docId>`, encrypted document metadata, direct resumable upload/download to Firebase Cloud Storage `users/{uid}/vault/blobs/{docId}.enc` protected by owner-UID locked `storage.rules` enforcing `contentType == 'application/octet-stream'` and `<= 200 MB` with CORS setup via `storage.cors.json.example`, server-side Cloud Storage blob cleanup on `DELETE /api/vault/documents/:id`, local/dev/E2E `/api/vault/documents/:id/blob` fallback, a zero-knowledge encrypted offline upload queue (`OfflineUploadQueue.ts` in IndexedDB `oscar_offline_uploads` / `pending_uploads`), a Browser-RAM Document Viewer that revokes `URL.createObjectURL(blob)` on close, unmount, or Vault Lock, and a locked-vault banner directing users to `Settings` only), Vite `manualChunks` vendor code-splitting (`firebase`, `libphonenumber`, `zod`, `react-vendor`; zero `> 500 kB` chunk warning), `Light`/`Dark`/`System` theme support (`useTheme` with WCAG 2.1 AA dark mode contrast `--oscar-primary: #2563eb` / `--oscar-primary-hover: #1d4ed8`), `Vault Dial Hexagon` emblem (`BrandLogo.tsx`, `favicon.svg`, `icon-192.svg`, `icon-512.svg`), Product Separation into `Vault` (primary tab), `Tasks` (manual zero-AI E2EE tasks with explicit `Title` + `Description` fields, editable custom category tabs via `useTaskCategories.ts` / `oscar_task_categories`, conditional `.ics` export, and no legacy AI/fallback clutter), `Privacy Lab` (compact 100% local, zero-persistence side-by-side PII inspector with 10-category breakdown and rehydration check), and `Settings`, plus PR S1/S2 gateway and supply-chain hardening (see §5.4 and §6.4).
>
> *Note: Client-side `tesseract.js` OCR photo intake and `text/plain` vault document storage were removed in `v1.5` closing in favor of direct `PDF` + `EPUB` storage and a planned opt-in Vision OCR approach in `v2.0`.*
>
> Planned **v2.0** features (derived document workflows, optional user-consented Vision OCR/image analysis for specific pages, multi-tenant auth, and Strict Grounded RAG) are documented in Sections 6.4 and 7 and are **not yet implemented**.

---

## 2. High-Level System Architecture

OSCAR follows a multi-tiered, decoupled client-server architecture designed for high security, end-to-end type safety, and an installable PWA manifest + in-memory deterministic offline fallback (no Service Worker asset caching yet).

```mermaid
flowchart TD
    subgraph ClientLayer ["Client Layer (Web Application - Trusted Boundary)"]
        AUTH_GATE["AuthGate & Firebase Google Sign-In\n(when VITE_FIREBASE_API_KEY set)"]
        UI["React + Vite UI (Atomic Design: Vault, Tasks, Privacy Lab, Settings)"]
        HOOKS["Domain Hooks (useVaultDocuments, useTasks, useTaskCategories, usePrivacyShield, useTheme)"]
        CRYPTO["WebCrypto AES-256-GCM (Envelope, 0x02 AAD Blob & HKDF Task Subkey)"]
        KEY_STORE[("VaultKeyService & In-Memory KEY_STORE\n(Wrapped DEK / IndexedDB Non-Extractable KEK)")]
        REST_CLIENT["Gateway REST Client, VaultStorageService & Offline Fallback\n(Bearer ID Token + HKDF Task Subkey Header)"]
    end

    subgraph ServerGateway ["Backend Gateway & Orchestrator (Node.js / TypeScript)"]
        API["Express 5 Gateway (trust proxy = 1)"]
        HTTP_RL["IP Rate Limiter -> firebaseAuth -> UID Rate Limiter\n(apiRateLimiter -> authMiddleware -> uidRateLimiter)"]
        FB_AUTH["firebaseAuth Middleware\n(firebase-admin + ALLOWED_USER_UID, Fail-Closed Prod)"]
        RATE_LIMIT["Outbound Token-Bucket Limiter\n(12 RPM Gemini, Max 2 Retries)"]
        PG["Privacy Guard Engine (ECMAScript Regex Masker / Re-hydrator)"]
        TOKEN_STORE[("Ephemeral In-Memory Token Map\n(Request Scope)")]
        ORCH["AI Agent Orchestrator (@google/genai)\n(8000ms AbortSignal, maxOutputTokens: 2048)"]
        AUDIT["Privacy Audit Logger (Anonymized Telemetry)"]
        FALLBACK["DeterministicFallbackExtractor (Rule-Based Engine)"]
    end

    subgraph ExternalAI ["External AI Infrastructure"]
        GEMINI["Google Gemini API (gemini-helium, v1beta)\nStructured Outputs (responseSchema)"]
    end

    subgraph PersistenceLayer ["Persistence & Sync Layer (Firestore + Cloud Storage or In-Memory Fallback)"]
        FS[("Firebase Firestore\n(firestore.rules: default-deny, owner-isolated)\nAll sensitive fields AES-256-GCM Encrypted")]
        GCS[("Firebase Cloud Storage\n(storage.rules: default-deny, owner-isolated, <= 200 MB)\nWhole-PDF [12B IV | ciphertext+tag]")]
    end

    AUTH_GATE --> UI
    UI -->|"1. Submit confidential memo"| API
    API -->|"2. Inbound HTTP rate limit (429 on >100/60s)"| HTTP_RL
    HTTP_RL -->|"3. Verify Bearer ID token & UID"| FB_AUTH
    FB_AUTH -->|"4. Outbound Gemini token-bucket check"| RATE_LIMIT
    RATE_LIMIT -->|"5. Pass raw text to Privacy Guard"| PG
    PG <-->|"4. Ephemeral token mapping"| TOKEN_STORE
    PG -->|"5. Sanitized XML-escaped prompt"| ORCH
    ORCH -->|"6a. Structured inference (8000ms timeout)"| GEMINI
    ORCH -.->|"6b. On 429 / 503 / timeout fallback"| FALLBACK
    GEMINI -->|"7a. Strict JSON with tokens"| ORCH
    FALLBACK -.->|"7b. Deterministic fallback JSON"| ORCH
    ORCH -->|"8. Return parsed task"| PG
    PG <-->|"9. Atomic single-pass unmasking"| TOKEN_STORE
    PG -->|"10. Re-hydrated task payload"| API
    API -->|"11. Encrypt PII with AES-256-GCM"| API
    API -->|"12. Atomic writeBatch (Memo + Task + Audit)"| FS
    FS -->|"13. Persisted document confirmation"| API
    API -->|"14. Encrypted response payload (HTTP 201)"| REST_CLIENT
    REST_CLIENT -->|"15. Decrypt in client memory"| CRYPTO
    CRYPTO <-->|"16. Read in-memory KEY_STORE DEK / HKDF subkey"| KEY_STORE
    CRYPTO -->|"17. Decrypted domain state"| HOOKS
    HOOKS -->|"18. Atomic re-render (Initial status: DRAFT)"| UI
    REST_CLIENT <-->|"Direct resumable encrypted PDF upload/download\n(users/{uid}/vault/blobs/{docId}.enc)"| GCS
```

---

## 3. Tiered Layer Specifications

### 3.1 Client Layer (Frontend & Cryptographic Boundary)
* **Core Technology:** React 18+ with TypeScript, bundled using Vite (`client/vite.config.ts` configures `manualChunks` vendor code-splitting for `firebase`, `libphonenumber`, `zod`, and `react-vendor`, with zero `> 500 kB` chunk warning).
* **Architecture Pattern:** **Atomic Design** system structured to keep presentational components separated from domain hooks and network transport:
  * `atoms/`: Smallest indivisible UI elements (`Badge`, `BrandLogo`, `Button`, `Input`, `InstallPrompt`, `PrivacyShieldBadge`) stored as flat files under `client/src/components/atoms/` (e.g., `src/components/atoms/Button.tsx`), styled via `src/index.css` with `data-theme` light/dark CSS variables managed by `useTheme`.
  * `molecules/`: Assemblies of atoms functioning as cohesive UI units (`CategoryBadge`, `PrioritySelector`, `SearchBox`, `TokenPreviewBadge`) under `client/src/components/molecules/`.
  * `organisms/`: Self-contained functional widgets bound to domain behavior (`AuthGate`, `PdfViewerModal`, `TaskCard` [obsolete `Action Checklist` subtask list removed; `Edit`, `Mark Done` / `Reopen`, `Delete`, and conditional `.ics` preserved], `TaskList`, `VaultSearchPanel` [persistent upfront `Classic` / `AI` mode toggle defaulting to `Classic` local BM25, zero AI calls before submit in `AI` mode, Gemini API Free Tier disclosure shown in `AI` mode], `VaultUnlockModal`) under `client/src/components/organisms/`.
  * `views/`: Page-level view components implementing **Product Separation** under `client/src/views/`:
    * `VaultView` (`Vault` — primary tab): Confidential Document Vault with encrypted PDFs and EPUBs, collections, upload/download, an ephemeral-key warning banner when no persistent key bundle is enrolled, a locked-vault banner directing users to `Settings` only, an offline upload queue panel with `"Retry Sync"` and `"Discard"` controls, and the Browser-RAM Document Viewer (`PdfViewerModal`).
    * `TasksView` (`Tasks`): Manual, zero-AI E2EE encrypted tasks (decoupled from Gemini extraction).
    * `PrivacyLabView` (`Privacy Lab`): 100% local, zero-persistence side-by-side PII inspector (zero API calls, 10-category breakdown, and round-trip rehydration check).
    * `SettingsView` (`Settings`): YubiKey (`webauthn-prf`), `pbkdf2-recovery`, `Trust This Device` TTL management, and `Theme` selector (`Light`/`Dark`/`System`).
* **Client Authentication (`AuthGate` & `firebaseAuth.ts` — v1.5a):** When `VITE_FIREBASE_API_KEY` is configured, `AuthGate` (`client/src/components/organisms/AuthGate.tsx`) gates application access behind Firebase Auth `Google Sign-In` (`GoogleAuthProvider` + `signInWithPopup` via `client/src/services/firebaseAuth.ts`) and attaches the Firebase ID token (`Authorization: Bearer <Firebase ID Token>`) to protected gateway requests. When `VITE_FIREBASE_API_KEY` is unset in local development/test mode, the client runs without the Firebase Auth popup gate.
* **Client-Side Cryptographic Boundary, Cross-Device Key Wrapping & Local Pre-Flight Masking (WebCrypto API + `VaultKeyService` + `DeviceTrustStorage` + `clientPiiMasker.ts`):** AES-256-GCM encrypted at rest; per-request `DEK` / session key supplied over TLS (single-user architecture enforced via `ALLOWED_USER_UID`; multi-tenant auth is on the v2.0 roadmap).
  - **Cross-Device Zero-Knowledge Key Wrapping (v1.5b):** `VaultKeyService` (`client/src/services/VaultKeyService.ts`) generates a 256-bit `AES-GCM` Data Encryption Key (`DEK`) in browser memory and wraps it with one or more Key Encryption Keys (`KEK`s):
    - `webauthn-prf` hardware key slots (supporting multiple YubiKeys, e.g. Primary + Backup, via WebAuthn `prf` extension with `authenticatorAttachment: 'cross-platform'`, `userVerification: 'required'`, optional `VITE_WEBAUTHN_RP_ID`, and `usb`+`nfc` transport augmentation preserving `['internal']`-only + `HKDF-SHA256` -> `AES-GCM` wrap).
    - `pbkdf2-recovery` passphrase slot (`PBKDF2-SHA256`, `>= 600,000` iterations, minimum 12-character passphrase, random 16-byte salt -> `AES-GCM` wrap; `unwrapWithRecoveryPassphrase()` enforces integer iteration bounds between `PBKDF2_MIN_ITERATIONS` and `PBKDF2_MAX_ITERATIONS = 10_000_000`).
  - **Optional "Trust This Device" (`DeviceTrustStorage`):** `DeviceTrustStorage` (`client/src/services/DeviceTrustStorage.ts`) optionally wraps the `DEK` locally with a browser-local **non-extractable `CryptoKey` in `IndexedDB`**, paired with an `expiresAt` TTL defaulting to **30 days** (`TRUST_DEVICE_DEFAULT_TTL_DAYS = 30`) and user-configurable in the `Settings` tab (`SettingsView.tsx`, including `0` for session-only and instant "Forget This Device / Lock Vault").
  - **Strictly In-Memory DEK & HKDF Task Subkey:** `ClientCryptoService` holds the active Vault `DEK` strictly **in-memory** (`KEY_STORE`, never persisted to `window.sessionStorage` or Web Storage). When calling gateway `/api/memos` or `/api/tasks`, the client derives an **HKDF-SHA-256 domain-separated task subkey** (`oscar-task-v1` / `oscar-task-subkey-salt-v1`) and transmits only that subkey in `X-Oscar-Encryption-Key`; the raw Vault `DEK` is never sent to the server. When no persistent bundle is enrolled, `VaultView` surfaces an ephemeral-key warning banner reminding users to enroll a persistent hardware key or recovery passphrase in `Settings`.
  - **Confidential Document Vault & Browser-RAM Document Viewer (v1.5c / v1.5 closing):**
    - **Whole-PDF & EPUB Client-Side Binary Encryption:** `VaultStorageService` (`client/src/services/VaultStorageService.ts`) encrypts entire `application/pdf` and `application/epub+zip` files in browser memory using the unlocked `DEK` via WebCrypto `AES-256-GCM` with `0x02` AAD binding (`oscar-blob-v1|<uid>|<docId>`). Document metadata (`title`, `collection`, `tags`, `fileName`, `mimeType`, `sizeBytes`, `storagePath`, `createdAt`, `updatedAt`) is encrypted into `encryptedMetadata` before being sent to `/api/vault/documents`.
    - **Direct Resumable Cloud Storage Transfer & Local Fallback:** When `VITE_FIREBASE_STORAGE_BUCKET` is configured, `VaultStorageService` performs direct resumable uploads and downloads to **Firebase Cloud Storage** at `users/{uid}/vault/blobs/{docId}.enc` with `contentType == 'application/octet-stream'`, bypassing Cloud Run's 32 MB HTTP request ceiling (one-time bucket CORS configuration template in `storage.cors.json.example`). `DELETE /api/vault/documents/:id` performs server-side Cloud Storage blob cleanup. When `VITE_FIREBASE_STORAGE_BUCKET` is unset (local/dev/E2E mode), `VaultStorageService` falls back to the gateway binary endpoint `/api/vault/documents/:id/blob` (`express.raw`, 32 MB limit).
    - **Browser-RAM Document Viewer (`PdfViewerModal.tsx`):** Downloads the encrypted blob, decrypts it strictly in browser memory, and creates an ephemeral `Blob` object URL for both `application/pdf` (inline PDF preview) and `application/epub+zip` (safe RAM-decrypted download link). `URL.createObjectURL(blob)` is revoked immediately on modal close, component unmount, or Vault Lock (`hasActiveKey === false`).
    - **Zero-Knowledge Encrypted Offline Upload Queue (`OfflineUploadQueue.ts`):** Uses IndexedDB database `oscar_offline_uploads` (object store `pending_uploads`, `keyPath: 'id'`) to persist **only** `AES-256-GCM` encrypted metadata (`encryptedMetadata`) and `0x02` AAD-bound encrypted document bytes (`encryptedBytes`) — never cleartext document content or metadata. Write operations (`enqueue`, `remove`, `updateFailure`, `clear`) resolve strictly after `tx.oncomplete`. `useVaultDocuments` auto-flushes queued items on `window 'online'`, mount, and vault unlock when online (removing entries only after both metadata creation and blob upload succeed), and `VaultView` exposes manual `"Retry Sync"` and `"Discard"` buttons for pending items.
  - **Theme Support & Branding (`useTheme`, `BrandLogo`):** `client/src/hooks/useTheme.ts` manages `Light` / `Dark` / `System` theme modes persisted in `localStorage` (`oscar_theme`) and synced to `document.documentElement.setAttribute('data-theme', resolved)` with reactive `prefers-color-scheme` listeners and WCAG 2.1 AA dark mode contrast (`--oscar-primary: #2563eb` / `--oscar-primary-hover: #1d4ed8`). The `Vault Dial Hexagon` emblem is shared across `BrandLogo.tsx`, `favicon.svg`, `icon-192.svg`, and `icon-512.svg`.
  - All incoming task titles, summaries, subtasks, and sensitive smart metadata (`location`, `contactPerson`, `amount`, `scheduledTime`) stored in `encryptedPayload` fields are decrypted locally in client memory using WebCrypto AES-256-GCM. Additionally, `clientPiiMasker.ts` provides a client-side PII masking utility for local preview/offline deterministic fallback without leaking cleartext PII. Unencrypted PII and plaintext `DEK`s are never stored in persistent browser databases (`IndexedDB` or `localStorage`).
* **Installable PWA & Offline Fallback:** Installable PWA manifest + in-memory deterministic offline fallback (no Service Worker asset caching yet). The client communicates with the Backend Gateway via REST/HTTP rather than direct Firestore `onSnapshot` subscriptions.
* **Security Posture:** Zero third-party API keys or service account credentials exist in the client bundle. All sensitive AI operations are routed through the backend gateway.

### 3.2 Backend Gateway & Orchestrator
* **Core Technology:** Node.js (`>= 24.12.0`) running TypeScript with compiler configuration set to `strict: true`.
* **Primary Responsibilities:**
  1. **Proxy Trust, Rate Limiter Chain & Single-User Authentication (`rateLimit` + `firebaseAuth`):** `server/src/app.ts` sets `app.set('trust proxy', 1)` for accurate client IP resolution behind Cloud Run. Protected `/api/*` routes (`/api/memos`, `/api/tasks`, `/api/vault/keys`, `/api/vault/documents`) execute `apiRateLimiter -> authMiddleware -> uidRateLimiter` (`server/src/middleware/rateLimit.ts`: `windowMs: 60_000`, `limit: 100`, returning HTTP `429` with `RATE_LIMIT_EXCEEDED`). `server/src/middleware/firebaseAuth.ts` verifies `Authorization: Bearer <Firebase ID Token>` via `firebase-admin` and enforces `decodedToken.uid === ALLOWED_USER_UID` (fail-closed whenever `K_SERVICE` or `NODE_ENV=production` is set; dev-only bypass requires explicit `OSCAR_ALLOW_AUTH_BYPASS=1` outside production). `/api/health` remains public; `/api/docs` is mounted only when `!isProd` (disabled in production).
  2. **Confidentiality Guarding:** Intercepts every inbound prompt, extracts PII tokens using the deterministic algorithmic + regex NER `PrivacyGuard` engine (with multilingual PL/DE/EN morphological lemmatization and an optional Tier-2 ML extension point `maskAsync`, currently unused in production routes), and holds the replacement dictionary in request-scoped ephemeral memory.
  3. **AI Orchestration:** Communicates with the official `@google/genai` SDK using `generateContent` configured with native `systemInstruction`, `responseSchema` (structured outputs derived from Zod contracts), and an explicit `maxOutputTokens` FinOps safeguard (`default: 2048`, overridable via `GEMINI_MAX_OUTPUT_TOKENS`).
  4. **Atomic Re-hydration & Sanitization:** Traverses the returned structured JSON hierarchy, substituting synthetic tokens with original values using atomic single-pass regex replacement.
  5. **AES-256-GCM Envelope Encryption at Rest, HKDF Task Subkey, Zero-Knowledge Vault Key Storage & Document Vault Metadata/Blob Cleanup:** AES-256-GCM encrypted at rest; per-request task subkey supplied over TLS (single-user architecture enforced via `ALLOWED_USER_UID`; multi-tenant auth is on the v2.0 roadmap). The client holds the 256-bit Vault `DEK` strictly **in-memory** (`KEY_STORE` in `ClientCryptoService.ts`, never in `window.sessionStorage`), derives an **HKDF-SHA-256 domain-separated task subkey** (`oscar-task-v1` / `oscar-task-subkey-salt-v1`), and transmits only that subkey in `X-Oscar-Encryption-Key` over TLS/HTTPS; the raw Vault `DEK` is never sent to the server. The gateway uses this subkey strictly within request scope for envelope encryption before persisting to Firestore, applying best-effort defense-in-depth memory zeroing (`fill(0)`, subject to JS runtime/GC semantics) on key buffers after cryptographic operations. Separately, `GET`/`PUT /api/vault/keys` (`server/src/routes/vaultKeys.ts`) persists only the `VaultKeyBundle` (wrapped key ciphertexts, IVs, salts, and public `credentialId`s/labels) at `users/{uid}/vault/keyBundle` with optimistic concurrency (`expectedUpdatedAt` -> HTTP `409 Conflict` `BUNDLE_CONFLICT`)—never plaintext `DEK`, passphrases, or PRF outputs. For the **v1.5c Confidential Document Vault**, `/api/vault/documents` (`server/src/routes/vaultDocuments.ts`) stores only client-encrypted document metadata (`EncryptedDocumentEntity`), performs server-side Cloud Storage blob cleanup on `DELETE /api/vault/documents/:id`, and provides `/api/vault/documents/:id/blob` (`express.raw`, 32 MB limit) as a local/dev/E2E binary blob fallback when `!isProd` and `VITE_FIREBASE_STORAGE_BUCKET` is unset (never receiving plaintext PDFs or `DEK`s).
  6. **Auditability:** Writes anonymized performance and detection metrics (number of tokens masked, types detected, latency in ms) into the audit collection without logging any raw user PII.
  7. **Quota Optimization & Atomic Batches:** Uses Firestore `writeBatch` to bundle memo, task, and audit log into a single commit (3 writes per memo).

### 3.3 External AI Provider Layer (Google Gemini)
* **Model Selection:** `gemini-helium` (default, overridable via optional `GEMINI_MODEL` environment variable) using `DEFAULT_GEMINI_API_VERSION = 'v1beta'` (fixes `@google/genai@3.0.0` `v1` default returning `404`), optimized for low latency and structured extraction. In `v1.0` local/dev execution, the gateway can operate against the Google AI Studio Free Tier (15 RPM / 1500 RPD); for **Planned v1.5 / v2.0 Production**, OSCAR targets the **Pay-as-you-go Gemini API** with FinOps token caps and budget alerts (see §6.4).
* **Gemini API Free Tier Disclosure:** On the Gemini API Free Tier, Google may use submitted prompts to improve its models, which is why OSCAR masks detected PII before sending excerpts.
* **Safe Upstream `ApiError` Logging & Status Mapping (`errorHandler.ts`):** When `@google/genai` returns an `ApiError`, the gateway logs only non-PII metadata (`upstreamStatus`, bounded `upstreamCode`, and validated `model`) and maps statuses explicitly: `401`/`403`→`502 AI_AUTH_ERROR`, `404`→`502 AI_MODEL_NOT_FOUND`, `429`→`429 AI_RATE_LIMITED`, `503`/`504`→`503 AI_UNAVAILABLE`, and other upstream statuses→`502 AI_UPSTREAM_ERROR`.
* **Structured Outputs:** Gemini `generationConfig.responseSchema` is populated with a strict JSON schema generated directly from domain Zod definitions. This eliminates hallucinated formatting, markdown fencing drift, or missing required fields.
* **Native System Instruction:** System directives are passed via the dedicated `systemInstruction` property, cleanly separating control instructions from untrusted user data.
* **Zero Data Retention (ZDR) & API Tier Terms:** Upstream Zero Data Retention depends on the external API tier and governing provider terms: Google AI Studio free-tier data usage terms differ from paid Gemini API / Vertex AI enterprise ZDR terms. Because provider retention policies vary by tier, OSCAR always enforces local `PrivacyGuard` PII masking prior to any outbound Gemini request rather than relying solely on upstream ZDR.

### 3.4 Persistence Layer (In-Memory Fallback & Cloud Firestore)
* **v1.0 / v1.5a / v1.5b / v1.5c Persistence, Firestore & Cloud Storage Security Rules:** Gateway-mediated persistence uses either the in-memory `TaskStore` / `VaultKeyStore` / `VaultDocumentStore` fallbacks (when `FIREBASE_PROJECT_ID` is unset) or Cloud Firestore (`FirestoreTaskStore` / `FirestoreVaultKeyStore` / `FirestoreVaultDocumentStore`). `firestore.rules` enforces a default-deny baseline (`allow read, write: if false;`) with owner-isolated access on `users/{userId}/{document=**}` (`request.auth != null && request.auth.uid == userId`), verified against the official Firebase Emulator (`@firebase/rules-unit-testing`) in the `firestore-rules-emulator` CI job. Wrapped vault key bundles are stored at `users/{uid}/vault/keyBundle` containing only wrapped key ciphertexts, IVs, salts, and public `credentialId`s/labels—never plaintext `DEK`, passphrases, or PRF outputs. Encrypted PDF metadata is stored at `users/{uid}/vault_documents/{docId}` and encrypted PDF blobs (`[12B IV | ciphertext+tag]`) are stored in **Firebase Cloud Storage** at `users/{uid}/vault/blobs/{docId}.enc` under `storage.rules` (default-deny `allow read, write: if false;`, owner-isolated `request.auth != null && request.auth.uid == userId`, and `request.resource == null || request.resource.size <= 200 * 1024 * 1024`, verified via `tests/firestore/storage.rules.spec.ts`).
* **Write Consolidation:** Every memo processing pipeline executes an atomic `writeBatch` consolidating:
  1. `memos/{memoId}`: Metadata + `encryptedPayload`
  2. `tasks/{taskId}`: Operational metadata + `encryptedPayload` (Status: `'DRAFT'`)
  3. `privacy_audit_logs/{auditId}`: Non-PII telemetry log
  Consolidating to 3 writes per memo minimizes database write amplification across both local/Spark tiers and pay-as-you-go Blaze billing.
* **Planned v2.0 Production Posture:** Future v2.0 derived document workflows and Strict Grounded RAG build on top of the v1.5c/v1.5d Blaze/Cloud Storage foundation (see §6.4 and §7).

---

## 4. End-to-End Data Flow Sequence

The complete lifecycle of a user prompt—from raw input to masked AI analysis, unmasking, envelope encryption, database write, and client-side decryption & rendering—is depicted below:

```mermaid
sequenceDiagram
    autonumber
    actor User as User
    participant UI as React UI (Client)
    participant GW as Backend Gateway
    participant PG as Privacy Guard Engine
    participant LLM as Google Gemini (gemini-helium, v1beta)
    participant FS as Firebase Firestore

    User->>UI: Enters memo: "Meeting with Alice Newman (alice@example.com, +49 170 1234567) tomorrow 2pm to approve 15000 EUR budget"
    UI->>GW: POST /api/memos { content, title? }
    GW->>PG: mask(rawContent)
    
    activate PG
    Note over PG: 1. Scan text with ECMAScript regex cascade<br/>2. Match: Email, Phone, Amount, Person<br/>3. Resolve overlaps by priority (1 to 10)<br/>4. Deduplicate entities (Alice Newman -> [PERSON_1])<br/>5. Replace Right-to-Left
    PG-->>GW: SanitizationResult { sanitizedText, tokenMap, riskLevel }
    deactivate PG

    Note over GW: sanitizedText: "Meeting with [PERSON_1] ([EMAIL_1], [PHONE_1]) tomorrow 2pm to approve [AMOUNT_MONEY_1] budget"

    GW->>GW: Enclose in XML boundary: <user_memo>...</user_memo> (escaped)
    GW->>LLM: generateContent({ systemInstruction, prompt, responseSchema, signal: AbortSignal.timeout(8000) })
    
    activate LLM
    Note over LLM: AI parses sanitized text.<br/>Understands entities via tokens.<br/>Decomposes into actionable steps.
    LLM-->>GW: Strict JSON { title: "Approve [AMOUNT_MONEY_1] budget with [PERSON_1]", subtasks: [...] }
    deactivate LLM

    GW->>PG: rehydrate(aiResponse, tokenMap)
    
    activate PG
    Note over PG: Atomic single-pass regex replacement.<br/>TOKEN_PATTERN resolves [TYPE_N] in one pass.<br/>Destroys ephemeral token map.
    PG-->>GW: Re-hydrated Task object (cleartext in memory)
    deactivate PG

    GW->>GW: Encrypt sensitive fields with AES-256-GCM (title, summary, subtasks, location, contactPerson, amount, scheduledTime)
    GW->>FS: writeBatch.commit([MemoEntity, TaskEntity (status: DRAFT), PrivacyAuditLog])
    GW-->>UI: HTTP 201 Created { task, tasks, memo, piiStats }
    UI->>UI: Decrypt AES-256-GCM payload in memory
    UI-->>User: Renders re-hydrated task card in 'DRAFT' status with Human Confirmation button
```

---

## 5. Security, Resilience & Confidentiality Guarantees

### 5.1 AES-256-GCM Envelope Encryption at Rest
To support Confidentiality by Design and GDPR Article 25 (Privacy by Design), no unencrypted cleartext user data or unmasked PII is ever written to Firestore:
1. **Cipher Suite:** Authenticated symmetric encryption using **AES-256-GCM** with a unique 96-bit (12-byte) Initialization Vector (IV) generated per document write and a 128-bit authentication tag.
2. **Payload Structure:** Sensitive fields are serialized to JSON, encrypted, and wrapped in `EncryptedPayloadSchema`:
   ```typescript
   {
     ciphertext: "<base64>",
     iv: "<base64>",
     authTag: "<base64>",
     keyId: "v1"
   }
   ```
3. **Queryable Metadata Separation:** All potentially sensitive fields (`title`, `summary`, `subtasks`, `location`, `contactPerson`, `amount`, `scheduledTime`) are encrypted inside `encryptedPayload`, and `sanitizedContentPreview` is omitted at rest on `MemoEntity` to guarantee zero plaintext PII at rest. Only non-PII operational/queryable fields (`id`, `memoId`, `userId`, `category`, `priority`, `status`, `scheduledDate`, `tags`, `provenance`, `modelVersion`, `createdAt`, `updatedAt`) remain unencrypted to permit efficient Firestore index queries and client-side filtering.
4. **In-Memory DEK, HKDF Task Subkey Transport & Lifecycle (v1.0–v1.5):** AES-256-GCM encrypted at rest; single-user architecture enforced via `ALLOWED_USER_UID` (multi-tenant auth is on the v2.0 roadmap). Under **v1.5b/S1/S2**, the client generates a 256-bit `AES-GCM` `DEK` held strictly **in-memory** (`KEY_STORE` in `ClientCryptoService.ts`, never persisted to `window.sessionStorage` or Web Storage), wrapped by `webauthn-prf` hardware key slots (`userVerification: 'required'`, optional `VITE_WEBAUTHN_RP_ID`, `usb`+`nfc` transport augmentation preserving `['internal']`-only) and/or a `pbkdf2-recovery` passphrase slot (`PBKDF2-SHA256`, `>= 600,000` iterations, minimum 12-character passphrase, random 16-byte salt -> `AES-GCM` wrap; `unwrapWithRecoveryPassphrase()` enforces `PBKDF2_MIN_ITERATIONS` to `PBKDF2_MAX_ITERATIONS = 10_000_000` bounds), persisted as a `VaultKeyBundle` at `users/{uid}/vault/keyBundle` with `expectedUpdatedAt` optimistic concurrency (HTTP `409 Conflict` `BUNDLE_CONFLICT`). Locally, optional "Trust This Device" wraps the `DEK` with a browser-local non-extractable `CryptoKey` in `IndexedDB` with `expiresAt` TTL defaulting to `30` days (`TRUST_DEVICE_DEFAULT_TTL_DAYS = 30`, user-configurable in `SettingsView` including `0` for session-only and instant "Forget This Device / Lock Vault"). For gateway `/api/memos` and `/api/tasks` requests, the client derives an **HKDF-SHA-256 domain-separated task subkey** (`oscar-task-v1` / `oscar-task-subkey-salt-v1`) and sends only that subkey in `X-Oscar-Encryption-Key` over TLS/HTTPS; the raw Vault `DEK` is never sent to the server. The gateway processes the subkey strictly in-memory within the request execution scope, applying best-effort defense-in-depth memory zeroing (`fill(0)`, subject to JS runtime/GC semantics) on key buffers after cryptographic operations.
5. **Whole-PDF & EPUB Client-Side Binary Encryption (`0x02` AAD) & Browser-RAM Viewing (v1.5c / S1 / S2):**
   - **Binary Ciphertext Format:** PDFs (`application/pdf`) and EPUB ebooks (`application/epub+zip`) are encrypted entirely in browser memory with the unlocked 256-bit `DEK` using WebCrypto `AES-256-GCM` with `0x02` AAD binding (`oscar-blob-v1|<uid>|<docId>`).
   - **Encrypted Metadata:** Document attributes (`title`, `collection`, `tags`, `fileName`, `mimeType`, `sizeBytes`, `storagePath`, `createdAt`, `updatedAt`) are encrypted client-side into `encryptedMetadata` (`EncryptedPayloadSchema`) before persistence at `users/{uid}/vault_documents/{docId}`.
   - **Direct Storage Transfer, Cleanup & Fallback:** When `VITE_FIREBASE_STORAGE_BUCKET` is set, encrypted blobs are uploaded/downloaded directly via resumable **Firebase Cloud Storage** transfers (`users/{uid}/vault/blobs/{docId}.enc`, `contentType == 'application/octet-stream'`), bypassing Cloud Run's 32 MB HTTP request ceiling. `DELETE /api/vault/documents/:id` performs server-side Cloud Storage blob cleanup. In local/dev/E2E environments (`!isProd`) without `VITE_FIREBASE_STORAGE_BUCKET`, blobs route through `/api/vault/documents/:id/blob` (`express.raw`, 32 MB limit). Offline uploads are persisted strictly as ciphertext (`encryptedMetadata` + `0x02` AAD-bound `encryptedBytes`) in IndexedDB (`oscar_offline_uploads` / `pending_uploads`) via `OfflineUploadQueue` with `tx.oncomplete` commit gating.
   - **Browser-RAM Document Viewer:** `PdfViewerModal` decrypts the binary blob in browser memory for both `application/pdf` (inline Blob URL preview) and `application/epub+zip` (RAM-decrypted Blob URL download link), revoking `URL.createObjectURL(blob)` strictly on close, unmount, or Vault Lock (`hasActiveKey === false`).

### 5.2 Rate Limiting, Timeouts & Graceful Degradation
To protect against inbound request floods, upstream provider outages, quota exhaustion, and Denial of Service, OSCAR separates inbound HTTP rate limiting from outbound AI provider rate limiting:
1. **Inbound Express HTTP Rate Limiter Chain (`server/src/middleware/rateLimit.ts`):** `server/src/app.ts` enables `app.set('trust proxy', 1)` and wires `apiRateLimiter -> authMiddleware -> uidRateLimiter` (`windowMs: 60_000`, `limit: 100`) on `/api/memos`, `/api/tasks`, `/api/vault/keys`, and `/api/vault/documents`. Requests exceeding the limit are rejected with HTTP `429` (`RATE_LIMIT_EXCEEDED`). This inbound HTTP IP + post-auth UID limiter chain is distinct from the outbound Gemini token-bucket limiter in `server/src/gateway/RateLimiter.ts`.
2. **Outbound Gemini Token-Bucket Rate Limiter (`server/src/gateway/RateLimiter.ts`):** The gateway enforces a strict **12 requests per minute (RPM)** cap per instance on outbound Gemini API calls, safely remaining below the Google AI Studio Free Tier ceiling of 15 RPM. Requests exceeding the outbound rate limit are held in an in-memory queue with jittered exponential backoff (initial delay: 1,000ms, multiplier: 2.0, max 2 retries).
3. **Strict Request Timeouts:** External calls to Gemini API are wrapped with `AbortSignal.timeout(8000)`. End-to-end failover is bounded by this `8000ms` AbortSignal timeout (plus the global 12-RPM token-bucket rate limiter on Gemini API calls).
4. **Deterministic Fallback Extractor (`server/src/agent/DeterministicFallbackExtractor.ts`):** If Gemini is unreachable, times out, or returns HTTP 429/503, the orchestrator runs the local rule-based engine (`< 5ms` execution, `provenance: 'DETERMINISTIC_FALLBACK'`, `modelVersion: 'rule-based-v1'`) without dropping the user memo:
   - **Command-Prefix & Card-Marker Stripping:** `stripCommandPrefixes()` removes conversational greeting preambles and multilingual directive fillers (EN/PL/DE/FR, e.g., *"Remind me to..."*, *"Dodaj mi do listy..."*, *"Erinnere mich..."*, *"Rappelle-moi..."*), and strips structured card markers (`👤 Contact:`, `📍 Location:`, `💰 Amount:`, `⏰ Time:`, `📝 Notes:`) before synthesizing a clean title (3–120 chars).
   - **Metadata Bullet Deduplication:** `deduplicateSummaryMetadata()` ensures each structured card bullet (`Contact`, `Location`, `Amount`, `Time`, `Date`) appears at most once in the generated task summary.
   - **Shared Linguistic & Temporal Resolution (`@oscar/shared`):** Uses `LinguisticNormalizer` (`normalizePersonToNominative`, `normalizeAddressCasing`) for PL/DE/EN morphology normalization and `TemporalResolver` (`resolveRelativeDate`, `extractScheduledTime`, `TEMPORAL_STOP_WORDS`) for ISO/relative date and time extraction while avoiding currency/percentage false positives.
   - **Multilingual Priority & Category Heuristics:** Infers `priority` (`URGENT`, `HIGH`, `MEDIUM`, `LOW`) and `category` (`FINANCE`, `INTERVIEW_PREP`, `WORK`, `HEALTH`, `PERSONAL`, `OTHER`) via keyword lexicons, and extracts bullet/numbered subtasks (`1–10` items, defaulting to a `"Review and process: <title>"` item).
   - **Smart Metadata & Contract Validation:** Extracts `location`, `contactPerson`, `amount`, and `scheduledTime`—preserving `[ADDRESS_N]`, `[PERSON_N]`, and `[AMOUNT_MONEY_N]` tokens as well as remaining uncaptured tokens so post-extraction rehydration never drops PII—and validates the final payload with `ExtractedTaskSchema.parse()`.

### 5.3 Prompt Injection Defense & Structural Demarcation
To eliminate prompt injection, system prompt leakage, and jailbreaks:
1. **Separation of Instructions and Data:** System rules are passed exclusively through Gemini's dedicated `systemInstruction` SDK parameter.
2. **XML Demarcation Boundary:** The sanitized user input is encapsulated inside `<user_memo>...</user_memo>` tags.
3. **Entity Escaping:** Before insertion into the boundary, any existing `<` and `>` characters within the user input are escaped to `&lt;` and `&gt;`, preventing delimiter breakout:
   ```typescript
   function sanitizeForPrompt(sanitizedText: string): string {
     const escaped = sanitizedText.replace(/</g, '&lt;').replace(/>/g, '&gt;');
     return `<user_memo>\n${escaped}\n</user_memo>`;
   }
   ```
4. **Enforced JSON Schema:** Gemini's `responseSchema` forces output strictly into predefined JSON keys. Natural language commentary, markdown code blocks, or injection payload echoes cannot escape the schema structure.

### 5.4 Single-User Authentication, Firestore & Cloud Storage Isolation & Cross-Device Key Wrapping (v1.5a + v1.5b + v1.5c)
1. **Client Sign-In (`AuthGate` & `firebaseAuth.ts`):** When `VITE_FIREBASE_API_KEY` is configured, `AuthGate` (`client/src/components/organisms/AuthGate.tsx`) requires Firebase Auth `Google Sign-In` (`GoogleAuthProvider` + `signInWithPopup` in `client/src/services/firebaseAuth.ts`) and attaches the resulting ID token as `Authorization: Bearer <Firebase ID Token>` on protected API calls.
2. **Gateway Token & UID Verification (`firebaseAuth`):** `server/src/middleware/firebaseAuth.ts` verifies the `Bearer` ID token using `firebase-admin` and enforces `decodedToken.uid === ALLOWED_USER_UID`.
   - **Fail-Closed Production Posture:** `isProductionRuntime()` checks both `NODE_ENV === 'production'` and Cloud Run's `K_SERVICE` environment variable. In production, `createApp()` throws at startup if `ALLOWED_USER_UID` is unset/empty, and any request reaching `firebaseAuth` without `ALLOWED_USER_UID` fails closed with `500 AUTH_MISCONFIGURED` (even if `OSCAR_ALLOW_AUTH_BYPASS=1` is set). Missing/invalid/expired tokens return `401 Unauthorized`, and UID mismatches return `403 Forbidden`.
   - **Explicit Dev-Only Opt-In Bypass:** Outside production, bypass to `LOCAL_DEV_USER_UID` occurs ONLY when `OSCAR_ALLOW_AUTH_BYPASS=1` (or `options.allowAuthBypass === true`) is explicitly set and `ALLOWED_USER_UID` is empty. Otherwise, misconfigured servers return `500 AUTH_MISCONFIGURED`.
   - **Public Endpoints:** `/api/health` remains unauthenticated (`security: []`). `/api/docs` and `/api/docs/openapi.yaml` are mounted only when `!isProd` (disabled in production).
3. **Owner-UID Locked Firestore & Cloud Storage Rules (`firestore.rules`, `storage.rules`) & Hosting Security Headers (`firebase.json`):** `firestore.rules` sets `allow read, write: if false;` as default and permits reads/writes solely under `users/{userId}/{document=**}` when `request.auth != null && request.auth.uid == userId && request.auth.uid == ownerUid()`. `storage.rules` sets `allow read, write: if false;` as default and permits reads/writes solely under `users/{userId}/vault/{allPaths=**}` when `request.auth != null && request.auth.uid == userId && request.auth.uid == ownerUid() && (request.resource == null || (request.resource.size <= 200 * 1024 * 1024 && request.resource.contentType == 'application/octet-stream'))`. Both are verified against the official Firebase Emulator (`tests/firestore/firestore.rules.spec.ts` `5`, `tests/firestore/storage.rules.spec.ts` `6` — `11 / 11` passing). `firebase.json` enforces Hosting CSP (`script-src 'self' https://apis.google.com`, `frame-src blob: https://*.firebaseapp.com https://accounts.google.com`, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`), `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, and `Permissions-Policy`.
4. **Cross-Device Zero-Knowledge Key Wrapping & Trusted-Device Persistence (v1.5b / S1 / S2):**
   - **Client-Generated `DEK` & `KEK` Slots (`VaultKeyService.ts`):** The client generates a 256-bit `AES-GCM` `DEK` held strictly in-memory (`KEY_STORE`) and wraps it with `KEK`s derived from `webauthn-prf` hardware key slots (`userVerification: 'required'`, optional `VITE_WEBAUTHN_RP_ID`, `usb`+`nfc` transport augmentation preserving `['internal']`-only) and/or a `pbkdf2-recovery` passphrase slot (`PBKDF2-SHA256`, `>= 600,000` iterations, minimum 12-character passphrase, random 16-byte salt -> `AES-GCM` wrap; defense-in-depth integer bounds `PBKDF2_MIN_ITERATIONS` to `PBKDF2_MAX_ITERATIONS = 10_000_000` in `unwrapWithRecoveryPassphrase()`).
   - **Zero-Knowledge Server Storage & Optimistic Concurrency (`users/{uid}/vault/keyBundle`):** `GET`/`PUT /api/vault/keys` (`server/src/routes/vaultKeys.ts`) persists ONLY wrapped key ciphertexts, IVs, salts, and public `credentialId`s/labels—never plaintext `DEK`, passphrases, or PRF outputs—and supports `expectedUpdatedAt` optimistic concurrency returning HTTP `409 Conflict` (`BUNDLE_CONFLICT`) on stale writes.
   - **Optional "Trust This Device" (`DeviceTrustStorage.ts`):** Wraps the `DEK` locally with a browser-local **non-extractable `CryptoKey` in `IndexedDB`**, paired with an `expiresAt` TTL defaulting to **30 days** (`TRUST_DEVICE_DEFAULT_TTL_DAYS = 30`) and user-configurable in `SettingsView.tsx` (including `0` for session-only and instant "Forget This Device / Lock Vault").
   - **No `sessionStorage` DEK Persistence:** The Vault `DEK` is never persisted to `window.sessionStorage` or Web Storage; `/api/memos` and `/api/tasks` receive only the HKDF-SHA-256 derived task subkey (`oscar-task-v1` / `oscar-task-subkey-salt-v1`).

---

## 6. Auditability, Traceability & Regulatory Design Alignment

OSCAR uses **Spec-Driven Development (SDD)**, **Contract-First Runtime Validation**, and a **Maker-Checker Multi-Agent Workflow** (`docs/spec/multi-agent-system.md`) to keep implementation behavior aligned with documented specifications and EU regulatory design principles.

### 6.1 Contract Validation & Coverage Gates

| Control Domain | Engineering Standard | OSCAR Operational Implementation |
| :--- | :--- | :--- |
| **Runtime & Static Verification** | System behavior is bounded and validated through structural schemas, static analysis, and automated coverage gates. | • **Contract-First Schemas:** Domain entities and API boundaries are defined in `shared/src/contracts.ts` (`docs/spec/contracts.md`) and `docs/spec/openapi.yaml`.<br/>• **Dual-Layer Schema Validation:** Gemini outputs are constrained via `responseSchema` and re-validated at runtime on the gateway with Zod.<br/>• **Automated Coverage, Holdout, Rules & Browser E2E Gates:** Vitest v5 enforces `>= 95%` thresholds on `server` (**623 tests / 33 suites**, `98.57%` Stmts / `95.14%` Branch / `96.85%` Funcs / `98.73%` Lines) and `>= 90%` branch gate on `client` (**428 tests / 48 suites**, `97.08%` Stmts / `90.04%` Branch / `97.13%` Funcs / `98.09%` Lines), totaling **1,051 standard Vitest v5 tests across 81 suites**. Separately from standard Vitest counts, the isolated `.eval-harness/` holdout suite passes **257 / 257 tests across 6 suites** (`npm run eval:holdout`), Firebase Emulator security rules (`tests/firestore/`) pass **11 / 11 tests across 2 suites**, and the Playwright Chromium browser E2E suite runs **5 deterministic browser E2E tests across 2 suites** (`e2e/oscar.e2e.spec.ts` `3/3` + `e2e/privacyLabCorpus.e2e.spec.ts` `2/2` via `npm run test:e2e:browser`). |
| **Governance & Review Workflow** | Separation between implementation changes, verification runs, and merge approval. | • **Maker-Checker Topology:** Scoped Maker subagents work within PoLP boundaries while independent Auditors/Critics verify tests and specifications.<br/>• **Constitutional Guardrails:** Agents must refuse directives that skip test gates, lower coverage thresholds, or bypass protected-branch governance.<br/>• **Bounded Critique Loops:** Review loops are capped at 2 iterations before human Supervisor escalation. |

### 6.2 Contract-First Runtime Assurance & Deterministic Traceability

In OSCAR, system state transitions and AI-assisted data transformations are structured to remain deterministic, reproducible, and verifiable:
1. **Contract-First Runtime Assurance:** Every payload crossing process or architectural boundaries (client-gateway HTTP requests, external AI prompts, Firestore documents, and inter-agent messages) is validated against typed Zod schemas (`validateContract`). Schema drift and type corruption are caught and handled deterministically at runtime.
2. **Elimination of Ad-Hoc Prompt Coding:** Prompts are not composed of arbitrary or unversioned natural language fragments. All prompts utilize structured, tokenized templates combined with strict JSON schema definitions, guaranteeing reproducible outputs.
3. **Zero-PII Compliance Telemetry:** Structured logs and `PrivacyAuditLog` records capture operational telemetry (timestamps, detected entity types, token counts, risk levels, and execution latency) while excluding cleartext personal data. Note that `FirestoreTaskStore.commitBatch()` persists `privacy_audit_logs` to Firestore, whereas the local in-memory `TaskStore.commitBatch()` fallback omits audit log persistence.
4. **Deterministic Roundtrip Invariance:** The Privacy Guard engine enforces symmetry between sanitization and re-hydration ($\text{rehydrate}(\text{mask}(x)) \equiv x$) for detected tokens, validated by unit and isolated holdout tests.

### 6.3 Regulatory Design Alignment, Implemented Controls & Current Gaps

```mermaid
flowchart LR
    SDD["Spec-Driven Development\n(docs/spec/)"] --> TRACE["Deterministic Traceability\n& Contract Testing"]
    MAS["Maker-Checker Governance\n(PoLP & HITL)"] --> OVERSIGHT["Effective Human Oversight\n(Protected Main Branch)"]
    PG["Privacy Guard Engine\n(Local Masking & Encryption)"] --> PRIVACY["Data Minimization\n& Encrypted Persistence"]

    TRACE --> PLD["EU Product Liability Directive\n(Design Alignment)"]
    OVERSIGHT --> AIACT["EU AI Act\n(Articles 10, 13, 14, 15 Design Alignment)"]
    PRIVACY --> GDPR["GDPR\n(Article 25: Privacy by Design)"]
```

#### A. EU AI Act Design Alignment (Regulation (EU) 2024/1689)
OSCAR incorporates technical safeguards aligned with trustworthy AI design principles. These are engineering controls only—OSCAR has not undergone formal legal certification or third-party conformity assessment:
* **Human Oversight (Article 14) — Implemented:** Newly extracted tasks default to `status: 'DRAFT'` awaiting explicit user confirmation in the UI; autonomous agents operate on task branches while `main` merges are reserved for the human Supervisor.
* **Technical Robustness & Cybersecurity (Article 15) — Implemented:** Dual-layer schema validation (Gemini `responseSchema` + Zod), `<user_memo>` XML prompt demarcation, and AES-256-GCM envelope encryption at rest.
* **Transparency & Traceability (Article 13) — Implemented:** `TaskEntity` records `provenance` (`'GEMINI_FLASH' | 'DETERMINISTIC_FALLBACK'`) and `modelVersion`, and `DeterministicFallbackExtractor` provides deterministic local extraction during upstream outages.
* **Data Governance & Minimization (Article 10) — Implemented with External Terms Dependency:** Sensitive fields are masked locally by `PrivacyGuard` before outbound Gemini calls; however, upstream Zero Data Retention depends on the selected Google API tier (paid/Vertex AI enterprise terms vs. Google AI Studio free tier).

#### B. Known Gaps & v2.0 Roadmap Boundaries
* **In-Memory Audit Omission:** When running without `FIREBASE_PROJECT_ID`, the in-memory `TaskStore.commitBatch()` fallback stores memos and tasks in memory but does not persist `PrivacyAuditLog` records (unlike `FirestoreTaskStore.commitBatch()`).
* **Single-User Auth vs. Multi-Tenant Auth:** `v1.5a` + `v1.5b` implement single-user Firebase Auth (`Google Sign-In` + `ALLOWED_USER_UID`) paired with Cross-Device Zero-Knowledge Key Wrapping (`webauthn-prf` + `pbkdf2-recovery` + optional "Trust This Device" `IndexedDB` `non-extractable CryptoKey` with `30`-day default TTL and backward-compatible ephemeral session mode). Multi-tenant user registration and organization isolation remain on the `v2.0` roadmap.
* **Confidential Document Vault vs. v2.0 AI/RAG Roadmap:** `v1.0` + `v1.5a` + `v1.5b` + `v1.5c` (`v1.5` closing) implement the Confidential Document Vault (whole-PDF and `application/epub+zip` client-side `AES-256-GCM` encryption, Firebase Cloud Storage + `storage.rules` + `storage.cors.json.example`, local/dev `/api/vault/documents/:id/blob` fallback, Browser-RAM Document Viewer with Blob URL revocation, `Light`/`Dark`/`System` theme support, and Product Separation into `Vault`, `Tasks`, `Privacy Lab`, `Settings`) alongside single-user auth, Firestore rules, and cross-device zero-knowledge key wrapping. Derived document workflows, optional user-consented Vision OCR/image analysis for specific pages, and Strict Grounded RAG remain planned `v2.0` roadmap features (see §7).
* **No Formal Legal Certification:** References to the EU AI Act, GDPR Art. 25, and the Revised EU Product Liability Directive describe architectural design alignment, specification traceability (`docs/spec/`), and automated verification gates (`1,051` standard Vitest v5 tests across `81` suites [`623` server / `33` (`95.14%` br.), `428` client / `48` (`90.04%` br.)] with `>= 95%` server / `>= 90%` client thresholds, `257` isolated `.eval-harness/` holdout tests across `6` suites, `11` Firebase Emulator rules tests across `2` suites, and `5` Playwright browser E2E tests across `2` suites), not certified legal compliance.

#### C. EU Product Liability Directive (Revised PLD) Design Alignment
* **Specification-Backed Defect Containment:** Agents implement code against explicit Zod and OpenAPI contracts in `docs/spec/` and run within PoLP directory boundaries.
* **Verifiable Engineering Evidence Trail:** Git commit history, `>= 95%` server / `>= 90%` client Vitest coverage gates (`1,051` standard tests / `81` suites [`623` server / `33`, `428` client / `48`]), isolated `.eval-harness/` holdout checks (`257` tests / `6` suites), Firebase Emulator security rules (`11` tests / `2` suites), Playwright Chromium browser E2E checks (`5` tests / `2` suites), and human PR approvals document verification prior to merge.

---

### 6.4 Production Posture & FinOps Safeguards (v1.5a/v1.5c Implemented vs. v2.0 Planned)

> [!NOTE]
> **Implemented in v1.5a / v1.5b / v1.5c vs. Planned for v2.0:**
> In **v1.5a**, OSCAR implements the explicit `maxOutputTokens` FinOps cap on `GeminiOrchestrator` (`default: 2048`, overridable via `GEMINI_MAX_OUTPUT_TOKENS`) and official Firebase Emulator verification of `firestore.rules` (`@firebase/rules-unit-testing` in CI). In **v1.5c**, OSCAR implements `storage.rules` (`<= 200 MB`, owner-isolated, verified via `tests/firestore/storage.rules.spec.ts`) and direct resumable Firebase Cloud Storage transfers bypassing Cloud Run's 32 MB HTTP request ceiling. The remaining Cloud Run deployment, async ingest worker, and GCP Billing Budget Alert items below remain **planned for v2.0**.

To support production workloads and bound cloud LLM token spend and serverless compute costs:

1. **Implemented v1.5a Safeguards:**
   - **Explicit `maxOutputTokens` Cap:** `GeminiOrchestrator` (`server/src/agent/GeminiOrchestrator.ts`) passes an explicit `maxOutputTokens` ceiling on `generateContent` calls (`default: 2048`, overridable via `GEMINI_MAX_OUTPUT_TOKENS`) so verbose or malformed responses cannot incur unbounded output token consumption.
   - **`firestore.rules` & `storage.rules` Emulator Verification (`firestore-rules-emulator`):** `firestore.rules` and `storage.rules` are verified against the official **Firebase Emulator** (`@firebase/rules-unit-testing` via `tests/firestore/firestore.rules.spec.ts` `5` and `tests/firestore/storage.rules.spec.ts` `6` — `11 / 11` passing in CI) rather than relying on mocked unit tests alone.
   - **Container Packaging & Supply-Chain Controls (PR S2):** Multi-stage non-root Cloud Run `Dockerfile` (`node:24-slim`, `WORKDIR /app/server`, `USER node`, `PORT=8080`) + `.dockerignore`, SHA-pinned GitHub Actions (`firebase-tools@16.0.1`), CodeQL `queries: security-extended`, and `.github/dependabot.yml`.
2. **Planned v2.0 Production Infrastructure & FinOps:**
   - **Firebase Blaze + Pay-as-you-go Gemini API Posture:** Replace Spark-only production assumptions with **Firebase Blaze** (`Firebase Hosting` serving `client/dist`, Cloud Firestore, and `Firebase Cloud Storage` for client-side encrypted PDFs) paired with the **Pay-as-you-go Gemini API**.
   - **Lightweight API Gateway Service (`Cloud Run`):** Deploy the Express gateway as a lightweight `Cloud Run` service configured with `min-instances: 0` and a strict `max-instances: 1` or `2` ceiling for single-user workloads.
   - **Dedicated Scale-to-Zero v2.0 Async Ingest Worker:** Isolate future v2.0 async PDF parsing / ONNX NER ingestion into a separate scale-to-zero `2 GiB RAM` `Cloud Run` Job/worker so memory-heavy document processing does not inflate the lightweight API service footprint or idle cost.
   - **Mandatory GCP Billing Budget Alerts:** Configure GCP Billing Budget Alerts (threshold notifications and automated anomaly awareness) prior to enabling non-zero-cost production workloads.

---

## 7. Product Roadmap: Derived Workflows & Strict Grounded RAG (v2.0 — Future Roadmap, Not Implemented)

> [!IMPORTANT]
> This section documents **planned roadmap capabilities** for `v2.0`. While the `v1.5c` Confidential Document Vault (client-side `AES-256-GCM` encrypted `application/pdf` and `application/epub+zip` documents, Firebase Cloud Storage, encrypted metadata/collections, and Browser-RAM Document Viewer) is implemented, none of the derived document workflows, Vision OCR capabilities, or Strict Grounded RAG capabilities below are implemented in `v1.0`–`v1.5`.

Building on the `v1.5` Confidential Document Vault foundation, OSCAR's `v2.0` roadmap adds intelligent document workflows, selective Vision OCR, and grounded retrieval:

1. **Four Derived Workflows (v2.0):**
   - **Deadline/Renewal Tracker:** Extract and monitor contract renewals, policy expirations, and statutory deadlines.
   - **Document Version Diffing:** Compare revisions across versions of a personal document or contract.
   - **Auto-Filing Collections:** Propose collection placement and metadata tags from sanitized document structure.
   - **Step-by-Step Chapter Checklists:** Decompose dense multi-page documents into chapter-linked actionable checklists.
2. **Optional, User-Consented Vision OCR / Image Analysis (v2.0):**
   - Strictly opt-in per-page multimodal analysis invoked **only for specific pages containing images, scans, or diagrams**.
   - Plain-text pages MUST NEVER be sent automatically to a vision model; local text extraction and `PrivacyGuard` masking remain the default path for text-bearing content.
3. **Strict Grounded RAG Contract (v2.0):**
   - Every RAG answer MUST cite `{ documentTitle, chapterTitle, pageNumber / paragraph }` strictly from retrieved chunks.
   - When supporting evidence is absent in the retrieved context, the assistant MUST explicitly refuse ungrounded guessing rather than synthesizing unverified claims.
4. **Optional `"Check with Tier-2 (ONNX NER)"` Preview in `Privacy Lab` (v2.0):**
   - Planned opt-in button in `Privacy Lab` allowing the user to preview ML-based NER detections alongside the local Tier-1 inspector.
   - When invoked, text is sent strictly to the user's own scale-to-zero `2 GiB RAM` Cloud Run worker—with no database persistence and no outbound Gemini API call—preserving the zero-persistence inspection boundary.
5. **i18n Language Switcher (`EN` / `PL` / `DE`) in `Settings` (not yet implemented):**
   - Planned UI localization switcher in `SettingsView` supporting English (`EN`), Polish (`PL`), and German (`DE`). Not yet implemented in the current release.
6. **Binary `Float32Array` Embedding Storage in `DocumentIndexCache` (planned optimization):**
   - Store vectors as binary `Float32Array` inside the `IndexedDB` AES-256-GCM encrypted payload instead of JSON-serialized `number[][]` arrays to shrink each 384-dim `Xenova/multilingual-e5-small` vector from ~4–6 KB to a fixed 1.5 KB (`384 × 4` bytes) and reduce JSON parse/stringify overhead on large document libraries.
