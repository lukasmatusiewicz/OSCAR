import { test, expect, type APIRequestContext, type Page } from '@playwright/test';

const SERVER_PORT = 3000;
const APP_ROOT_PATH = '/';
const TASKS_API_PATH = '/api/tasks';
const VAULT_DOCS_API_PATH = '/api/vault/documents';
const MEMOS_API_PATH = '/api/memos';
const SERVER_TASKS_URL = `http://localhost:${SERVER_PORT}${TASKS_API_PATH}`;
const SERVER_VAULT_DOCS_URL = `http://localhost:${SERVER_PORT}${VAULT_DOCS_API_PATH}`;

const SESSION_STORAGE_KEY = 'oscar_session_key';
const ACTIVE_KEY_STATUS_TEXT = 'WebCrypto AES-256-GCM Active';
const ENCRYPTED_PLACEHOLDER_TEXT = '🔒 Encrypted Task Content';
const SIMULATED_OFFLINE_WARNING_TEXT = 'Simulated Offline mode active';

const HTTP_OK = 200;
const HTTP_CREATED = 201;

const MEMO_CONFIDENTIAL_INTAKE =
  'Call Alice Newman at alice.newman@example.com or +49 30 12345678 regarding the 1500 EUR invoice tomorrow.';
const TOKEN_PREVIEW_LABELS = ['Person', 'Email', 'Phone', 'Amount'] as const;

interface RecordSummary {
  id: string;
}

interface DocumentListSummary {
  documents: RecordSummary[];
}

async function clearServerState(request: APIRequestContext): Promise<void> {
  const tasksResponse = await request.get(SERVER_TASKS_URL);
  expect(tasksResponse.status()).toBe(HTTP_OK);
  const tasks = (await tasksResponse.json()) as RecordSummary[];
  for (const task of tasks) {
    const deleteResponse = await request.delete(`${SERVER_TASKS_URL}/${task.id}`);
    expect(deleteResponse.status()).toBe(HTTP_OK);
  }

  const docsResponse = await request.get(SERVER_VAULT_DOCS_URL);
  expect(docsResponse.status()).toBe(HTTP_OK);
  const docsBody = (await docsResponse.json()) as DocumentListSummary;
  for (const doc of docsBody.documents) {
    const deleteResponse = await request.delete(`${SERVER_VAULT_DOCS_URL}/${doc.id}`);
    expect(deleteResponse.status()).toBe(HTTP_OK);
  }
}

async function openAppWithActiveSessionKey(page: Page): Promise<void> {
  await page.goto(APP_ROOT_PATH);
  await expect(page.getByTestId('vault-view')).toBeVisible();
  const sessionKey = await page.evaluate(
    (storageKey) => window.sessionStorage.getItem(storageKey),
    SESSION_STORAGE_KEY,
  );
  expect(sessionKey).toBeTruthy();
}

test.describe('OSCAR v1.5c Browser E2E Suite', () => {
  test.beforeEach(async ({ request }) => {
    await clearServerState(request);
  });

  test.afterEach(async ({ request }) => {
    await clearServerState(request);
  });

  test('Vault: encrypted PDF upload, collection filter, and Browser-RAM PDF preview with Blob URL revocation', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const created: string[] = [];
      const revoked: string[] = [];
      const origCreate = URL.createObjectURL.bind(URL);
      const origRevoke = URL.revokeObjectURL.bind(URL);
      URL.createObjectURL = (obj: Blob | MediaSource) => {
        const url = origCreate(obj);
        created.push(url);
        return url;
      };
      URL.revokeObjectURL = (url: string) => {
        revoked.push(url);
        origRevoke(url);
      };
      (window as unknown as { __oscarBlobTracker: { created: string[]; revoked: string[] } }).__oscarBlobTracker = {
        created,
        revoked,
      };
    });

    await openAppWithActiveSessionKey(page);

    const pdfBytes = Buffer.from(
      '%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF',
      'utf-8',
    );
    await page.getByLabel(/pdf document/i).setInputFiles({
      name: 'q4-audit-2026.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBytes,
    });
    await page.getByLabel(/^title$/i).fill('Q4 Audit Report');
    await page.getByLabel(/^collection$/i).fill('Finance');
    await page.getByLabel(/tags/i).fill('audit, q4');

    const createDocPromise = page.waitForResponse(
      (res) => res.url().endsWith(VAULT_DOCS_API_PATH) && res.request().method() === 'POST',
    );
    const uploadBlobPromise = page.waitForResponse(
      (res) => res.url().includes('/blob') && res.request().method() === 'PUT',
    );

    await page.getByTestId('vault-upload-btn').click();

    expect((await createDocPromise).status()).toBe(HTTP_CREATED);
    expect((await uploadBlobPromise).status()).toBe(HTTP_OK);

    await expect(page.getByText('Q4 Audit Report')).toBeVisible();
    await expect(page.getByText('#audit')).toBeVisible();

    // Collection filter: General hides Finance doc, Finance/All shows it
    await page.getByRole('button', { name: 'General', exact: true }).click();
    await expect(page.getByText('Q4 Audit Report')).toBeHidden();
    await page.getByRole('button', { name: 'Finance', exact: true }).click();
    await expect(page.getByText('Q4 Audit Report')).toBeVisible();

    // Browser-RAM PDF preview: creates Blob URL and revokes it on close
    await page.getByRole('button', { name: /view \(ram\)/i }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId('pdf-viewer-iframe')).toHaveAttribute('src', /^blob:/);

    const createdUrls = await page.evaluate(
      () =>
        (window as unknown as { __oscarBlobTracker: { created: string[]; revoked: string[] } })
          .__oscarBlobTracker.created,
    );
    expect(createdUrls.length).toBeGreaterThanOrEqual(1);

    await page.getByTestId('close-pdf-viewer-btn').click();
    await expect(dialog).toBeHidden();

    const tracker = await page.evaluate(
      () =>
        (window as unknown as { __oscarBlobTracker: { created: string[]; revoked: string[] } })
          .__oscarBlobTracker,
    );
    expect(tracker.revoked).toContain(tracker.created[0]);
  });

  test('Tasks: manual zero-AI E2EE task creation & F5 session-key reload persistence', async ({
    page,
  }) => {
    await openAppWithActiveSessionKey(page);

    const initialSessionKey = await page.evaluate(
      (storageKey) => window.sessionStorage.getItem(storageKey),
      SESSION_STORAGE_KEY,
    );
    expect(initialSessionKey).toBeTruthy();

    await page.getByRole('button', { name: /^tasks$/i }).click();
    await expect(page.getByTestId('tasks-view')).toBeVisible();

    const form = page.getByRole('form', { name: /create encrypted task/i });
    await form.getByLabel(/task title/i).fill('Verify Hardware Key Backup');
    await form.getByLabel(/priority/i).selectOption('HIGH');
    await form.getByLabel(/category/i).selectOption('WORK');
    await form.getByLabel(/summary/i).fill('Confirm secondary YubiKey slot in Settings.');

    const createTaskPromise = page.waitForResponse(
      (res) => res.url().includes(TASKS_API_PATH) && res.request().method() === 'POST',
    );
    await page.getByTestId('create-manual-task-btn').click();
    expect((await createTaskPromise).status()).toBe(HTTP_CREATED);

    const taskCard = page.locator('article[data-testid^="task-card-"]').first();
    await expect(taskCard).toBeVisible();
    await expect(taskCard).not.toContainText(ENCRYPTED_PLACEHOLDER_TEXT);
    await expect(taskCard).toContainText('Verify Hardware Key Backup');

    // F5 reload persistence
    const fetchTasksPromise = page.waitForResponse(
      (res) => res.url().includes(TASKS_API_PATH) && res.request().method() === 'GET',
    );
    await page.reload();
    expect((await fetchTasksPromise).status()).toBe(HTTP_OK);

    const reloadedSessionKey = await page.evaluate(
      (storageKey) => window.sessionStorage.getItem(storageKey),
      SESSION_STORAGE_KEY,
    );
    expect(reloadedSessionKey).toBe(initialSessionKey);

    await page.getByRole('button', { name: /^tasks$/i }).click();
    const persistedCard = page.locator('article[data-testid^="task-card-"]').first();
    await expect(persistedCard).toBeVisible();
    await expect(persistedCard).toContainText('Verify Hardware Key Backup');
    await expect(page.getByTestId('undecryptable-tasks-banner')).toBeHidden();
    await expect(page.getByTestId('fetch-error-banner')).toBeHidden();
  });

  test('Privacy Lab: local PII masking inspection & offline fallback without cleartext leakage', async ({
    page,
  }) => {
    await openAppWithActiveSessionKey(page);

    await page.getByRole('button', { name: /^privacy lab$/i }).click();
    await expect(page.getByTestId('privacy-lab-view')).toBeVisible();
    await expect(page.getByTestId('security-status-box')).toContainText(ACTIVE_KEY_STATUS_TEXT);

    await page.getByLabel(/confidential memo input/i).fill(MEMO_CONFIDENTIAL_INTAKE);

    const previewList = page.getByTestId('memo-token-preview-list');
    await expect(previewList).toBeVisible();
    for (const label of TOKEN_PREVIEW_LABELS) {
      await expect(
        previewList.getByRole('note', { name: new RegExp(`\\(${label}\\)$`) }),
      ).toBeVisible();
    }
    await expect(previewList).not.toContainText('Alice Newman');
    await expect(previewList).not.toContainText('alice.newman@example.com');

    // Verify Simulate Offline toggle routes locally with 0 POST /api/memos requests
    let postMemoRequests = 0;
    page.on('request', (req) => {
      if (req.method() === 'POST' && req.url().includes(MEMOS_API_PATH)) {
        postMemoRequests += 1;
      }
    });

    await page.getByTestId('simulate-offline-toggle').click();
    await page.getByRole('button', { name: /encrypt & process/i }).click();

    const offlineWarning = page.getByTestId('memo-offline-warning');
    await expect(offlineWarning).toBeVisible();
    await expect(offlineWarning).toContainText(SIMULATED_OFFLINE_WARNING_TEXT);
    expect(postMemoRequests).toBe(0);
  });

  test('Vault OCR: local photo intake with PII screening, AES-256-GCM save, and RAM text preview', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      (window as unknown as { __oscarOcrMock?: () => Promise<string> }).__oscarOcrMock = async () =>
        'Receipt for Alice Newman alice.newman@example.com phone +49 30 12345678 amount 250 EUR';
    });

    await openAppWithActiveSessionKey(page);

    await page.getByTestId('vault-scan-ocr-btn').click();
    await expect(page.getByTestId('ocr-intake-modal')).toBeVisible();

    const fakePng = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    await page.getByTestId('ocr-image-input').setInputFiles({
      name: 'receipt-scan.png',
      mimeType: 'image/png',
      buffer: fakePng,
    });

    await expect(page.getByTestId('ocr-extracted-text')).toHaveValue(/Receipt for Alice Newman/);
    await expect(page.getByTestId('ocr-pii-screening')).toBeVisible();
    await expect(page.getByTestId('ocr-pii-badge-EMAIL')).toContainText('EMAIL: 1');
    await expect(page.getByTestId('ocr-pii-badge-PHONE')).toContainText('PHONE: 1');

    await page.getByLabel(/note title/i).fill('Receipt Scan OCR');

    const createDocPromise = page.waitForResponse(
      (res) => res.url().endsWith(VAULT_DOCS_API_PATH) && res.request().method() === 'POST',
    );
    const uploadBlobPromise = page.waitForResponse(
      (res) => res.url().includes('/blob') && res.request().method() === 'PUT',
    );

    await page.getByTestId('ocr-save-btn').click();

    expect((await createDocPromise).status()).toBe(HTTP_CREATED);
    expect((await uploadBlobPromise).status()).toBe(HTTP_OK);

    await expect(page.getByTestId('ocr-intake-modal')).toBeHidden();
    await expect(page.getByText('Receipt Scan OCR')).toBeVisible();
    await expect(page.getByText(/OCR Note •/i)).toBeVisible();

    // Browser-RAM text preview & cleanup
    await page.getByRole('button', { name: /view \(ram\)/i }).click();
    await expect(page.getByTestId('ocr-text-preview')).toContainText('Receipt for Alice Newman');
    await page.getByTestId('close-pdf-viewer-btn').click();
    await expect(page.getByTestId('ocr-text-preview')).toBeHidden();
  });
});
