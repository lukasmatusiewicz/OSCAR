import { test, expect, type APIRequestContext, type Page } from '@playwright/test';

const SERVER_PORT = 3000;
const APP_ROOT_PATH = '/';
const TASKS_API_PATH = '/api/tasks';
const VAULT_DOCS_API_PATH = '/api/vault/documents';
const MEMOS_API_PATH = '/api/memos';
const SERVER_TASKS_URL = `http://localhost:${SERVER_PORT}${TASKS_API_PATH}`;
const SERVER_VAULT_DOCS_URL = `http://localhost:${SERVER_PORT}${VAULT_DOCS_API_PATH}`;

const SESSION_STORAGE_KEY = 'oscar_session_key';
const ENCRYPTED_PLACEHOLDER_TEXT = '🔒 Encrypted Task Content';

const HTTP_OK = 200;
const HTTP_CREATED = 201;

const PRIVACY_LAB_SAMPLE =
  'Call Alice Newman at alice.newman@example.com or +49 30 12345678 regarding the 1500 EUR invoice. Diagnosis: asthma.';
const ALL_PII_METRIC_TEST_IDS = [
  'metric-secret_key',
  'metric-iban',
  'metric-national_id',
  'metric-health_data',
  'metric-customer_id',
  'metric-email',
  'metric-phone',
  'metric-amount_money',
  'metric-person',
  'metric-address',
] as const;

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
    await page.getByLabel(/pdf or epub document/i).setInputFiles({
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

  test('Tasks: manual E2EE task creation, clean cards, custom category tabs & F5 reload persistence', async ({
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

    // 1. Create a manual task WITHOUT date/time -> .ics button must be hidden
    const form = page.getByRole('form', { name: /create encrypted task/i });
    await form.getByLabel(/^title$/i).fill('Verify Hardware Key Backup');
    await form.getByLabel(/priority/i).selectOption('HIGH');
    await form.getByLabel(/category/i).selectOption('WORK');
    await form.getByLabel(/description/i).fill('Confirm secondary YubiKey slot in Settings.');

    const createTaskPromise = page.waitForResponse(
      (res) => res.url().includes(TASKS_API_PATH) && res.request().method() === 'POST',
    );
    await page.getByTestId('create-manual-task-btn').click();
    expect((await createTaskPromise).status()).toBe(HTTP_CREATED);

    const taskCard = page.locator('article[data-testid^="task-card-"]').first();
    await expect(taskCard).toBeVisible();
    await expect(taskCard).not.toContainText(ENCRYPTED_PLACEHOLDER_TEXT);
    await expect(taskCard).toContainText('Verify Hardware Key Backup');
    await expect(taskCard).not.toContainText(/offline fallback/i);
    await expect(taskCard).not.toContainText('#fallback');
    await expect(taskCard).not.toContainText('#other');
    await expect(
      taskCard.getByRole('button', { name: /add to calendar \(\.ics\)/i }),
    ).toBeHidden();

    // 2. Create a custom category via Manage Categories and add a scheduled task in it
    await page.getByTestId('manage-categories-toggle').click();
    await expect(page.getByTestId('manage-categories-panel')).toBeVisible();
    await page.getByLabel(/new category/i).fill('Security Ops');
    await page.getByTestId('add-category-btn').click();
    await expect(page.getByTestId('category-tab-SECURITY_OPS')).toHaveText('Security Ops (0)');

    await form.getByLabel(/^title$/i).fill('Scheduled Key Rotation');
    await form.getByLabel(/category/i).selectOption('SECURITY_OPS');
    await form.getByLabel(/scheduled date/i).fill('2026-12-31');
    await form.getByLabel(/description/i).fill('Rotate offline backup keys.');

    const createScheduledPromise = page.waitForResponse(
      (res) => res.url().includes(TASKS_API_PATH) && res.request().method() === 'POST',
    );
    await page.getByTestId('create-manual-task-btn').click();
    expect((await createScheduledPromise).status()).toBe(HTTP_CREATED);

    // Live category tab counts update and scheduled task shows .ics button
    await expect(page.getByTestId('category-tab-ALL')).toHaveText('All (2)');
    await expect(page.getByTestId('category-tab-WORK')).toHaveText('Work (1)');
    await expect(page.getByTestId('category-tab-SECURITY_OPS')).toHaveText('Security Ops (1)');

    await page.getByTestId('category-tab-SECURITY_OPS').click();
    const scheduledCard = page.locator('article[data-testid^="task-card-"]').first();
    await expect(scheduledCard).toContainText('Scheduled Key Rotation');
    await expect(
      scheduledCard.getByRole('button', { name: /add to calendar \(\.ics\)/i }),
    ).toBeVisible();
    await expect(scheduledCard).not.toContainText(/#cat:/i);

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
    await expect(page.getByTestId('category-tab-ALL')).toHaveText('All (2)');
    await expect(page.getByTestId('category-tab-WORK')).toHaveText('Work (1)');
    await expect(page.getByTestId('category-tab-SECURITY_OPS')).toHaveText('Security Ops (1)');
    await expect(page.getByRole('heading', { name: 'Verify Hardware Key Backup' })).toBeVisible();
    await expect(page.getByTestId('undecryptable-tasks-banner')).toBeHidden();
    await expect(page.getByTestId('fetch-error-banner')).toBeHidden();
  });

  test('Privacy Lab: 100% local side-by-side masking, 10-category counters, and rehydration verification', async ({
    page,
  }) => {
    await openAppWithActiveSessionKey(page);

    let postMemoOrTaskRequests = 0;
    page.on('request', (req) => {
      if (
        req.method() === 'POST' &&
        (req.url().includes(MEMOS_API_PATH) || req.url().includes(TASKS_API_PATH))
      ) {
        postMemoOrTaskRequests += 1;
      }
    });

    await page.getByRole('button', { name: /^privacy lab$/i }).click();
    await expect(page.getByTestId('privacy-lab-view')).toBeVisible();
    await expect(page.getByTestId('tier1-scope-disclosure')).toBeVisible();

    const input = page.getByTestId('privacy-lab-input');
    await input.fill(PRIVACY_LAB_SAMPLE);

    // Input retains text
    await expect(input).toHaveValue(PRIVACY_LAB_SAMPLE);

    // Right pane masks PII with token chips and leaks zero detected cleartext
    const maskedOutput = page.getByTestId('privacy-lab-masked-output');
    await expect(maskedOutput).toBeVisible();
    await expect(maskedOutput).toContainText('[PERSON_1]');
    await expect(maskedOutput).toContainText('[EMAIL_1]');
    await expect(maskedOutput).toContainText('[PHONE_1]');
    await expect(maskedOutput).toContainText('[HEALTH_DATA_1]');
    await expect(maskedOutput).not.toContainText('Alice Newman');
    await expect(maskedOutput).not.toContainText('alice.newman@example.com');
    await expect(maskedOutput).not.toContainText('+49 30 12345678');

    // All 10 category counters visible and sum accurately to total
    let sum = 0;
    for (const testId of ALL_PII_METRIC_TEST_IDS) {
      const card = page.getByTestId(testId);
      await expect(card).toBeVisible();
      const text = (await card.textContent()) ?? '';
      const match = text.match(/(\d+)\s*$/);
      expect(match).toBeTruthy();
      sum += Number.parseInt(match![1], 10);
    }
    const totalText = (await page.getByTestId('metric-total').textContent()) ?? '';
    expect(totalText).toBe(`Total: ${sum}`);
    expect(sum).toBeGreaterThanOrEqual(5);

    // Verify Rehydration proves exact round-trip match
    await page.getByTestId('verify-rehydration-toggle').click();
    const panel = page.getByTestId('rehydration-verification-panel');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText(/PASS/i);
    await expect(panel).toContainText(PRIVACY_LAB_SAMPLE);

    // Clear resets textarea and masked output
    await page.getByTestId('privacy-lab-clear-btn').click();
    await expect(input).toHaveValue('');
    await expect(page.getByTestId('metric-total')).toHaveText('Total: 0');
    expect(postMemoOrTaskRequests).toBe(0);
  });
});
